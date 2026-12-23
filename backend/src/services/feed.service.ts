import crypto from 'node:crypto';
import type { FeedRankDiffItemDTO, PostChannel, PostDTO } from '@shared';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { AIMessageMetaModel } from '../models/AIMessageMeta';
import { NotificationModel } from '../models/Notification';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import { UserContextProfileModel } from '../models/UserContextProfile';
import { type SerializablePost, serializePost } from '../utils/serialize';
import { aiStreamBus } from './llm/aiStreamBus';

export type FeedChannelFilter = PostChannel | 'all';

export const POST_POPULATE_PATHS = [
  { path: 'author', select: '_id handle name isAI aiTag verified hostel branch yearLabel' },
  { path: 'aiMeta' },
  {
    path: 'repostOf',
    populate: [
      { path: 'author', select: '_id handle name isAI aiTag verified hostel branch yearLabel' },
      { path: 'aiMeta' },
    ],
  },
];

export interface ForYouSnapshot {
  snapshotId: string;
  ids: string[];
}

export interface PersonalizedForYouSnapshot extends ForYouSnapshot {
  reasons?: Record<string, string>;
}

export interface ForYouFeedCacheAdapter {
  getLatestSnapshotId(channel?: FeedChannelFilter): Promise<string | null>;
  getSnapshot(snapshotId: string): Promise<ForYouSnapshot | null>;
  saveSnapshot(snapshot: ForYouSnapshot, channel?: FeedChannelFilter): Promise<boolean | void>;
  getForYouEpoch?: () => Promise<string>;
  getUserLatestSnapshotId?: (
    userId: string,
    channel?: FeedChannelFilter,
  ) => Promise<string | null>;
  getUserSnapshot?: (
    userId: string,
    snapshotId: string,
  ) => Promise<PersonalizedForYouSnapshot | null>;
  saveUserSnapshot?: (
    userId: string,
    snapshot: PersonalizedForYouSnapshot,
    channel?: FeedChannelFilter,
  ) => Promise<boolean | void>;
}

export interface FeedRankCandidate {
  postId: string;
  gravityScore: number;
  channel: PostChannel;
  hashtags: string[];
  authorId: string;
  authorHandle?: string;
  preview?: string;
}

export interface UserFeedSignals {
  channelScores: Record<string, number>;
  hashtagScores: Record<string, number>;
  authorScores: Record<string, number>;
  mutedKeys: string[];
}

export interface RankedFeedItem {
  postId: string;
  channel: PostChannel;
  authorHandle: string;
  preview: string;
  gravityScore: number;
  finalScore: number;
  globalRank: number;
  personalizedRank: number;
  reason?: string;
}

export interface FeedPageResult {
  posts: PostDTO[];
  nextCursor: string | null;
}

const SNAPSHOT_MAX_ITEMS = 100;
let defaultFeedCacheAdapter: ForYouFeedCacheAdapter | undefined;

export function setForYouFeedCacheAdapter(adapter?: ForYouFeedCacheAdapter): void {
  defaultFeedCacheAdapter = adapter;
}

export function computeGravityScore(
  likesCount: number,
  repostsCount: number,
  repliesCount: number,
  ageHours: number,
): number {
  const safeLikes = Math.max(0, likesCount);
  const safeReposts = Math.max(0, repostsCount);
  const safeReplies = Math.max(0, repliesCount);
  const safeAge = Math.max(0, ageHours);
  return (safeLikes * 2 + safeReposts * 3 + safeReplies * 4 + 1) / Math.pow(safeAge + 2, 1.5);
}

export function clampFeedLimit(rawLimit?: number, defaultLimit = 20): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit)) return defaultLimit;
  return Math.min(50, Math.max(1, Math.trunc(rawLimit)));
}

