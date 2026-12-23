import type {
  AITag,
  DossierMode,
  FeedRankDiffItemDTO,
  GraphEdgeType,
  GraphNodeType,
  PostChannel,
  RouteCategory,
  ScoredItemDTO,
  UserContextMRIDTO,
  UserContextSettingsDTO,
  UserContextSnippetDTO,
  UserFlairDTO,
  UserGraphEdgeDTO,
  UserGraphNodeDTO,
  UserSignalDTO,
  UserSignalType,
} from '@shared';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import { UserContextProfileModel } from '../models/UserContextProfile';
import { UserGraphEdgeModel } from '../models/UserGraphEdge';
import { UserSignalEventModel } from '../models/UserSignalEvent';
import { logger } from '../utils/logger';
import { escapeContextDelimiters } from '../utils/security';
import {
  acquireUserContextLock,
  acquireViewSignalDedupe,
  checkAndRecordRateLimit,
  clearUserSignals,
  getCircuitState,
  getUserSignals,
  invalidateUserForYouLatest,
  pushUserSignal,
  releaseUserContextLock,
} from './cache.service';

export const SIGNAL_WEIGHTS: Record<UserSignalType, number> = {
  view: 1,
  search: 2,
  like: 3,
  unlike: -3,
  repost: 4,
  unrepost: -4,
  bookmark: 5,
  unbookmark: -5,
  reply: 6,
  create_post: 5,
  follow: 7,
  unfollow: -7,
  ai_prompt: 4,
  mute_topic: -8,
};

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const STALE_PROCESS_MS = 10 * 60 * 1000;
const DOSSIER_GROQ_TIMEOUT_MS = 8_000;
const AI_HANDLES = new Set(['grok', 'gemini', 'groq', 'openrouter']);

export interface RecordSignalInput {
  userId: string;
  type: UserSignalType;
  postId?: string;
  targetUserId?: string;
  targetHandle?: string;
  channel?: PostChannel;
  hashtags?: string[];
  aiCategory?: RouteCategory;
  aiTag?: AITag;
  query?: string;
}

export interface UserProfileSignals {
  personalizeFeed: boolean;
  personalizeAI: boolean;
  mutedKeys: string[];
  channelScores: Record<string, number>;
  tagScores: Record<string, number>;
  authorScores: Record<string, number>;
}

/**
 * 7-day exponential decay: weight * exp((-ln(2) / 7) * max(0, ageDays))
 */
export function computeDecayedWeight(weight: number, ageDays: number): number {
  return weight * Math.exp((-Math.LN2 / 7) * Math.max(0, ageDays));
}

export function buildOwnerScopedEdgeKey(
  ownerUserId: string,
  srcType: 'user' | 'tag',
  srcKey: string,
  edgeType: GraphEdgeType,
  dstType: 'channel' | 'tag' | 'author',
  dstKey: string,
): string {
  return `${ownerUserId}|${srcType}:${srcKey}|${edgeType}|${dstType}:${dstKey}`;
}

function normalizeTags(tags?: string[]): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = String(raw ?? '')
      .trim()
      .replace(/^#/, '')
      .toLowerCase();
    if (clean && clean.length <= 40) seen.add(clean);
    if (seen.size >= 10) break;
  }
  return Array.from(seen);
}

function clampText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 3) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

function sanitizeMarkdownDossier(raw: string): string {
  // Strip any raw HTML tags while keeping markdown syntax intact
  return raw
    .replace(/<[^>]+>/g, '')
    .trim()
    .slice(0, 2800);
}

