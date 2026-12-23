import {
  type CreatePostInput,
  type CreateReplyInput,
  type NotificationType,
  POST_CHANNELS,
  type PendingAIReplyDTO,
  type PostChannel,
  type PostDTO,
  type SSEEvent,
} from '@shared';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import {
  invalidateForYouLatest,
  invalidateProfile,
  invalidateTrends,
} from '../services/cache.service';
import {
  POST_POPULATE_PATHS,
  countNewRootPosts,
  deletePostWithTombstone,
  getFollowingFeed,
  getForYouFeed,
} from '../services/feed.service';
import { aiStreamBus } from '../services/llm/aiStreamBus';
import type { ContextPostNode } from '../services/llm/context';
import { orchestrator } from '../services/llm/orchestrator';
import { createNotification } from '../services/notification.service';
import { recordUserSignal } from '../services/userContext.service';
import { parsePostText } from '../utils/parsers';
import { normalizeIp } from '../utils/security';
import { type SerializablePost, serializePost } from '../utils/serialize';

const MAX_ANCESTOR_DEPTH = 30;
const FEED_TABS = new Set(['foryou', 'following']);
const VALID_CHANNELS = new Set<string>(POST_CHANNELS);

function parseChannelFilter(raw: unknown): PostChannel | 'all' {
  const val = String(raw ?? 'all').trim().toLowerCase();
  if (!val || val === 'all') return 'all';
  if (!VALID_CHANNELS.has(val)) {
    throw new AppError(400, 'INVALID_CHANNEL', 'Invalid channel filter');
  }
  return val as PostChannel;
}

type ToggleField = 'likes' | 'reposts' | 'bookmarks';

function assertObjectId(id: string, label = 'post id'): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, 'INVALID_ID', `Invalid ${label}`);
  }
}

async function fetchPopulatedPostById(
  postId: string,
): Promise<SerializablePost | null> {
  return (await PostModel.findById(postId)
    .populate(POST_POPULATE_PATHS)
    .lean()) as unknown as SerializablePost | null;
}

async function loadAncestors(
  focal: SerializablePost,
  viewerId?: string,
): Promise<PostDTO[]> {
  if (!focal.parentPostId) return [];

  const ancestors: PostDTO[] = [];
  const visited = new Set<string>([String(focal._id)]);
  let currentParentId: unknown = focal.parentPostId;

  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH && currentParentId; depth += 1) {
    const parentIdStr = String(currentParentId);
    if (visited.has(parentIdStr) || !mongoose.isValidObjectId(parentIdStr)) break;
    visited.add(parentIdStr);

    const doc = await fetchPopulatedPostById(parentIdStr);
    if (!doc) break;

    const isHiddenFailed =
      doc.aiStatus === 'failed' &&
      String(doc.aiFailure?.triggerAuthorId ?? '') !== (viewerId ?? '');
    if (!isHiddenFailed) {
      ancestors.push(serializePost(doc, viewerId));
    }
    currentParentId = doc.parentPostId;
  }

  ancestors.reverse();
  return ancestors;
}

async function togglePostArrayField(
  postId: string,
  userId: string,
  field: ToggleField,
  notificationType?: NotificationType,
): Promise<{
  active: boolean;
  count: number;
  postMeta: { authorId: string; authorHandle?: string; channel?: PostChannel; hashtags: string[] };
}> {
  assertObjectId(postId);

  const target = await PostModel.findOne({
    _id: postId,
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
  })
    .select('_id author channel hashtags')
    .populate('author', 'handle')
    .lean();

  if (!target) {
    throw new AppError(404, 'NOT_FOUND', 'Post not found or unavailable');
  }

  const pullResult = await PostModel.updateOne(
    { _id: postId, deletedAt: null, aiStatus: { $ne: 'failed' }, [field]: userId },
    { $pull: { [field]: userId } },
  );

  let active: boolean;
  if (pullResult.modifiedCount > 0) {
    active = false;
  } else {
    await PostModel.updateOne(
      { _id: postId, deletedAt: null, aiStatus: { $ne: 'failed' } },
      { $addToSet: { [field]: userId } },
    );
    active = true;
    if (notificationType) {
      await createNotification({
        recipientId: String(target.author),
        actorId: userId,
        type: notificationType,
        postId,
      });
    }
  }

  const updated = await PostModel.findById(postId).select(field).lean();
  const list = updated ? (updated[field] as unknown[] | undefined) : undefined;
  const targetAuthor =
    target.author && typeof target.author === 'object' ? (target.author as { _id?: unknown; handle?: string }) : null;
  return {
    active,
    count: Array.isArray(list) ? list.length : 0,
    postMeta: {
      authorId: targetAuthor?._id ? String(targetAuthor._id) : String(target.author),
      authorHandle: targetAuthor?.handle,
      channel: target.channel as PostChannel | undefined,
      hashtags: Array.isArray(target.hashtags) ? target.hashtags : [],
    },
  };
}

