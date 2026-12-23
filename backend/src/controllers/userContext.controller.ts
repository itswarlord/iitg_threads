import type {
  FeedRankDiffItemDTO,
  ThreadContextScanDTO,
  UpdateUserContextSettingsInput,
} from '@shared';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import * as feedService from '../services/feed.service';
import * as llmContext from '../services/llm/context';
import {
  getUserContextMRI,
  getUserContextSnippet,
  getUserProfileSignals,
  processUserContext,
  resetUserContext,
  updateUserContextSettings,
} from '../services/userContext.service';

async function loadRankingDiffSafe(userId: string): Promise<FeedRankDiffItemDTO[]> {
  try {
    const fn = (
      feedService as unknown as {
        computeFeedRankingPreview?: (
          uid: string,
          signals: {
            channelScores: Record<string, number>;
            hashtagScores: Record<string, number>;
            authorScores: Record<string, number>;
            mutedKeys: string[];
          },
        ) => Promise<FeedRankDiffItemDTO[]>;
      }
    ).computeFeedRankingPreview;
    if (typeof fn !== 'function') return [];
    const signals = await getUserProfileSignals(userId);
    if (!signals.personalizeFeed) return [];
    return await fn(userId, {
      channelScores: signals.channelScores,
      hashtagScores: signals.tagScores,
      authorScores: signals.authorScores,
      mutedKeys: signals.mutedKeys,
    });
  } catch {
    return [];
  }
}

export async function getMyContext(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const rankingDiff = await loadRankingDiffSafe(viewerId);
    const mri = await getUserContextMRI(viewerId, rankingDiff);
    res.status(200).json(mri);
  } catch (err) {
    next(err);
  }
}

export async function updateMyContextSettings(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const body = req.body as UpdateUserContextSettingsInput;
    await updateUserContextSettings(viewerId, body);
    const rankingDiff = await loadRankingDiffSafe(viewerId);
    const mri = await getUserContextMRI(viewerId, rankingDiff);
    res.status(200).json(mri);
  } catch (err) {
    next(err);
  }
}

export async function refreshMyContext(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    await processUserContext(viewerId, { forceDossier: true, manual: true });
    const rankingDiff = await loadRankingDiffSafe(viewerId);
    const mri = await getUserContextMRI(viewerId, rankingDiff);
    res.status(200).json(mri);
  } catch (err) {
    next(err);
  }
}

export async function resetMyContext(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    await resetUserContext(viewerId);
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getPostContextScan(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    if (!mongoose.isValidObjectId(id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid post id');
    }

    const focal = await llmContext.defaultFetchPostById(id);
    if (!focal || focal.deletedAt || focal.aiStatus === 'failed') {
      throw new AppError(404, 'NOT_FOUND', 'Post not found');
    }

    const viewerId = req.user?.id;
    const userContext = viewerId ? await getUserContextSnippet(viewerId) : null;

    const simulateFn = (
      llmContext as {
        simulateContextScan?: (input: {
          targetPostId: string;
          triggerPost: llmContext.ContextPostNode;
          userContext?: typeof userContext;
        }) => Promise<ThreadContextScanDTO>;
      }
    ).simulateContextScan;

    if (typeof simulateFn !== 'function') {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Context scan simulator is not available yet');
    }

    const scan = await simulateFn({
      targetPostId: id,
      triggerPost: focal,
      userContext,
    });

    // Enforce owner-only userContextPreview: strip if unauthenticated
    if (!viewerId) {
      scan.userContextIncluded = false;
      for (const providerKey of ['groq', 'gemini', 'openrouter'] as const) {
        if (scan.providers[providerKey]) {
          scan.providers[providerKey].userContextPreview = null;
        }
      }
    }

    res.status(200).json(scan);
  } catch (err) {
    next(err);
  }
}