function buildFallbackMarkdown(params: {
  handle: string;
  flair: UserFlairDTO;
  topChannels: ScoredItemDTO[];
  topHashtags: ScoredItemDTO[];
  topAuthors: Array<{ userId: string; handle: string; score: number }>;
  aiCategories: ScoredItemDTO[];
  threadThemes: string[];
  usedPrior: boolean;
}): string {
  const lines: string[] = [`# Context Dossier — @${params.handle}`];
  const flairParts = [params.flair.branch, params.flair.hostel, params.flair.yearLabel].filter(Boolean);
  if (flairParts.length > 0) {
    lines.push(`- **Campus Profile:** ${flairParts.join(' · ')}`);
  }
  if (params.topChannels.length > 0) {
    lines.push(
      `- **Top Channels:** ${params.topChannels
        .slice(0, 4)
        .map((c) => `#${c.label} (${c.score.toFixed(1)})`)
        .join(', ')}`,
    );
  }
  if (params.topHashtags.length > 0) {
    lines.push(
      `- **Active Topics:** ${params.topHashtags
        .slice(0, 6)
        .map((t) => `#${t.label}`)
        .join(', ')}`,
    );
  }
  if (params.topAuthors.length > 0) {
    lines.push(
      `- **Frequent Voices:** ${params.topAuthors
        .slice(0, 4)
        .map((a) => `@${a.handle}`)
        .join(', ')}`,
    );
  }
  if (params.aiCategories.length > 0) {
    lines.push(
      `- **AI Usage:** ${params.aiCategories
        .slice(0, 3)
        .map((c) => c.label)
        .join(', ')}`,
    );
  }
  if (params.threadThemes.length > 0) {
    lines.push('', '## Recent Thread Themes');
    for (const theme of params.threadThemes) {
      lines.push(`- ${theme}`);
    }
  }
  if (params.usedPrior) {
    lines.push('', '_Seeded with lightweight campus onboarding priors until more activity arrives._');
  }
  return lines.join('\n').slice(0, 2800);
}

async function generateGroqDossier(prompt: string): Promise<string> {
  if (!env.GROQ_API_KEY || !env.GROQ_MODEL_FAST) {
    throw new Error('GROQ_MODEL_FAST not configured');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOSSIER_GROQ_TIMEOUT_MS);
  timer.unref?.();

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL_FAST,
        // Higher cap so reasoning models (e.g. gpt-oss-20b) finish thinking and emit content.
        max_tokens: 1200,
        temperature: 0.25,
        messages: [
          {
            role: 'system',
            content:
              'Write a concise, factual Markdown user interest dossier (max 900 chars) for an IIT Guwahati campus social feed & AI assistant. Use short headings and bullet points covering: Campus Focus, Top Channels & Topics, AI Query Style, and Recent Thread Themes. Never invent facts, never include any roll numbers, and never use HTML tags.',
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Groq dossier HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new Error('Empty Groq dossier response');
    }
    return sanitizeMarkdownDossier(text);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRecentThreadThemes(userId: string): Promise<string[]> {
  try {
    const recentParticipations = await PostModel.find({
      author: userId,
      rootPostId: { $ne: null },
      deletedAt: null,
    })
      .sort({ createdAt: -1 })
      .limit(12)
      .select('rootPostId')
      .lean();

    const rootIds = Array.from(
      new Set(
        recentParticipations
          .map((p) => (p.rootPostId ? String(p.rootPostId) : ''))
          .filter((id) => mongoose.isValidObjectId(id)),
      ),
    ).slice(0, 4);

    if (rootIds.length === 0) return [];

    const checkpointPosts = await PostModel.find({
      rootPostId: { $in: rootIds },
      deletedAt: null,
      'contextCheckpoint.summary': { $exists: true, $ne: '' },
    })
      .sort({ 'contextCheckpoint.updatedAt': -1, createdAt: -1 })
      .limit(3)
      .select('contextCheckpoint.summary')
      .lean();

    return checkpointPosts
      .map((p) => p.contextCheckpoint?.summary ?? '')
      .filter(Boolean)
      .map((s) => clampText(escapeContextDelimiters(s), 180));
  } catch {
    return [];
  }
}

/**
 * Fire-and-forget signal recorder. Never throws.
 */
export async function recordUserSignal(input: RecordSignalInput): Promise<void> {
  try {
    if (!input.userId || !mongoose.isValidObjectId(input.userId)) return;

    const user = await UserModel.findById(input.userId).select('isAI').lean();
    if (!user || user.isAI) return;

    if (input.type === 'view') {
      if (!input.postId || !mongoose.isValidObjectId(input.postId)) return;
      const fresh = await acquireViewSignalDedupe(input.userId, input.postId);
      if (!fresh) return;
    }

    const weight = SIGNAL_WEIGHTS[input.type] ?? 1;
    // For ai_prompt, record aiCategory + aiTag ONLY so channel/hashtags aren't double-counted
    const isAIPrompt = input.type === 'ai_prompt';
    const hashtags = isAIPrompt ? [] : normalizeTags(input.hashtags);
    const channel = isAIPrompt ? undefined : input.channel;
    const cleanHandle = input.targetHandle?.trim().toLowerCase().replace(/^@/, '') || undefined;
    const cleanQuery = input.query?.trim().slice(0, 80) || undefined;

    const created = await UserSignalEventModel.create({
      userId: input.userId,
      type: input.type,
      weight,
      postId: input.postId && mongoose.isValidObjectId(input.postId) ? input.postId : undefined,
      targetUserId:
        input.targetUserId && mongoose.isValidObjectId(input.targetUserId)
          ? input.targetUserId
          : undefined,
      targetHandle: cleanHandle,
      channel,
      hashtags,
      aiCategory: input.aiCategory,
      aiTag: input.aiTag,
      query: cleanQuery,
    });

    const dto: UserSignalDTO = {
      id: String(created._id),
      type: input.type,
      weight,
      postId: input.postId,
      targetHandle: cleanHandle,
      channel,
      hashtags,
      aiCategory: input.aiCategory,
      aiTag: input.aiTag,
      query: cleanQuery,
      createdAt: created.createdAt ? new Date(created.createdAt).toISOString() : new Date().toISOString(),
    };

    await pushUserSignal(input.userId, JSON.stringify(dto));

    const profile = await UserContextProfileModel.findOneAndUpdate(
      { userId: input.userId },
      {
        $inc: { pendingEventsSinceProcess: 1, pendingEventsSinceDossier: 1 },
        $set: { signalsUpdatedAt: new Date() },
      },
      { upsert: true, new: true },
    ).lean();

    const pending = profile?.pendingEventsSinceProcess ?? 0;
    const lastDossierMs = profile?.dossierUpdatedAt ? new Date(profile.dossierUpdatedAt).getTime() : 0;
    const isStale = !lastDossierMs || Date.now() - lastDossierMs > STALE_PROCESS_MS;

    if (pending >= 3 || (pending >= 1 && isStale)) {
      void processUserContext(input.userId).catch((err) => {
        logger.warn('[ERROR]', 'Async context processing failed', {
          userId: input.userId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  } catch (err) {
    logger.warn('[ERROR]', 'Signal recording skipped', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function recordAISignal(input: {
  userId: string;
  aiTag: AITag;
  aiCategory: RouteCategory;
  postId: string;
}): void {
  void recordUserSignal({
    userId: input.userId,
    type: 'ai_prompt',
    aiTag: input.aiTag,
    aiCategory: input.aiCategory,
    postId: input.postId,
  });
}

function addScore(
  map: Map<string, { label: string; score: number; rawWeight: number; count: number; prior?: boolean }>,
  key: string,
  label: string,
  decayed: number,
  raw: number,
  prior = false,
): void {
  const prev = map.get(key);
  if (prev) {
    prev.score += decayed;
    prev.rawWeight += raw;
    prev.count += 1;
    if (!prior) prev.prior = false;
  } else {
    map.set(key, { label, score: decayed, rawWeight: raw, count: 1, prior });
  }
}

export async function processUserContext(
  userId: string,
  opts: { forceDossier?: boolean; manual?: boolean } = {},
): Promise<UserContextSettingsDTO & { dossierMode: DossierMode }> {
  const locked = await acquireUserContextLock(userId);
  if (!locked && !opts.manual) {
    const existing = await UserContextProfileModel.findOne({ userId }).lean();
    return {
      personalizeFeed: existing?.personalizeFeed ?? true,
      personalizeAI: existing?.personalizeAI ?? true,
      mutedKeys: existing?.mutedKeys ?? [],
      dossierMode: (existing?.dossierMode as DossierMode) ?? 'none',
    };
  }

  try {
    // Explicitly exclude rollNumber — never touch or expose it in context engine
    const user = await UserModel.findById(userId)
      .select('_id handle name bio hostel branch yearLabel following isAI')
      .lean();
    if (!user || user.isAI) {
      throw new AppError(404, 'NOT_FOUND', 'User not found');
    }

    const existingProfile = await UserContextProfileModel.findOne({ userId }).lean();
    const mutedSet = new Set((existingProfile?.mutedKeys ?? []).map((k) => k.toLowerCase()));

    const cutoff = new Date(Date.now() - THIRTY_DAYS_MS);
    const events = await UserSignalEventModel.find({
      userId,
      createdAt: { $gte: cutoff },
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const nowMs = Date.now();
    const channelMap = new Map<string, { label: string; score: number; rawWeight: number; count: number; prior?: boolean }>();
    const tagMap = new Map<string, { label: string; score: number; rawWeight: number; count: number; prior?: boolean }>();
    const authorMap = new Map<string, { userId: string; handle: string; score: number; count: number }>();
    const aiCatMap = new Map<string, { label: string; score: number; rawWeight: number; count: number; prior?: boolean }>();
    const coOccurMap = new Map<string, { a: string; b: string; weight: number; count: number }>();

    for (const ev of events) {
      const createdMs = ev.createdAt ? new Date(ev.createdAt).getTime() : nowMs;
      const ageDays = Math.max(0, (nowMs - createdMs) / 86_400_000);
      const decayed = computeDecayedWeight(ev.weight, ageDays);

      if (ev.channel) {
        addScore(channelMap, ev.channel, ev.channel, decayed, ev.weight);
      }

      const tags = normalizeTags(ev.hashtags);
      for (const tag of tags) {
        addScore(tagMap, tag, tag, decayed, ev.weight);
      }

      if (tags.length >= 2 && decayed > 0) {
        for (let i = 0; i < tags.length; i += 1) {
          for (let j = i + 1; j < tags.length; j += 1) {
            const [a, b] = tags[i] < tags[j] ? [tags[i], tags[j]] : [tags[j], tags[i]];
            const pairKey = `${a}|${b}`;
            const prev = coOccurMap.get(pairKey);
            if (prev) {
              prev.weight += decayed * 0.5;
              prev.count += 1;
            } else {
              coOccurMap.set(pairKey, { a, b, weight: decayed * 0.5, count: 1 });
            }
          }
        }
      }

      if (ev.targetUserId && ev.targetHandle) {
        const targetIdStr = String(ev.targetUserId);
        const normTargetHandle = ev.targetHandle.trim().toLowerCase().replace(/^@/, '');
        if (targetIdStr !== userId && !AI_HANDLES.has(normTargetHandle)) {
          const prev = authorMap.get(targetIdStr);
          if (prev) {
            prev.score += decayed;
            prev.count += 1;
          } else {
            authorMap.set(targetIdStr, {
              userId: targetIdStr,
              handle: normTargetHandle,
              score: decayed,
              count: 1,
            });
          }
        }
      }

      if (ev.aiCategory) {
        addScore(aiCatMap, ev.aiCategory, ev.aiCategory, decayed, ev.weight);
      }
    }

    let usedPrior = false;
    if (events.length < 3) {
      usedPrior = true;
      const techBranches = new Set(['CSE', 'DS&AI', 'MnC', 'ECE', 'EEE', 'EP']);
      if (user.branch && techBranches.has(user.branch)) {
        addScore(channelMap, 'academics', 'academics', 1.5, 1.5, true);
        addScore(channelMap, 'placements', 'placements', 1.0, 1.0, true);
        const branchTag = user.branch.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (branchTag) addScore(tagMap, branchTag, branchTag, 1.2, 1.2, true);
      } else if (user.branch) {
        addScore(channelMap, 'academics', 'academics', 1.2, 1.2, true);
        addScore(channelMap, 'general', 'general', 1.0, 1.0, true);
      }

      if (user.yearLabel === '1st Year' || user.yearLabel === '2nd Year') {
        addScore(channelMap, 'clubs', 'clubs', 1.1, 1.1, true);
      } else if (user.yearLabel === '3rd Year' || user.yearLabel === '4th Year' || user.yearLabel === 'MTech') {
        addScore(channelMap, 'placements', 'placements', 1.2, 1.2, true);
      }

      if (Array.isArray(user.following) && user.following.length > 0) {
        const followedUsers = await UserModel.find({
          _id: { $in: user.following.slice(0, 8) },
          isAI: false,
        })
          .select('_id handle')
          .limit(5)
          .lean();
        for (const f of followedUsers) {
          const fid = String(f._id);
          if (fid !== userId && !authorMap.has(fid)) {
            authorMap.set(fid, { userId: fid, handle: f.handle, score: 1.5, count: 1 });
          }
        }
      }
    }

    // Apply mutedKeys suppression without deleting underlying events
    const topChannels: ScoredItemDTO[] = Array.from(channelMap.entries())
      .filter(([key, val]) => !mutedSet.has(`channel:${key.toLowerCase()}`) && val.score > 0)
      .map(([key, val]) => ({
        key,
        label: val.label,
        score: Number(val.score.toFixed(3)),
        rawWeight: val.rawWeight,
        prior: Boolean(val.prior),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    const topHashtags: ScoredItemDTO[] = Array.from(tagMap.entries())
      .filter(([key, val]) => !mutedSet.has(`tag:${key.toLowerCase()}`) && val.score > 0)
      .map(([key, val]) => ({
        key,
        label: val.label,
        score: Number(val.score.toFixed(3)),
        rawWeight: val.rawWeight,
        prior: Boolean(val.prior),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);

    const topAuthors = Array.from(authorMap.values())
      .filter((a) => !mutedSet.has(`author:${a.handle.toLowerCase()}`) && a.score > 0)
      .map((a) => ({
        userId: a.userId,
        handle: a.handle,
        score: Number(a.score.toFixed(3)),
        count: a.count,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    const aiCategories: ScoredItemDTO[] = Array.from(aiCatMap.entries())
      .filter(([, val]) => val.score > 0)
      .map(([key, val]) => ({
        key,
        label: val.label,
        score: Number(val.score.toFixed(3)),
        rawWeight: val.rawWeight,
        prior: Boolean(val.prior),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    // Dossier synthesis decision & manual rate-limit check BEFORE mutating graph edges
    const currentDossierMode: DossierMode = (existingProfile?.dossierMode as DossierMode) ?? 'none';
    let profileMarkdown = existingProfile?.profileMarkdown ?? '';
    let dossierMode: DossierMode = currentDossierMode;
    let dossierUpdatedAt: Date | null = existingProfile?.dossierUpdatedAt ?? null;
    let pendingEventsSinceDossier = existingProfile?.pendingEventsSinceDossier ?? 0;

    const shouldRefreshDossier =
      Boolean(opts.forceDossier) ||
      pendingEventsSinceDossier >= 5 ||
      currentDossierMode === 'none';

    const circuit = shouldRefreshDossier ? await getCircuitState('groq') : null;
    const groqAvailable = Boolean(
      shouldRefreshDossier && env.GROQ_API_KEY && env.GROQ_MODEL_FAST && circuit?.state !== 'OPEN',
    );
    let rateAllowed = true;
    if (shouldRefreshDossier && groqAvailable) {
      const rl = await checkAndRecordRateLimit('ratelimit:dossier:global', env.USER_DOSSIER_MAX_PER_MIN);
      rateAllowed = rl.allowed;
      if (!rateAllowed && opts.manual) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          'Dossier refresh rate limit reached. Please try again in a minute.',
        );
      }
    }

    // Tier 3 Graph Edges (owner-scoped edgeKey)
    const activeEdgeKeys: string[] = [];
    const bulkOps: Array<Record<string, unknown>> = [];

    for (const ch of topChannels) {
      const edgeKey = buildOwnerScopedEdgeKey(userId, 'user', userId, 'engages_channel', 'channel', ch.key);
      activeEdgeKeys.push(edgeKey);
      bulkOps.push({
        updateOne: {
          filter: { edgeKey },
          update: {
            $set: {
              edgeKey,
              ownerUserId: userId,
              srcType: 'user',
              srcKey: userId,
              edgeType: 'engages_channel',
              dstType: 'channel',
              dstKey: ch.key,
              dstLabel: `#${ch.label}`,
              weight: ch.score,
              evidenceCount: channelMap.get(ch.key)?.count ?? 1,
              lastSeenAt: new Date(),
            },
          },
          upsert: true,
        },
      });
    }

    for (const tg of topHashtags) {
      const edgeKey = buildOwnerScopedEdgeKey(userId, 'user', userId, 'engages_tag', 'tag', tg.key);
      activeEdgeKeys.push(edgeKey);
      bulkOps.push({
        updateOne: {
          filter: { edgeKey },
          update: {
            $set: {
              edgeKey,
              ownerUserId: userId,
              srcType: 'user',
              srcKey: userId,
              edgeType: 'engages_tag',
              dstType: 'tag',
              dstKey: tg.key,
              dstLabel: `#${tg.label}`,
              weight: tg.score,
              evidenceCount: tagMap.get(tg.key)?.count ?? 1,
              lastSeenAt: new Date(),
            },
          },
          upsert: true,
        },
      });
    }

    for (const au of topAuthors) {
      const edgeKey = buildOwnerScopedEdgeKey(userId, 'user', userId, 'engages_author', 'author', au.handle);
      activeEdgeKeys.push(edgeKey);
      bulkOps.push({
        updateOne: {
          filter: { edgeKey },
          update: {
            $set: {
              edgeKey,
              ownerUserId: userId,
              srcType: 'user',
              srcKey: userId,
              edgeType: 'engages_author',
              dstType: 'author',
              dstKey: au.handle,
              dstLabel: `@${au.handle}`,
              weight: au.score,
              evidenceCount: au.count,
              lastSeenAt: new Date(),
            },
          },
          upsert: true,
        },
      });
    }

    const topCoOccurs = Array.from(coOccurMap.values())
      .filter((c) => !mutedSet.has(`tag:${c.a}`) && !mutedSet.has(`tag:${c.b}`) && c.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 10);

    for (const co of topCoOccurs) {
      const edgeKey = buildOwnerScopedEdgeKey(userId, 'tag', co.a, 'co_occurs_tag', 'tag', co.b);
      activeEdgeKeys.push(edgeKey);
      bulkOps.push({
        updateOne: {
          filter: { edgeKey },
          update: {
            $set: {
              edgeKey,
              ownerUserId: userId,
              srcType: 'tag',
              srcKey: co.a,
              edgeType: 'co_occurs_tag',
              dstType: 'tag',
              dstKey: co.b,
              dstLabel: `#${co.b}`,
              weight: Number(co.weight.toFixed(3)),
              evidenceCount: co.count,
              lastSeenAt: new Date(),
            },
          },
          upsert: true,
        },
      });
    }

    if (bulkOps.length > 0) {
      await UserGraphEdgeModel.bulkWrite(bulkOps as Parameters<typeof UserGraphEdgeModel.bulkWrite>[0]);
    }
    await UserGraphEdgeModel.deleteMany({
      ownerUserId: userId,
      ...(activeEdgeKeys.length > 0 ? { edgeKey: { $nin: activeEdgeKeys } } : {}),
    });

    const flair: UserFlairDTO = {
      ...(user.hostel ? { hostel: user.hostel } : {}),
      ...(user.branch ? { branch: user.branch } : {}),
      ...(user.yearLabel ? { yearLabel: user.yearLabel } : {}),
    };

    if (shouldRefreshDossier) {
      const threadThemes = await fetchRecentThreadThemes(userId);

      let groqSucceeded = false;
      if (groqAvailable && rateAllowed) {
        const dossierPrompt = [
          `User: @${user.handle} (${escapeContextDelimiters(user.name)})`,
          `Flair: ${[flair.branch, flair.hostel, flair.yearLabel].filter(Boolean).join(' · ') || 'None'}`,
          `Bio: ${user.bio ? escapeContextDelimiters(user.bio) : 'None'}`,
          `Top Channels: ${topChannels.map((c) => `${c.label}:${c.score}`).join(', ') || 'None'}`,
          `Top Hashtags: ${topHashtags.map((t) => `#${t.label}:${t.score}`).join(', ') || 'None'}`,
          `Top Authors: ${topAuthors.map((a) => `@${a.handle}:${a.score}`).join(', ') || 'None'}`,
          `AI Categories: ${aiCategories.map((c) => `${c.label}:${c.score}`).join(', ') || 'None'}`,
          `Recent Thread Themes:\n${threadThemes.map((t) => `- ${t}`).join('\n') || 'None'}`,
        ].join('\n');

        try {
          profileMarkdown = await generateGroqDossier(dossierPrompt);
          dossierMode = 'llm';
          dossierUpdatedAt = new Date();
          pendingEventsSinceDossier = 0;
          groqSucceeded = true;
        } catch (err) {
          // Do not trip the live chat circuit breaker from background dossier synthesis.
          logger.warn('[ERROR]', 'Groq dossier generation failed; preserving existing llm dossier if present', {
            userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Never overwrite an existing 'llm' dossier with 'fallback', but keep fallback dossiers fresh.
      if (!groqSucceeded && currentDossierMode !== 'llm') {
        profileMarkdown = buildFallbackMarkdown({
          handle: user.handle,
          flair,
          topChannels,
          topHashtags,
          topAuthors,
          aiCategories,
          threadThemes,
          usedPrior,
        });
        dossierMode = 'fallback';
        dossierUpdatedAt = new Date();
        pendingEventsSinceDossier = 0;
      }
    }

    await UserContextProfileModel.findOneAndUpdate(
      { userId },
      {
        $set: {
          topChannels,
          topHashtags,
          topAuthors: topAuthors.map(({ userId: uid, handle, score }) => ({ userId: uid, handle, score })),
          aiCategories,
          profileMarkdown,
          dossierMode,
          dossierUpdatedAt,
          pendingEventsSinceProcess: 0,
          pendingEventsSinceDossier,
          usedPrior,
        },
      },
      { upsert: true, new: true },
    );

    await invalidateUserForYouLatest(userId);

    return {
      personalizeFeed: existingProfile?.personalizeFeed ?? true,
      personalizeAI: existingProfile?.personalizeAI ?? true,
      mutedKeys: existingProfile?.mutedKeys ?? [],
      dossierMode,
    };
  } finally {
    if (locked) {
      await releaseUserContextLock(userId);
    }
  }
}

export async function getUserContextSnippet(userId: string): Promise<UserContextSnippetDTO | null> {
  if (!userId || !mongoose.isValidObjectId(userId)) return null;

  // Explicitly exclude rollNumber
  const [user, profile] = await Promise.all([
    UserModel.findById(userId).select('bio hostel branch yearLabel isAI').lean(),
    UserContextProfileModel.findOne({ userId }).lean(),
  ]);

  if (!user || user.isAI) return null;
  if (profile && profile.personalizeAI === false) return null;

  const flairStr = [user.branch, user.hostel, user.yearLabel].filter(Boolean).join(' · ');
  const bioExcerpt = user.bio ? clampText(escapeContextDelimiters(user.bio), 70) : '';
  const topChannels = (profile?.topChannels ?? []).slice(0, 3).map((c) => c.label);
  const topHashtags = (profile?.topHashtags ?? []).slice(0, 4).map((t) => t.label);
  const topAiCategories = (profile?.aiCategories ?? [])
    .slice(0, 3)
    .map((c) => c.key as RouteCategory);

  const parts: string[] = [];
  if (flairStr) parts.push(`Campus: ${escapeContextDelimiters(flairStr)}`);
  if (topChannels.length > 0) parts.push(`Channels: ${topChannels.map((c) => `#${c}`).join(', ')}`);
  if (topHashtags.length > 0) parts.push(`Topics: ${topHashtags.map((t) => `#${t}`).join(', ')}`);
  if (bioExcerpt) parts.push(`Bio: ${bioExcerpt}`);
  if (topAiCategories.length > 0) parts.push(`AI style: ${topAiCategories.join(', ')}`);

  if (profile?.profileMarkdown) {
    const cleanMd = profile.profileMarkdown
      .replace(/^#+\s*/gm, '')
      .replace(/[*`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanMd) {
      parts.push(`Notes: ${clampText(escapeContextDelimiters(cleanMd), 180)}`);
    }
  }

  if (parts.length === 0) return null;

  const source: UserContextSnippetDTO['source'] =
    profile?.dossierMode === 'llm'
      ? 'llm'
      : profile?.dossierMode === 'fallback'
        ? 'fallback'
        : 'flair';

  return {
    text: parts.join(' | '),
    source,
    topChannels,
    topHashtags,
    topAiCategories,
  };
}

export async function getUserProfileSignals(userId: string): Promise<UserProfileSignals> {
  if (!userId || !mongoose.isValidObjectId(userId)) {
    return {
      personalizeFeed: true,
      personalizeAI: true,
      mutedKeys: [],
      channelScores: {},
      tagScores: {},
      authorScores: {},
    };
  }

  const profile = await UserContextProfileModel.findOne({ userId }).lean();
  if (!profile) {
    return {
      personalizeFeed: true,
      personalizeAI: true,
      mutedKeys: [],
      channelScores: {},
      tagScores: {},
      authorScores: {},
    };
  }

  const channelScores: Record<string, number> = {};
  for (const c of profile.topChannels ?? []) {
    channelScores[c.key] = c.score;
  }

  const tagScores: Record<string, number> = {};
  for (const t of profile.topHashtags ?? []) {
    tagScores[t.key] = t.score;
  }

  const authorScores: Record<string, number> = {};
  for (const a of profile.topAuthors ?? []) {
    authorScores[String(a.userId)] = a.score;
    authorScores[a.handle.toLowerCase()] = a.score;
  }

  return {
    personalizeFeed: profile.personalizeFeed ?? true,
    personalizeAI: profile.personalizeAI ?? true,
    mutedKeys: profile.mutedKeys ?? [],
    channelScores,
    tagScores,
    authorScores,
  };
}

export async function getUserContextMRI(
  userId: string,
  rankingDiff: FeedRankDiffItemDTO[] = [],
): Promise<UserContextMRIDTO> {
  const [user, profile, redisRawSignals, graphEdges] = await Promise.all([
    UserModel.findById(userId).select('handle bio hostel branch yearLabel').lean(),
    UserContextProfileModel.findOne({ userId }).lean(),
    getUserSignals(userId),
    UserGraphEdgeModel.find({ ownerUserId: userId }).sort({ weight: -1 }).limit(25).lean(),
  ]);

  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User not found');
  }

  let tier1Source: 'redis' | 'mongo_fallback' = 'redis';
  let tier1Events: UserSignalDTO[] = [];

  if (redisRawSignals && redisRawSignals.length > 0) {
    for (const raw of redisRawSignals) {
      try {
        tier1Events.push(JSON.parse(raw) as UserSignalDTO);
      } catch {
        // Skip malformed entry
      }
    }
  } else {
    tier1Source = 'mongo_fallback';
    const mongoEvents = await UserSignalEventModel.find({ userId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    tier1Events = mongoEvents.map((ev) => ({
      id: String(ev._id),
      type: ev.type as UserSignalType,
      weight: ev.weight,
      postId: ev.postId ? String(ev.postId) : undefined,
      targetHandle: ev.targetHandle ?? undefined,
      channel: (ev.channel as PostChannel | undefined) ?? undefined,
      hashtags: ev.hashtags ?? [],
      aiCategory: (ev.aiCategory as RouteCategory | undefined) ?? undefined,
      aiTag: (ev.aiTag as AITag | undefined) ?? undefined,
      query: ev.query ?? undefined,
      createdAt: ev.createdAt ? new Date(ev.createdAt).toISOString() : new Date().toISOString(),
    }));
  }

  const nodeMap = new Map<string, UserGraphNodeDTO>();
  const rootNodeId = `user:${userId}`;
  nodeMap.set(rootNodeId, {
    id: rootNodeId,
    type: 'user',
    label: `@${user.handle}`,
    weight: 10,
  });

  const edges: UserGraphEdgeDTO[] = [];
  for (const e of graphEdges) {
    const srcId = `${e.srcType}:${e.srcKey}`;
    const dstId = `${e.dstType}:${e.dstKey}`;
    if (!nodeMap.has(srcId)) {
      nodeMap.set(srcId, {
        id: srcId,
        type: e.srcType as GraphNodeType,
        label: e.srcType === 'tag' ? `#${e.srcKey}` : e.srcKey,
        weight: e.weight,
      });
    }
    if (!nodeMap.has(dstId)) {
      nodeMap.set(dstId, {
        id: dstId,
        type: e.dstType as GraphNodeType,
        label: e.dstLabel,
        weight: e.weight,
      });
    }
    edges.push({
      src: srcId,
      dst: dstId,
      edgeType: e.edgeType as GraphEdgeType,
      weight: e.weight,
      evidenceCount: e.evidenceCount ?? 1,
    });
  }

  return {
    settings: {
      personalizeFeed: profile?.personalizeFeed ?? true,
      personalizeAI: profile?.personalizeAI ?? true,
      mutedKeys: profile?.mutedKeys ?? [],
    },
    tier1: {
      source: tier1Source,
      windowSize: 30,
      events: tier1Events,
      staticFlair: {
        ...(user.hostel ? { hostel: user.hostel } : {}),
        ...(user.branch ? { branch: user.branch } : {}),
        ...(user.yearLabel ? { yearLabel: user.yearLabel } : {}),
      },
      bio: user.bio ?? '',
    },
    tier2: {
      topChannels: (profile?.topChannels ?? []).map((c) => ({
        key: c.key,
        label: c.label,
        score: c.score,
        rawWeight: c.rawWeight,
        prior: c.prior,
      })),
      topHashtags: (profile?.topHashtags ?? []).map((t) => ({
        key: t.key,
        label: t.label,
        score: t.score,
        rawWeight: t.rawWeight,
        prior: t.prior,
      })),
      topAuthors: (profile?.topAuthors ?? []).map((a) => ({
        userId: String(a.userId),
        handle: a.handle,
        score: a.score,
      })),
      aiCategories: (profile?.aiCategories ?? []).map((c) => ({
        key: c.key,
        label: c.label,
        score: c.score,
        rawWeight: c.rawWeight,
        prior: c.prior,
      })),
      profileMarkdown: profile?.profileMarkdown ?? '',
      dossierMode: (profile?.dossierMode as DossierMode) ?? 'none',
      dossierUpdatedAt: profile?.dossierUpdatedAt
        ? new Date(profile.dossierUpdatedAt).toISOString()
        : null,
      signalsUpdatedAt: profile?.signalsUpdatedAt
        ? new Date(profile.signalsUpdatedAt).toISOString()
        : null,
      usedPrior: profile?.usedPrior ?? false,
    },
    tier3: {
      nodes: Array.from(nodeMap.values()),
      edges,
    },
    rankingDiff,
  };
}

export async function updateUserContextSettings(
  userId: string,
  input: Partial<UserContextSettingsDTO>,
): Promise<UserContextSettingsDTO> {
  const existing = await UserContextProfileModel.findOne({ userId }).lean();
  const prevMuted = new Set(existing?.mutedKeys ?? []);
  const nextMuted = input.mutedKeys !== undefined ? Array.from(new Set(input.mutedKeys)) : undefined;

  const setFields: Record<string, unknown> = {};
  if (input.personalizeFeed !== undefined) setFields.personalizeFeed = input.personalizeFeed;
  if (input.personalizeAI !== undefined) setFields.personalizeAI = input.personalizeAI;
  if (nextMuted !== undefined) setFields.mutedKeys = nextMuted;

  const updated = await UserContextProfileModel.findOneAndUpdate(
    { userId },
    { $set: setFields },
    { upsert: true, new: true },
  ).lean();

  const mutedChanged =
    nextMuted !== undefined &&
    (nextMuted.length !== prevMuted.size || nextMuted.some((k) => !prevMuted.has(k)));

  if (mutedChanged) {
    await processUserContext(userId, { manual: true });
  } else {
    await invalidateUserForYouLatest(userId);
  }

  return {
    personalizeFeed: updated?.personalizeFeed ?? true,
    personalizeAI: updated?.personalizeAI ?? true,
    mutedKeys: updated?.mutedKeys ?? [],
  };
}

export async function resetUserContext(userId: string): Promise<void> {
  await Promise.all([
    clearUserSignals(userId),
    UserSignalEventModel.deleteMany({ userId }),
    UserContextProfileModel.deleteOne({ userId }),
    UserGraphEdgeModel.deleteMany({ ownerUserId: userId }),
    invalidateUserForYouLatest(userId),
  ]);
}

export function computeScopeHash(userId: string, snippetText?: string | null): string | undefined {
  if (!snippetText) return undefined;
  return crypto.createHash('sha256').update(`${userId}|${snippetText}`).digest('hex').slice(0, 12);
}