export async function hydratePostsByIds(ids: string[], viewerId?: string): Promise<PostDTO[]> {
  if (ids.length === 0) return [];

  const docs = (await PostModel.find({
    _id: { $in: ids },
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
  })
    .populate(POST_POPULATE_PATHS)
    .lean()) as unknown as SerializablePost[];

  const byId = new Map<string, PostDTO>();
  for (const doc of docs) {
    byId.set(String(doc._id), serializePost(doc, viewerId));
  }

  const ordered: PostDTO[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (item) ordered.push(item);
  }
  return ordered;
}

interface GravityAggregateRow {
  _id: unknown;
  score: number;
}

async function aggregateForYouRows(
  refTimeMs: number,
  limit: number,
  cursor?: { score: number; id: string },
  channel?: FeedChannelFilter,
): Promise<GravityAggregateRow[]> {
  const refDate = new Date(refTimeMs);
  const ageHoursExpr = {
    $max: [0, { $divide: [{ $subtract: [refDate, '$createdAt'] }, 3_600_000] }],
  };

  const matchFilter: Record<string, unknown> = {
    parentPostId: null,
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
    createdAt: { $lte: refDate },
  };
  if (channel && channel !== 'all') {
    matchFilter.channel = channel;
  }

  const pipeline: mongoose.PipelineStage[] = [
    {
      $match: matchFilter,
    },
    {
      $addFields: {
        score: {
          $divide: [
            {
              $add: [
                { $multiply: [{ $size: { $ifNull: ['$likes', []] } }, 2] },
                { $multiply: [{ $size: { $ifNull: ['$reposts', []] } }, 3] },
                { $multiply: [{ $ifNull: ['$repliesCount', 0] }, 4] },
                1,
              ],
            },
            { $pow: [{ $add: [ageHoursExpr, 2] }, 1.5] },
          ],
        },
      },
    },
  ];

  if (cursor) {
    pipeline.push({
      $match: {
        $or: [
          { score: { $lt: cursor.score } },
          { score: cursor.score, _id: { $lt: new mongoose.Types.ObjectId(cursor.id) } },
        ],
      },
    });
  }

  pipeline.push({ $sort: { score: -1, _id: -1 } });
  pipeline.push({ $limit: limit });
  pipeline.push({ $project: { _id: 1, score: 1 } });

  return PostModel.aggregate<GravityAggregateRow>(pipeline);
}

const MUTED_PENALTY = -0.7;