export async function getFeed(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const tab = String(req.query.tab ?? 'foryou').trim().toLowerCase();
    if (!FEED_TABS.has(tab)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid feed tab');
    }
    const channel = parseChannelFilter(req.query.channel);

    const sinceRaw = typeof req.query.since === 'string' ? req.query.since.trim() : '';
    if (sinceRaw) {
      let authorIds: unknown[] | undefined;
      if (tab === 'following') {
        const viewer = await UserModel.findById(viewerId).select('following').lean();
        if (!viewer) {
          throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
        }
        authorIds = [viewer._id, ...(viewer.following ?? [])];
      }
      const newCount = await countNewRootPosts(sinceRaw, authorIds, channel);
      res.status(200).json({ posts: [], nextCursor: null, newCount });
      return;
    }

    const cursor =
      typeof req.query.cursor === 'string' && req.query.cursor.trim()
        ? req.query.cursor.trim()
        : undefined;
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 20;

    const result =
      tab === 'following'
        ? await getFollowingFeed(viewerId, cursor, limit, channel)
        : await getForYouFeed(viewerId, cursor, limit, undefined, channel);

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function createPost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const { content, repostOfId, channel } = req.body as CreatePostInput;
    const parsed = parsePostText(content);

    let quotedAuthorId: string | null = null;
    if (repostOfId) {
      assertObjectId(repostOfId, 'repostOfId');
      const quoted = await PostModel.findById(repostOfId)
        .select('_id author deletedAt aiStatus')
        .lean();
      if (!quoted || quoted.deletedAt || quoted.aiStatus === 'failed') {
        throw new AppError(404, 'NOT_FOUND', 'Quoted post not found or unavailable');
      }
      quotedAuthorId = String(quoted.author);
    }

    const created = await PostModel.create({
      author: viewerId,
      content,
      repostOf: repostOfId ?? null,
      channel: channel ?? 'general',
      hashtags: parsed.hashtags,
      mentions: parsed.mentions,
    });

    if (quotedAuthorId) {
      await createNotification({
        recipientId: quotedAuthorId,
        actorId: viewerId,
        type: 'repost',
        postId: String(created._id),
      });
    }

    const populated = await fetchPopulatedPostById(String(created._id));
    if (!populated) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to load created post');
    }

    await Promise.all([
      invalidateForYouLatest(channel ?? 'general'),
      invalidateProfile(req.user!.handle),
      invalidateTrends(),
    ]);

    void recordUserSignal({
      userId: viewerId,
      type: 'create_post',
      postId: String(created._id),
      channel: (channel ?? 'general') as PostChannel,
      hashtags: parsed.hashtags,
    });

    const aiPending: PendingAIReplyDTO[] =
      parsed.aiTags.length > 0 && !req.user!.isAI
        ? await orchestrator.triggerForPost({
            post: populated as unknown as ContextPostNode,
            triggerAuthorId: viewerId,
            triggerAuthorHandle: req.user!.handle,
            aiTags: parsed.aiTags,
            clientIp: normalizeIp(req),
          })
        : [];

    res.status(201).json({
      post: serializePost(populated, viewerId),
      aiPending,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPostDetail(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    assertObjectId(id);
    const viewerId = req.user?.id;

    let focal = (await PostModel.findOneAndUpdate(
      { _id: id, deletedAt: null, aiStatus: { $ne: 'failed' } },
      { $inc: { views: 1 } },
      { new: true },
    )
      .populate(POST_POPULATE_PATHS)
      .lean()) as unknown as SerializablePost | null;

    if (!focal) {
      focal = await fetchPopulatedPostById(id);
      if (!focal) {
        throw new AppError(404, 'NOT_FOUND', 'Post not found');
      }
      if (
        focal.aiStatus === 'failed' &&
        String(focal.aiFailure?.triggerAuthorId ?? '') !== (viewerId ?? '')
      ) {
        throw new AppError(404, 'NOT_FOUND', 'Post not found');
      }
    }

    const replyFilter: Record<string, unknown> = { parentPostId: id };
    if (viewerId) {
      replyFilter.$or = [
        { aiStatus: { $ne: 'failed' } },
        { aiStatus: 'failed', 'aiFailure.triggerAuthorId': viewerId },
      ];
    } else {
      replyFilter.aiStatus = { $ne: 'failed' };
    }

    const [ancestors, replyDocs] = await Promise.all([
      loadAncestors(focal, viewerId),
      PostModel.find(replyFilter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(100)
        .populate(POST_POPULATE_PATHS)
        .lean() as unknown as Promise<SerializablePost[]>,
    ]);

    if (viewerId && !focal.deletedAt && focal.aiStatus !== 'failed') {
      const focalAuthor =
        focal.author && typeof focal.author === 'object' ? focal.author : null;
      void recordUserSignal({
        userId: viewerId,
        type: 'view',
        postId: String(focal._id),
        targetUserId: focalAuthor && '_id' in focalAuthor ? String(focalAuthor._id) : undefined,
        targetHandle: focalAuthor && 'handle' in focalAuthor ? String(focalAuthor.handle) : undefined,
        channel: focal.channel as PostChannel | undefined,
        hashtags: Array.isArray(focal.hashtags) ? focal.hashtags : [],
      });
    }

    res.status(200).json({
      post: serializePost(focal, viewerId),
      ancestors,
      replies: replyDocs.map((doc) => serializePost(doc, viewerId)),
    });
  } catch (err) {
    next(err);
  }
}

export async function deletePost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    const prePost = mongoose.isValidObjectId(id)
      ? await PostModel.findById(id).select('_id parentPostId hashtags aiStatus channel').lean()
      : null;

    const result = await deletePostWithTombstone(id, req.user!.id);

    if (prePost && prePost.aiStatus !== 'failed') {
      const invalidations: Promise<void>[] = [
        invalidateProfile(req.user!.handle),
        invalidateForYouLatest((prePost.channel as PostChannel | undefined) ?? 'general'),
      ];
      if (!prePost.parentPostId || (prePost.hashtags?.length ?? 0) > 0) {
        invalidations.push(invalidateTrends());
      }
      await Promise.all(invalidations);
    }

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function likePost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    const { active, count, postMeta } = await togglePostArrayField(id, req.user!.id, 'likes', 'like');
    void recordUserSignal({
      userId: req.user!.id,
      type: active ? 'like' : 'unlike',
      postId: id,
      targetUserId: postMeta.authorId,
      targetHandle: postMeta.authorHandle,
      channel: postMeta.channel,
      hashtags: postMeta.hashtags,
    });
    await Promise.all([invalidateForYouLatest(), invalidateTrends()]);
    res.status(200).json({ liked: active, likesCount: count });
  } catch (err) {
    next(err);
  }
}

