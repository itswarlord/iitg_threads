import type {
  AITag,
  CheckpointMode,
  GrokTelemetryDTO,
  ProviderHealthDTO,
  ProviderId,
  RouteCategory,
  TestRouteInput,
} from '@shared';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { isProviderConfigured } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { AIMessageMetaModel } from '../models/AIMessageMeta';
import {
  type ContextPostNode,
  defaultFetchPostById,
  idStr,
  walkBranchAncestors,
} from '../services/llm/context';
import { type ContextTurn, decideRoute } from '../services/llm/router';
import { logger } from '../utils/logger';

const ALL_PROVIDERS: ProviderId[] = ['gemini', 'groq', 'openrouter'];

export interface ProviderCircuitSnapshot {
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  cooldownRemainingSec: number;
}

export interface GrokTelemetryDeps {
  getCachedTelemetry?: () => Promise<GrokTelemetryDTO | null>;
  setCachedTelemetry?: (dto: GrokTelemetryDTO) => Promise<void>;
  getProviderCircuitStatus?: (provider: ProviderId) => Promise<ProviderCircuitSnapshot>;
  getOpenCircuits?: () => Promise<Set<ProviderId>>;
}

let grokTelemetryDeps: GrokTelemetryDeps = {};

export function setGrokTelemetryDeps(deps: GrokTelemetryDeps): void {
  grokTelemetryDeps = deps;
}

function mapContextNodesToTurns(nodes: ContextPostNode[]): ContextTurn[] {
  return nodes.map((node) => {
    const deleted = Boolean(node.deletedAt);
    const author =
      node.author && typeof node.author === 'object' && 'handle' in node.author
        ? (node.author as { handle?: string; isAI?: boolean; aiTag?: AITag })
        : {};
    const meta =
      node.aiMeta && typeof node.aiMeta === 'object' && 'providerUsed' in node.aiMeta
        ? (node.aiMeta as { providerUsed?: ProviderId; category?: RouteCategory })
        : {};
    return {
      id: idStr(node._id) ?? undefined,
      authorHandle: deleted ? 'deleted' : author.handle || 'user',
      isAI: deleted ? false : Boolean(author.isAI),
      aiTag: deleted ? undefined : author.aiTag,
      providerUsed: deleted ? undefined : meta.providerUsed,
      category: deleted ? undefined : meta.category,
      content: deleted ? '[Post deleted]' : node.content ?? '',
      deleted,
    };
  });
}

interface ProviderAggRow {
  _id: ProviderId;
  totalCalls: number;
  avgLatencyMs: number;
  fallbackCount: number;
}

interface SummaryAggRow {
  totalAIReplies: number;
  cacheHits: number;
  tokensSavedEstimate: number;
}

export async function getGrokTelemetry(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (grokTelemetryDeps.getCachedTelemetry) {
      const cached = await grokTelemetryDeps.getCachedTelemetry();
      if (cached) {
        logger.info('[CACHE HIT]', 'grok:telemetry');
        res.status(200).json(cached);
        return;
      }
      logger.info('[CACHE MISS]', 'grok:telemetry');
    }

    const [providerRows, summaryRows, recentDocs] = await Promise.all([
      AIMessageMetaModel.aggregate<ProviderAggRow>([
        {
          $group: {
            _id: '$providerUsed',
            totalCalls: { $sum: 1 },
            avgLatencyMs: { $avg: '$latencyMs' },
            fallbackCount: { $sum: { $cond: ['$fallbackUsed', 1, 0] } },
          },
        },
      ]),
      AIMessageMetaModel.aggregate<SummaryAggRow>([
        {
          $group: {
            _id: null,
            totalAIReplies: { $sum: 1 },
            cacheHits: { $sum: { $cond: ['$cacheHit', 1, 0] } },
            tokensSavedEstimate: {
              $sum: {
                $cond: [
                  '$cacheHit',
                  { $add: [{ $ifNull: ['$promptTokens', 0] }, { $ifNull: ['$completionTokens', 0] }] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      AIMessageMetaModel.find()
        .sort({ createdAt: -1 })
        .limit(20)
        .select(
          'post triggerTag providerUsed category latencyMs cacheHit fallbackUsed checkpointMode createdAt',
        )
        .lean(),
    ]);

    const statsByProvider = new Map<ProviderId, ProviderAggRow>();
    for (const row of providerRows) {
      statsByProvider.set(row._id, row);
    }

    const providers: ProviderHealthDTO[] = await Promise.all(
      ALL_PROVIDERS.map(async (provider) => {
        const stats = statsByProvider.get(provider);
        const circuit = grokTelemetryDeps.getProviderCircuitStatus
          ? await grokTelemetryDeps.getProviderCircuitStatus(provider)
          : { circuitState: 'CLOSED' as const, cooldownRemainingSec: 0 };

        return {
          provider,
          configured: isProviderConfigured(provider),
          circuitState: circuit.circuitState,
          cooldownRemainingSec: circuit.cooldownRemainingSec,
          avgLatencyMs: stats ? Math.round(stats.avgLatencyMs) : 0,
          totalCalls: stats?.totalCalls ?? 0,
          fallbackCount: stats?.fallbackCount ?? 0,
        };
      }),
    );

    const summary = summaryRows[0] ?? {
      totalAIReplies: 0,
      cacheHits: 0,
      tokensSavedEstimate: 0,
    };

    const routingSplit: Record<ProviderId, number> = {
      gemini: statsByProvider.get('gemini')?.totalCalls ?? 0,
      groq: statsByProvider.get('groq')?.totalCalls ?? 0,
      openrouter: statsByProvider.get('openrouter')?.totalCalls ?? 0,
    };

    const recentDecisions = recentDocs.map((doc) => ({
      postId: String(doc.post),
      triggerTag: doc.triggerTag as AITag,
      providerUsed: doc.providerUsed as ProviderId,
      category: doc.category as RouteCategory,
      latencyMs: doc.latencyMs,
      cacheHit: Boolean(doc.cacheHit),
      fallbackUsed: Boolean(doc.fallbackUsed),
      checkpointMode: (doc.checkpointMode ?? 'none') as CheckpointMode,
      createdAt:
        doc.createdAt instanceof Date
          ? doc.createdAt.toISOString()
          : new Date(doc.createdAt).toISOString(),
    }));

    const dto: GrokTelemetryDTO = {
      providers,
      totalAIReplies: summary.totalAIReplies,
      cacheHits: summary.cacheHits,
      tokensSavedEstimate: summary.tokensSavedEstimate,
      routingSplit,
      recentDecisions,
    };

    await grokTelemetryDeps.setCachedTelemetry?.(dto);
    res.status(200).json(dto);
  } catch (err) {
    next(err);
  }
}

export async function testGrokRoute(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { content, parentPostId } = req.body as TestRouteInput;

    let ancestors: ContextTurn[] = [];
    if (parentPostId) {
      if (!mongoose.isValidObjectId(parentPostId)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid parentPostId');
      }
      const walked = await walkBranchAncestors(parentPostId, new Set(), defaultFetchPostById);
      if (walked.nodes.length === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Parent post not found');
      }
      ancestors = mapContextNodesToTurns(walked.nodes);
    }

    const openCircuits = grokTelemetryDeps.getOpenCircuits
      ? await grokTelemetryDeps.getOpenCircuits()
      : new Set<ProviderId>();

    const decision = decideRoute({
      triggerTag: 'grok',
      content,
      threadTurns: ancestors.length,
      ancestors,
      openCircuits,
    });

    res.status(200).json({ decision });
  } catch (err) {
    next(err);
  }
}