export function rankForYouForUser(
  candidates: FeedRankCandidate[],
  signals: UserFeedSignals,
): RankedFeedItem[] {
  if (candidates.length === 0) return [];

  const mutedSet = new Set(signals.mutedKeys.map((k) => k.trim().toLowerCase()).filter(Boolean));

  let topChannel: string | null = null;
  let topChannelScore = 0;
  for (const [ch, score] of Object.entries(signals.channelScores)) {
    if (score > topChannelScore && !mutedSet.has(`channel:${ch.toLowerCase()}`)) {
      topChannel = ch.toLowerCase();
      topChannelScore = score;
    }
  }

  const byGravityOrder = [...candidates].sort((a, b) => b.gravityScore - a.gravityScore);
  const globalRankMap = new Map<string, number>();
  byGravityOrder.forEach((c, idx) => {
    globalRankMap.set(c.postId, idx + 1);
  });

  const chScale = Math.max(1, ...Object.values(signals.channelScores));
  const tagScale = Math.max(1, ...Object.values(signals.hashtagScores));
  const authorScale = Math.max(1, ...Object.values(signals.authorScores));

  const scored = candidates.map((c) => {
    const chKey = c.channel.toLowerCase();
    const isChannelMuted = mutedSet.has(`channel:${chKey}`);
    const chRaw = Math.max(0, Math.min(1, (signals.channelScores[chKey] ?? signals.channelScores[c.channel] ?? 0) / chScale));
    const channelBoost = isChannelMuted ? MUTED_PENALTY : chRaw * 0.45;

    const normTags = c.hashtags.map((t) => t.toLowerCase().replace(/^#/, '')).filter(Boolean);
    const isTagMuted = normTags.some((t) => mutedSet.has(`tag:${t}`));
    let bestTag = '';
    let bestTagScore = 0;
    for (const tag of normTags) {
      const s = Math.max(0, Math.min(1, (signals.hashtagScores[tag] ?? 0) / tagScale));
      if (s > bestTagScore) {
        bestTagScore = s;
        bestTag = tag;
      }
    }
    const tagBoost = isTagMuted ? MUTED_PENALTY : bestTagScore * 0.4;

    const normHandle = c.authorHandle ? c.authorHandle.toLowerCase().replace(/^@/, '') : '';
    const isAuthorMuted =
      mutedSet.has(`author:${c.authorId.toLowerCase()}`) ||
      (normHandle ? mutedSet.has(`author:${normHandle}`) : false);
    const authorRaw = Math.max(
      0,
      Math.min(
        1,
        (signals.authorScores[c.authorId] ?? (normHandle ? signals.authorScores[normHandle] : 0) ?? 0) /
          authorScale,
      ),
    );
    const authorBoost = isAuthorMuted ? MUTED_PENALTY : authorRaw * 0.35;

    const isMuted = isChannelMuted || isTagMuted || isAuthorMuted;
    const finalScore = isMuted
      ? c.gravityScore * Math.max(0.2, 1 + MUTED_PENALTY)
      : c.gravityScore * Math.max(0.2, 1 + channelBoost + tagBoost + authorBoost);

    let baseReason: string | undefined;
    if (!isChannelMuted && channelBoost > 0 && channelBoost >= tagBoost && channelBoost >= authorBoost) {
      baseReason = `For your #${c.channel} interest`;
    } else if (!isTagMuted && tagBoost > 0 && tagBoost >= authorBoost && bestTag) {
      baseReason = `Matches #${bestTag}`;
    } else if (!isAuthorMuted && authorBoost > 0 && normHandle) {
      baseReason = `You engage with @${normHandle}`;
    }

    return {
      postId: c.postId,
      channel: c.channel,
      authorHandle: normHandle || 'user',
      preview: c.preview ?? '',
      gravityScore: c.gravityScore,
      finalScore,
      globalRank: globalRankMap.get(c.postId) ?? 1,
      baseReason,
      isMuted,
    };
  });

  const byPersonalized = [...scored].sort((a, b) => b.finalScore - a.finalScore);
  const byGravity = [...scored].sort((a, b) => b.gravityScore - a.gravityScore);
  const used = new Set<string>();
  const result: RankedFeedItem[] = [];

  for (let slot = 0; slot < scored.length; slot++) {
    let picked: (typeof scored)[number] | undefined;
    let reasonOverride: string | undefined;

    if (slot % 5 === 4 && topChannel) {
      const serendipity =
        byGravity.find(
          (item) => !used.has(item.postId) && item.channel.toLowerCase() !== topChannel && !item.isMuted,
        ) ??
        byGravity.find((item) => !used.has(item.postId) && item.channel.toLowerCase() !== topChannel);
      if (serendipity) {
        picked = serendipity;
        reasonOverride = 'Fresh on campus';
      }
    }

    if (!picked) {
      picked = byPersonalized.find((item) => !used.has(item.postId));
    }

    if (!picked) break;
    used.add(picked.postId);

    result.push({
      postId: picked.postId,
      channel: picked.channel,
      authorHandle: picked.authorHandle,
      preview: picked.preview,
      gravityScore: picked.gravityScore,
      finalScore: picked.finalScore,
      globalRank: picked.globalRank,
      personalizedRank: slot + 1,
      reason: reasonOverride ?? picked.baseReason,
    });
  }

  return result;
}

async function loadUserSignalsForFeed(viewerId: string): Promise<UserFeedSignals | null> {
  if (!mongoose.isValidObjectId(viewerId)) return null;
  const profile = await UserContextProfileModel.findOne({ userId: viewerId })
    .select('personalizeFeed topChannels topHashtags topAuthors mutedKeys')
    .lean();
  if (!profile || profile.personalizeFeed === false) return null;

  const channelScores: Record<string, number> = {};
  for (const item of profile.topChannels ?? []) {
    if (item.score > 0) channelScores[item.key.toLowerCase()] = item.score;
  }

  const hashtagScores: Record<string, number> = {};
  for (const item of profile.topHashtags ?? []) {
    if (item.score > 0) hashtagScores[item.key.toLowerCase().replace(/^#/, '')] = item.score;
  }

  const authorScores: Record<string, number> = {};
  for (const item of profile.topAuthors ?? []) {
    if (item.score > 0) {
      authorScores[String(item.userId)] = item.score;
      if (item.handle) authorScores[item.handle.toLowerCase().replace(/^@/, '')] = item.score;
    }
  }

  const mutedKeys = (profile.mutedKeys ?? []).map((k) => k.toLowerCase());
  const hasAnySignal =
    Object.keys(channelScores).length > 0 ||
    Object.keys(hashtagScores).length > 0 ||
    Object.keys(authorScores).length > 0 ||
    mutedKeys.length > 0;

  if (!hasAnySignal) return null;
  return { channelScores, hashtagScores, authorScores, mutedKeys };
}

async function buildPersonalizedCandidates(rows: GravityAggregateRow[]): Promise<FeedRankCandidate[]> {
  if (rows.length === 0) return [];
  const scoreMap = new Map<string, number>();
  for (const r of rows) {
    scoreMap.set(String(r._id), r.score);
  }

  const docs = await PostModel.find({
    _id: { $in: rows.map((r) => r._id) },
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
  })
    .select('_id channel hashtags author content')
    .populate('author', 'handle')
    .lean<
      Array<{
        _id: unknown;
        channel?: PostChannel;
        hashtags?: string[];
        author?: { _id?: unknown; handle?: string } | unknown;
        content?: string;
      }>
    >();

  const byId = new Map<string, FeedRankCandidate>();
  for (const doc of docs) {
    const id = String(doc._id);
    const authorObj =
      doc.author && typeof doc.author === 'object' ? (doc.author as { _id?: unknown; handle?: string }) : null;
    byId.set(id, {
      postId: id,
      gravityScore: scoreMap.get(id) ?? 0,
      channel: doc.channel ?? 'general',
      hashtags: doc.hashtags ?? [],
      authorId: authorObj?._id ? String(authorObj._id) : String(doc.author ?? ''),
      authorHandle: authorObj?.handle,
      preview: (doc.content ?? '').slice(0, 120),
    });
  }

  const ordered: FeedRankCandidate[] = [];
  for (const r of rows) {
    const c = byId.get(String(r._id));
    if (c) ordered.push(c);
  }
  return ordered;
}

export async function computeFeedRankingPreview(
  userId: string,
  signalsOverride?: UserFeedSignals | null,
): Promise<FeedRankDiffItemDTO[]> {
  const signals = signalsOverride !== undefined ? signalsOverride : await loadUserSignalsForFeed(userId);
  if (!signals) return [];

  const rows = await aggregateForYouRows(Date.now(), 30);
  const candidates = await buildPersonalizedCandidates(rows);
  if (candidates.length === 0) return [];

  const ranked = rankForYouForUser(candidates, signals);
  const items: FeedRankDiffItemDTO[] = ranked.map((item) => ({
    postId: item.postId,
    preview: item.preview,
    channel: item.channel,
    authorHandle: item.authorHandle,
    globalRank: item.globalRank,
    personalizedRank: item.personalizedRank,
    delta: item.globalRank - item.personalizedRank,
    reason: item.reason ?? 'Gravity baseline',
  }));

  const moved = items.filter((i) => i.delta !== 0);
  if (moved.length >= 3) {
    return moved.slice(0, 5);
  }
  const seen = new Set(moved.map((m) => m.postId));
  const padded = [...moved];
  for (const item of items) {
    if (padded.length >= 5) break;
    if (!seen.has(item.postId)) {
      padded.push(item);
      seen.add(item.postId);
    }
  }
  return padded;
}

function parseSnapshotCursor(cursor: string): { snapshotId: string; offset: number } {
  const parts = cursor.split(':');
  if (parts.length !== 3 || parts[0] !== 'snap' || !parts[1]) {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
  }
  const offset = Number(parts[2]);
  if (!Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
  }
  return { snapshotId: parts[1], offset };
}

function parseOfflineForYouCursor(cursor: string): {
  refTimeMs: number;
  score: number;
  id: string;
} {
  const parts = cursor.split('_');
  if (parts.length !== 3) {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
  }
  const refTimeMs = Number(parts[0]);
  const score = Number(parts[1]);
  const id = parts[2];
  if (!Number.isFinite(refTimeMs) || refTimeMs <= 0 || !Number.isFinite(score) || !mongoose.isValidObjectId(id)) {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
  }
  return { refTimeMs, score, id };
}

async function getForYouOffline(
  viewerId: string,
  limit: number,
  parsedCursor?: { refTimeMs: number; score: number; id: string },
  channel: FeedChannelFilter = 'all',
): Promise<FeedPageResult> {
  const refTimeMs = parsedCursor?.refTimeMs ?? Date.now();
  const rows = await aggregateForYouRows(
    refTimeMs,
    limit + 1,
    parsedCursor ? { score: parsedCursor.score, id: parsedCursor.id } : undefined,
    channel,
  );

  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const posts = await hydratePostsByIds(
    pageRows.map((r) => String(r._id)),
    viewerId,
  );

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow ? `${refTimeMs}_${lastRow.score}_${String(lastRow._id)}` : null;

  return { posts, nextCursor };
}

export async function getForYouFeed(
  viewerId: string,
  cursor?: string,
  limit = 20,
  cache: ForYouFeedCacheAdapter | undefined = defaultFeedCacheAdapter,
  channel: FeedChannelFilter = 'all',
): Promise<FeedPageResult> {
  const safeLimit = clampFeedLimit(limit);
  const trimmedCursor = cursor?.trim() || undefined;

  if (trimmedCursor && !trimmedCursor.startsWith('snap:')) {
    return getForYouOffline(
      viewerId,
      safeLimit,
      parseOfflineForYouCursor(trimmedCursor),
      channel,
    );
  }

  if (cache) {
    const canPersonalize =
      typeof cache.getUserLatestSnapshotId === 'function' &&
      typeof cache.getUserSnapshot === 'function' &&
      typeof cache.saveUserSnapshot === 'function';
    const userSignals = canPersonalize ? await loadUserSignalsForFeed(viewerId) : null;

    if (userSignals && canPersonalize) {
      let userSnapshot: PersonalizedForYouSnapshot | null = null;
      let offset = 0;

      if (trimmedCursor?.startsWith('snap:')) {
        const parsed = parseSnapshotCursor(trimmedCursor);
        offset = parsed.offset;
        userSnapshot = (await cache.getUserSnapshot!(viewerId, parsed.snapshotId)) ?? null;
        if (!userSnapshot) {
          const latestId = await cache.getUserLatestSnapshotId!(viewerId, channel);
          if (latestId) {
            userSnapshot = (await cache.getUserSnapshot!(viewerId, latestId)) ?? null;
          }
        }
      } else {
        const latestId = await cache.getUserLatestSnapshotId!(viewerId, channel);
        if (latestId) {
          userSnapshot = (await cache.getUserSnapshot!(viewerId, latestId)) ?? null;
        }
      }

      if (!userSnapshot) {
        const refTimeMs = Date.now();
        const rows = await aggregateForYouRows(refTimeMs, SNAPSHOT_MAX_ITEMS, undefined, channel);
        const candidates = await buildPersonalizedCandidates(rows);
        const ranked = rankForYouForUser(candidates, userSignals);
        const reasons: Record<string, string> = {};
        for (const item of ranked) {
          if (item.reason) reasons[item.postId] = item.reason;
        }
        const freshSnapshot: PersonalizedForYouSnapshot = {
          snapshotId: crypto.randomUUID(),
          ids: ranked.map((r) => r.postId),
          reasons,
        };
        const saved = await cache.saveUserSnapshot!(viewerId, freshSnapshot, channel);
        if (saved !== false) {
          userSnapshot = freshSnapshot;
        } else {
          const pageItems = ranked.slice(offset, offset + safeLimit);
          const posts = await hydratePostsByIds(
            pageItems.map((r) => r.postId),
            viewerId,
          );
          for (const post of posts) {
            if (reasons[post.id]) post.feedReason = reasons[post.id];
          }
          const hasMore = offset + safeLimit < ranked.length;
          const lastRow = rows[Math.min(offset + safeLimit - 1, rows.length - 1)];
          return {
            posts,
            nextCursor:
              hasMore && lastRow ? `${refTimeMs}_${lastRow.score}_${String(lastRow._id)}` : null,
          };
        }
      }

      const pageIds = userSnapshot.ids.slice(offset, offset + safeLimit);
      const nextOffset = offset + safeLimit;
      const nextCursor =
        nextOffset < userSnapshot.ids.length ? `snap:${userSnapshot.snapshotId}:${nextOffset}` : null;
      const posts = await hydratePostsByIds(pageIds, viewerId);
      if (userSnapshot.reasons) {
        for (const post of posts) {
          const reason = userSnapshot.reasons[post.id];
          if (reason) post.feedReason = reason;
        }
      }
      return { posts, nextCursor };
    }

    let snapshot: ForYouSnapshot | null = null;
    let offset = 0;

    if (trimmedCursor?.startsWith('snap:')) {
      const parsed = parseSnapshotCursor(trimmedCursor);
      offset = parsed.offset;
      snapshot = await cache.getSnapshot(parsed.snapshotId);
      if (!snapshot) {
        const latestId = await cache.getLatestSnapshotId(channel);
        if (latestId) {
          snapshot = await cache.getSnapshot(latestId);
        }
      }
    } else {
      const latestId = await cache.getLatestSnapshotId(channel);
      if (latestId) {
        snapshot = await cache.getSnapshot(latestId);
      }
    }

    if (!snapshot) {
      const refTimeMs = Date.now();
      const rows = await aggregateForYouRows(refTimeMs, SNAPSHOT_MAX_ITEMS, undefined, channel);
      const freshSnapshot: ForYouSnapshot = {
        snapshotId: crypto.randomUUID(),
        ids: rows.map((r) => String(r._id)),
      };
      const saved = await cache.saveSnapshot(freshSnapshot, channel);
      if (saved !== false) {
        snapshot = freshSnapshot;
      } else {
        const pageRows = rows.slice(offset, offset + safeLimit);
        const posts = await hydratePostsByIds(
          pageRows.map((r) => String(r._id)),
          viewerId,
        );
        const hasMore = offset + safeLimit < rows.length;
        const lastRow = pageRows[pageRows.length - 1];
        return {
          posts,
          nextCursor:
            hasMore && lastRow ? `${refTimeMs}_${lastRow.score}_${String(lastRow._id)}` : null,
        };
      }
    }

    const pageIds = snapshot.ids.slice(offset, offset + safeLimit);
    const nextOffset = offset + safeLimit;
    const nextCursor =
      nextOffset < snapshot.ids.length ? `snap:${snapshot.snapshotId}:${nextOffset}` : null;
    const posts = await hydratePostsByIds(pageIds, viewerId);
    return { posts, nextCursor };
  }

  if (trimmedCursor?.startsWith('snap:')) {
    // Graceful fallback if Redis went offline mid-scroll without a cache adapter
    const { offset } = parseSnapshotCursor(trimmedCursor);
    const refTimeMs = Date.now();
    const rows = await aggregateForYouRows(refTimeMs, SNAPSHOT_MAX_ITEMS, undefined, channel);
    const pageRows = rows.slice(offset, offset + safeLimit);
    const posts = await hydratePostsByIds(
      pageRows.map((r) => String(r._id)),
      viewerId,
    );
    const hasMore = offset + safeLimit < rows.length;
    const lastRow = pageRows[pageRows.length - 1];
    return {
      posts,
      nextCursor:
        hasMore && lastRow ? `${refTimeMs}_${lastRow.score}_${String(lastRow._id)}` : null,
    };
  }

  return getForYouOffline(viewerId, safeLimit, undefined, channel);
}

export async function getFollowingFeed(
  viewerId: string,
  cursor?: string,
  limit = 20,
  channel: FeedChannelFilter = 'all',
): Promise<FeedPageResult> {
  const safeLimit = clampFeedLimit(limit);
  const viewer = await UserModel.findById(viewerId).select('following').lean();
  if (!viewer) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const authorIds = [viewer._id, ...(viewer.following ?? [])];
  const filter: Record<string, unknown> = {
    parentPostId: null,
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
    author: { $in: authorIds },
  };
  if (channel !== 'all') {
    filter.channel = channel;
  }

  const trimmedCursor = cursor?.trim();
  if (trimmedCursor) {
    const parts = trimmedCursor.split('_');
    if (parts.length !== 2) {
      throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
    }
    const cursorDate = new Date(parts[0]);
    const cursorId = parts[1];
    if (Number.isNaN(cursorDate.getTime()) || !mongoose.isValidObjectId(cursorId)) {
      throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
    }
    filter.$or = [
      { createdAt: { $lt: cursorDate } },
      { createdAt: cursorDate, _id: { $lt: new mongoose.Types.ObjectId(cursorId) } },
    ];
  }

  const docs = (await PostModel.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(safeLimit + 1)
    .populate(POST_POPULATE_PATHS)
    .lean()) as unknown as SerializablePost[];

  const hasMore = docs.length > safeLimit;
  const pageDocs = docs.slice(0, safeLimit);
  const lastDoc = pageDocs[pageDocs.length - 1];
  const nextCursor =
    hasMore && lastDoc
      ? `${new Date(lastDoc.createdAt).toISOString()}_${String(lastDoc._id)}`
      : null;

  return {
    posts: pageDocs.map((doc) => serializePost(doc, viewerId)),
    nextCursor,
  };
}

export async function countNewRootPosts(
  sinceIso: string,
  authorIds?: unknown[],
  channel: FeedChannelFilter = 'all',
): Promise<number> {
  const sinceDate = new Date(sinceIso);
  if (Number.isNaN(sinceDate.getTime())) {
    throw new AppError(400, 'INVALID_SINCE', 'Invalid since timestamp');
  }

  const filter: Record<string, unknown> = {
    parentPostId: null,
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
    createdAt: { $gt: sinceDate },
  };
  if (authorIds && authorIds.length > 0) {
    filter.author = { $in: authorIds };
  }
  if (channel !== 'all') {
    filter.channel = channel;
  }

  return PostModel.countDocuments(filter);
}

async function purgeFailedChildren(parentId: unknown): Promise<void> {
  const failedChildren = await PostModel.find({
    parentPostId: parentId,
    aiStatus: 'failed',
  })
    .select('_id')
    .lean();

  if (failedChildren.length === 0) return;

  const failedIds = failedChildren.map((c) => c._id);
  await Promise.all([
    PostModel.deleteMany({ _id: { $in: failedIds } }),
    AIMessageMetaModel.deleteMany({ post: { $in: failedIds } }),
    NotificationModel.deleteMany({ post: { $in: failedIds } }),
  ]);
}

async function hasBlockingReferences(postId: unknown): Promise<boolean> {
  if (aiStreamBus.hasActiveStreamForTarget(String(postId))) {
    return true;
  }
  const [nonFailedChildren, activeQuotes] = await Promise.all([
    PostModel.countDocuments({
      parentPostId: postId,
      aiStatus: { $ne: 'failed' },
    }),
    PostModel.countDocuments({
      repostOf: postId,
      deletedAt: null,
      aiStatus: { $ne: 'failed' },
    }),
  ]);
  return nonFailedChildren > 0 || activeQuotes > 0;
}

async function hardDeletePostAndCleanup(
  postId: unknown,
  parentPostId: unknown,
  isFailedPost: boolean,
): Promise<void> {
  await Promise.all([
    PostModel.deleteOne({ _id: postId }),
    AIMessageMetaModel.deleteMany({ post: postId }),
    NotificationModel.deleteMany({ post: postId }),
  ]);

  if (parentPostId && !isFailedPost) {
    await PostModel.updateOne(
      { _id: parentPostId, repliesCount: { $gt: 0 } },
      { $inc: { repliesCount: -1 } },
    );
  }
}

async function pruneTombstoneUpward(startPostId: unknown): Promise<void> {
  let currentId: unknown = startPostId;
  const visited = new Set<string>();

  while (currentId) {
    const idStr = String(currentId);
    if (visited.has(idStr)) break;
    visited.add(idStr);

    const current = await PostModel.findById(currentId)
      .select('_id parentPostId repostOf deletedAt aiStatus')
      .lean();
    if (!current || !current.deletedAt) break;

    await purgeFailedChildren(current._id);
    if (await hasBlockingReferences(current._id)) break;

    await hardDeletePostAndCleanup(
      current._id,
      current.parentPostId,
      current.aiStatus === 'failed',
    );
    currentId = current.parentPostId;
  }
}

export async function deletePostWithTombstone(
  postId: string,
  userId: string,
): Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }> {
  if (!mongoose.isValidObjectId(postId)) {
    throw new AppError(400, 'INVALID_ID', 'Invalid post id');
  }

  const post = await PostModel.findById(postId)
    .select('_id author parentPostId repostOf deletedAt aiStatus aiFailure')
    .lean();
  if (!post) {
    throw new AppError(404, 'NOT_FOUND', 'Post not found');
  }

  const isOwner =
    String(post.author) === userId ||
    (post.aiStatus === 'failed' && String(post.aiFailure?.triggerAuthorId) === userId);
  if (!isOwner) {
    throw new AppError(403, 'FORBIDDEN', 'You can only delete your own posts');
  }

  if (post.deletedAt) {
    throw new AppError(404, 'NOT_FOUND', 'Post not found');
  }

  // aiStatus === 'failed' children never block parent deletion or trigger tombstones
  await purgeFailedChildren(post._id);

  if (await hasBlockingReferences(post._id)) {
    await PostModel.updateOne(
      { _id: post._id },
      {
        $set: {
          deletedAt: new Date(),
          content: '',
          hashtags: [],
          mentions: [],
          likes: [],
          reposts: [],
          bookmarks: [],
          repostOf: null,
        },
      },
    );

    if (post.repostOf) {
      await pruneTombstoneUpward(post.repostOf);
    }

    return { deletedId: String(post._id), mode: 'tombstone' };
  }

  await hardDeletePostAndCleanup(post._id, post.parentPostId, post.aiStatus === 'failed');

  if (post.parentPostId) {
    await pruneTombstoneUpward(post.parentPostId);
  }
  if (post.repostOf) {
    await pruneTombstoneUpward(post.repostOf);
  }

  return { deletedId: String(post._id), mode: 'hard' };
}