export async function repostPost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    const { active, count, postMeta } = await togglePostArrayField(
      id,
      req.user!.id,
      'reposts',
      'repost',
    );
    void recordUserSignal({
      userId: req.user!.id,
      type: active ? 'repost' : 'unrepost',
      postId: id,
      targetUserId: postMeta.authorId,
      targetHandle: postMeta.authorHandle,
      channel: postMeta.channel,
      hashtags: postMeta.hashtags,
    });
    await Promise.all([invalidateForYouLatest(), invalidateTrends()]);
    res.status(200).json({ reposted: active, repostsCount: count });
  } catch (err) {
    next(err);
  }
}

export async function bookmarkPost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    const { active, count, postMeta } = await togglePostArrayField(id, req.user!.id, 'bookmarks');
    void recordUserSignal({
      userId: req.user!.id,
      type: active ? 'bookmark' : 'unbookmark',
      postId: id,
      targetUserId: postMeta.authorId,
      targetHandle: postMeta.authorHandle,
      channel: postMeta.channel,
      hashtags: postMeta.hashtags,
    });
    res.status(200).json({ bookmarked: active, bookmarksCount: count });
  } catch (err) {
    next(err);
  }
}

export async function replyToPost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parentId = String(req.params.id ?? '').trim();
    assertObjectId(parentId);

    const parent = await PostModel.findById(parentId)
      .select('_id author rootPostId channel deletedAt aiStatus')
      .populate('author', 'handle')
      .lean();
    if (!parent) {
      throw new AppError(404, 'NOT_FOUND', 'Post not found');
    }
    if (parent.deletedAt || parent.aiStatus === 'failed') {
      throw new AppError(400, 'POST_UNAVAILABLE', 'Cannot reply to a deleted or failed post');
    }

    const viewerId = req.user!.id;
    const { content } = req.body as CreateReplyInput;
    const parsed = parsePostText(content);
    const rootPostId = parent.rootPostId ?? parent._id;

    const reply = await PostModel.create({
      author: viewerId,
      content,
      parentPostId: parent._id,
      rootPostId,
      channel: (parent.channel as PostChannel | undefined) ?? 'general',
      hashtags: parsed.hashtags,
      mentions: parsed.mentions,
    });

    await PostModel.updateOne({ _id: parent._id }, { $inc: { repliesCount: 1 } });

    const parentAuthor =
      parent.author && typeof parent.author === 'object' ? (parent.author as { _id?: unknown; handle?: string }) : null;
    await createNotification({
      recipientId: parentAuthor?._id ? String(parentAuthor._id) : String(parent.author),
      actorId: viewerId,
      type: 'reply',
      postId: String(reply._id),
    });

    const populated = await fetchPopulatedPostById(String(reply._id));
    if (!populated) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to load created reply');
    }

    const invalidations: Promise<void>[] = [invalidateProfile(req.user!.handle)];
    if (parsed.hashtags.length > 0) {
      invalidations.push(invalidateTrends());
    }
    await Promise.all(invalidations);

    void recordUserSignal({
      userId: viewerId,
      type: 'reply',
      postId: String(reply._id),
      targetUserId: parentAuthor?._id ? String(parentAuthor._id) : String(parent.author),
      targetHandle: parentAuthor?.handle,
      channel: (parent.channel as PostChannel | undefined) ?? 'general',
      hashtags: parsed.hashtags,
    });

    const aiPending: PendingAIReplyDTO[] =
      parsed.aiTags.length > 0 && !req.user!.isAI
        ? await orchestrator.triggerForPost({
            post: populated as unknown as ContextPostNode,
            triggerAuthorId: viewerId,
            triggerAuthorHandle: req.user!.handle,
            aiTags: parsed.aiTags,
            clientIp: normalizeIp(req),
          })
        : [];

    res.status(201).json({
      post: serializePost(populated, viewerId),
      aiPending,
    });
  } catch (err) {
    next(err);
  }
}

