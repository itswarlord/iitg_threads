import crypto from 'node:crypto';
import type { PostChannel, PostDTO } from '@shared';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { AIMessageMetaModel } from '../models/AIMessageMeta';
import { NotificationModel } from '../models/Notification';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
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

export interface ForYouFeedCacheAdapter {
  getLatestSnapshotId(channel?: FeedChannelFilter): Promise<string | null>;
  getSnapshot(snapshotId: string): Promise<ForYouSnapshot | null>;
  saveSnapshot(snapshot: ForYouSnapshot, channel?: FeedChannelFilter): Promise<boolean | void>;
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