export async function getBookmarks(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const docs = (await PostModel.find({
      bookmarks: viewerId,
      deletedAt: null,
      aiStatus: { $ne: 'failed' },
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(100)
      .populate(POST_POPULATE_PATHS)
      .lean()) as unknown as SerializablePost[];

    res.status(200).json({
      posts: docs.map((doc) => serializePost(doc, viewerId)),
    });
  } catch (err) {
    next(err);
  }
}

export async function streamPostAI(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const pendingId = String(req.params.id ?? '').trim();
    const viewerId = req.user!.id;
    const snap = aiStreamBus.getSnapshot(pendingId);
    if (!snap) {
      throw new AppError(404, 'NOT_FOUND', 'AI stream not found or expired');
    }
    if (snap.triggerAuthorId !== viewerId) {
      throw new AppError(403, 'FORBIDDEN', 'Access denied to this AI stream');
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let unsubscribe: (() => void) | null = null;
    const heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 15_000);
    heartbeat.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribe = null;
      if (!res.writableEnded) {
        res.end();
      }
    };

    const writeSSE = (event: SSEEvent) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      if (event.type === 'done' || event.type === 'error') {
        cleanup();
      }
    };

    const sub = aiStreamBus.subscribe(pendingId, viewerId, writeSSE);
    if (!sub.ok) {
      writeSSE({ type: 'error', data: { message: 'AI stream unavailable' } });
      cleanup();
      return;
    }
    unsubscribe = sub.unsubscribe;

    req.on('close', () => {
      cleanup();
    });
  } catch (err) {
    next(err);
  }
}

export async function retryPostAI(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = String(req.params.id ?? '').trim();
    const aiPending = await orchestrator.retryFailedPost({
      postId: id,
      userId: req.user!.id,
      clientIp: normalizeIp(req),
    });
    res.status(202).json({ aiPending });
  } catch (err) {
    next(err);
  }
}
