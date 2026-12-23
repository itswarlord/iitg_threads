import mongoose from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface InMemoryPost {
  _id: mongoose.Types.ObjectId;
  author: mongoose.Types.ObjectId;
  content: string;
  parentPostId: mongoose.Types.ObjectId | null;
  rootPostId: mongoose.Types.ObjectId | null;
  repostOf: mongoose.Types.ObjectId | null;
  likes: mongoose.Types.ObjectId[];
  reposts: mongoose.Types.ObjectId[];
  bookmarks: mongoose.Types.ObjectId[];
  repliesCount: number;
  views: number;
  hashtags: string[];
  mentions: string[];
  aiMeta: mongoose.Types.ObjectId | null;
  aiStatus?: 'ok' | 'failed';
  aiFailure?: {
    triggerTag: string;
    triggerAuthorId: mongoose.Types.ObjectId;
    errorMessage: string;
    retryable: boolean;
    attemptedProviders: string[];
  } | null;
  contextCheckpoint?: {
    summary: string;
    throughPostId: mongoose.Types.ObjectId;
    throughDepth: number;
    mode: 'llm' | 'heuristic';
    updatedAt: Date;
  } | null;
  deletedAt: Date | null;
  createdAt: Date;
}

interface InMemoryUser {
  _id: mongoose.Types.ObjectId;
  handle: string;
  name: string;
  isAI: boolean;
}

const db = {
  users: new Map<string, InMemoryUser>(),
  posts: new Map<string, InMemoryPost>(),
  metas: new Map<string, { _id: mongoose.Types.ObjectId; post: mongoose.Types.ObjectId }>(),
  notifications: new Map<string, { _id: mongoose.Types.ObjectId; post: mongoose.Types.ObjectId | null }>(),
};

function matchesCondition(doc: Record<string, unknown>, key: string, cond: unknown): boolean {
  const val = doc[key];
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
    const obj = cond as Record<string, unknown>;
    if ('$ne' in obj) {
      const target = obj.$ne;
      if (target === null) return val !== null && val !== undefined;
      if (String(val) === String(target)) return false;
    }
    if ('$in' in obj && Array.isArray(obj.$in)) {
      const set = new Set(obj.$in.map((x) => String(x)));
      if (!set.has(String(val))) return false;
    }
    if ('$lte' in obj && obj.$lte instanceof Date) {
      if (!(val instanceof Date) || val.getTime() > obj.$lte.getTime()) return false;
    }
    if ('$lt' in obj) {
      const lt = obj.$lt;
      if (lt instanceof Date) {
        if (!(val instanceof Date) || val.getTime() >= lt.getTime()) return false;
      } else if (lt instanceof mongoose.Types.ObjectId) {
        if (String(val) >= String(lt)) return false;
      } else if (typeof lt === 'number') {
        if (typeof val !== 'number' || val >= lt) return false;
      }
    }
    if ('$gt' in obj && typeof obj.$gt === 'number') {
      if (typeof val !== 'number' || val <= obj.$gt) return false;
    }
    return true;
  }

  if (cond === null) return val === null || val === undefined;
  return String(val) === String(cond);
}

function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(value)) {
      const anyMatch = value.some((sub) => matchesFilter(doc, sub as Record<string, unknown>));
      if (!anyMatch) return false;
      continue;
    }
    if (!matchesCondition(doc, key, value)) return false;
  }
  return true;
}

function makeQuery<T>(resolve: () => T) {
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    limit: () => query,
    lean: async () => resolve(),
    then: (onFulfilled: (val: T) => unknown, onRejected?: (err: unknown) => unknown) =>
      Promise.resolve(resolve()).then(onFulfilled, onRejected),
  };
  return query;
}

vi.mock('../../backend/src/models/User', () => ({
  UserModel: {
    findById: (id: unknown) =>
      makeQuery(() => {
        const u = db.users.get(String(id));
        return u ? { ...u } : null;
      }),
  },
}));

vi.mock('../../backend/src/models/AIMessageMeta', () => ({
  AIMessageMetaModel: {
    deleteMany: async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (const [id, meta] of db.metas.entries()) {
        if (matchesFilter(meta as unknown as Record<string, unknown>, filter)) {
          db.metas.delete(id);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  },
}));

vi.mock('../../backend/src/models/Notification', () => ({
  NotificationModel: {
    deleteMany: async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (const [id, notif] of db.notifications.entries()) {
        if (matchesFilter(notif as unknown as Record<string, unknown>, filter)) {
          db.notifications.delete(id);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  },
}));

vi.mock('../../backend/src/models/Post', () => ({
  PostModel: {
    findById: (id: unknown) =>
      makeQuery(() => {
        const p = db.posts.get(String(id));
        return p ? { ...p } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeQuery(() => {
        const results: Array<Record<string, unknown>> = [];
        for (const post of db.posts.values()) {
          if (matchesFilter(post as unknown as Record<string, unknown>, filter)) {
            const author = db.users.get(String(post.author)) ?? null;
            const repostOfRaw = post.repostOf ? db.posts.get(String(post.repostOf)) ?? null : null;
            const repostOf = repostOfRaw
              ? {
                  ...repostOfRaw,
                  author: db.users.get(String(repostOfRaw.author)) ?? null,
                }
              : null;
            results.push({
              ...post,
              author,
              repostOf,
              aiMeta: null,
            });
          }
        }
        return results;
      }),
    countDocuments: async (filter: Record<string, unknown>) => {
      let count = 0;
      for (const post of db.posts.values()) {
        if (matchesFilter(post as unknown as Record<string, unknown>, filter)) {
          count += 1;
        }
      }
      return count;
    },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      let modifiedCount = 0;
      for (const post of db.posts.values()) {
        if (matchesFilter(post as unknown as Record<string, unknown>, filter)) {
          const rec = post as unknown as Record<string, unknown>;
          if (update.$set && typeof update.$set === 'object') {
            Object.assign(rec, update.$set);
          }
          if (update.$inc && typeof update.$inc === 'object') {
            for (const [k, delta] of Object.entries(update.$inc)) {
              rec[k] = Number(rec[k] ?? 0) + Number(delta);
            }
          }
          modifiedCount += 1;
          break;
        }
      }
      return { modifiedCount };
    },
    deleteOne: async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (const [id, post] of db.posts.entries()) {
        if (matchesFilter(post as unknown as Record<string, unknown>, filter)) {
          db.posts.delete(id);
          deletedCount += 1;
          break;
        }
      }
      return { deletedCount };
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (const [id, post] of db.posts.entries()) {
        if (matchesFilter(post as unknown as Record<string, unknown>, filter)) {
          db.posts.delete(id);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
    aggregate: async (pipeline: Array<Record<string, unknown>>) => {
      const firstMatch = (pipeline[0]?.$match ?? {}) as Record<string, unknown>;
      const addFields = pipeline.find((stage) => '$addFields' in stage) as
        | { $addFields: { score: { $divide: [unknown, { $pow: [{ $add: [unknown, number] }, number] }] } } }
        | undefined;
      const refDate: Date =
        (firstMatch.createdAt as { $lte?: Date } | undefined)?.$lte ??
        new Date();
      const refMs = refDate.getTime();

      let rows = Array.from(db.posts.values())
        .filter((p) => matchesFilter(p as unknown as Record<string, unknown>, firstMatch))
        .map((p) => {
          const ageHours = Math.max(0, (refMs - p.createdAt.getTime()) / 3_600_000);
          const score =
            (p.likes.length * 2 + p.reposts.length * 3 + p.repliesCount * 4 + 1) /
            Math.pow(ageHours + 2, 1.5);
          return { _id: p._id, score };
        });

      const cursorMatch = pipeline.slice(1).find((stage) => '$match' in stage) as
        | { $match: Record<string, unknown> }
        | undefined;
      if (cursorMatch && addFields) {
        rows = rows.filter((r) => matchesFilter(r as unknown as Record<string, unknown>, cursorMatch.$match));
      }

      rows.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return String(b._id).localeCompare(String(a._id));
      });

      const limitStage = pipeline.find((stage) => '$limit' in stage) as { $limit: number } | undefined;
      if (limitStage) {
        rows = rows.slice(0, limitStage.$limit);
      }

      return rows;
    },
  },
}));

import {
  computeGravityScore,
  deletePostWithTombstone,
  getFollowingFeed,
  getForYouFeed,
  type ForYouFeedCacheAdapter,
  type ForYouSnapshot,
} from '../../backend/src/services/feed.service';
import { aiStreamBus } from '../../backend/src/services/llm/aiStreamBus';

function makeId(hexSuffix: number): mongoose.Types.ObjectId {
  return new mongoose.Types.ObjectId(hexSuffix.toString(16).padStart(24, '0'));
}

function seedUser(id: mongoose.Types.ObjectId, handle: string, isAI = false): InMemoryUser {
  const user: InMemoryUser = { _id: id, handle, name: handle, isAI };
  db.users.set(String(id), user);
  return user;
}

function seedPost(overrides: Partial<InMemoryPost> & { _id: mongoose.Types.ObjectId; author: mongoose.Types.ObjectId }): InMemoryPost {
  const post: InMemoryPost = {
    content: 'sample post',
    parentPostId: null,
    rootPostId: null,
    repostOf: null,
    likes: [],
    reposts: [],
    bookmarks: [],
    repliesCount: 0,
    views: 0,
    hashtags: [],
    mentions: [],
    aiMeta: null,
    deletedAt: null,
    createdAt: new Date(Date.now() - 3_600_000),
    ...overrides,
  };
  db.posts.set(String(post._id), post);
  return post;
}

describe('gravity ranking, snapshot/offline pagination & tombstone rules', () => {
  beforeEach(() => {
    db.users.clear();
    db.posts.clear();
    db.metas.clear();
    db.notifications.clear();
    aiStreamBus.clearAllForTests();
  });

  it('ranks high-engagement recent posts above stale low-engagement posts', () => {
    const freshPopular = computeGravityScore(10, 4, 3, 1);
    const oldQuiet = computeGravityScore(1, 0, 0, 24);
    expect(freshPopular).toBeGreaterThan(oldQuiet);
    expect(computeGravityScore(0, 0, 1, 0)).toBeGreaterThan(computeGravityScore(0, 1, 0, 0));
    expect(computeGravityScore(0, 1, 0, 0)).toBeGreaterThan(computeGravityScore(1, 0, 0, 0));
  });

  it('keeps feed:foryou:snapshot:<id> stable across feed:foryou:latest clears and filters deleted posts on hydration', async () => {
    const u1 = makeId(1);
    seedUser(u1, 'alice');

    const now = Date.now();
    const p1 = seedPost({ _id: makeId(101), author: u1, likes: [u1, makeId(2), makeId(3)], createdAt: new Date(now - 60_000) });
    const p2 = seedPost({ _id: makeId(102), author: u1, likes: [u1, makeId(2)], createdAt: new Date(now - 120_000) });
    const p3 = seedPost({ _id: makeId(103), author: u1, likes: [u1], createdAt: new Date(now - 180_000) });
    const p4 = seedPost({ _id: makeId(104), author: u1, likes: [], createdAt: new Date(now - 240_000) });

    let latestId: string | null = null;
    const snapshots = new Map<string, ForYouSnapshot>();

    const cache: ForYouFeedCacheAdapter = {
      getLatestSnapshotId: async () => latestId,
      getSnapshot: async (id) => snapshots.get(id) ?? null,
      saveSnapshot: async (snap) => {
        snapshots.set(snap.snapshotId, snap);
        latestId = snap.snapshotId;
      },
    };

    const page1 = await getForYouFeed(String(u1), undefined, 2, cache);
    expect(page1.posts.map((p) => p.id)).toEqual([String(p1._id), String(p2._id)]);
    expect(page1.nextCursor).toMatch(/^snap:[^:]+:2$/);

    // Simulate a new root post arriving and invalidating feed:foryou:latest, plus p3 being deleted
    latestId = null;
    seedPost({ _id: makeId(105), author: u1, likes: [u1, makeId(2), makeId(3), makeId(4)], createdAt: new Date(now) });
    p3.deletedAt = new Date();

    const page2 = await getForYouFeed(String(u1), page1.nextCursor!, 2, cache);
    expect(page2.posts.map((p) => p.id)).toEqual([String(p4._id)]);
    expect(page2.nextCursor).toBeNull();
  });

  it('prevents offline refTimeMs cursor drift when new posts are inserted mid-pagination', async () => {
    const u1 = makeId(1);
    seedUser(u1, 'alice');

    const base = Date.now() - 10 * 60_000;
    const p1 = seedPost({ _id: makeId(201), author: u1, likes: [u1, makeId(2), makeId(3)], createdAt: new Date(base) });
    const p2 = seedPost({ _id: makeId(202), author: u1, likes: [u1, makeId(2)], createdAt: new Date(base) });
    const p3 = seedPost({ _id: makeId(203), author: u1, likes: [u1], createdAt: new Date(base) });
    const p4 = seedPost({ _id: makeId(204), author: u1, likes: [], createdAt: new Date(base) });

    const page1 = await getForYouFeed(String(u1), undefined, 2);
    expect(page1.posts.map((p) => p.id)).toEqual([String(p1._id), String(p2._id)]);
    expect(page1.nextCursor).toBeTruthy();

    // Insert a high-engagement post AFTER page1 refTimeMs
    seedPost({
      _id: makeId(205),
      author: u1,
      likes: [u1, makeId(2), makeId(3), makeId(4), makeId(5)],
      createdAt: new Date(Date.now() + 5_000),
    });

    const page2 = await getForYouFeed(String(u1), page1.nextCursor!, 2);
    expect(page2.posts.map((p) => p.id)).toEqual([String(p3._id), String(p4._id)]);
    expect(page2.nextCursor).toBeNull();
  });

  it('rejects non-owner delete with 403 and hard-deletes leaf + failed AI children + meta/notifications', async () => {
    const owner = makeId(1);
    const other = makeId(2);
    const aiUser = makeId(3);
    seedUser(owner, 'owner');
    seedUser(other, 'other');
    seedUser(aiUser, 'grok', true);

    const parent = seedPost({ _id: makeId(300), author: owner, repliesCount: 1 });
    const leaf = seedPost({
      _id: makeId(301),
      author: owner,
      parentPostId: parent._id,
      rootPostId: parent._id,
      aiMeta: makeId(401),
    });
    const failedChild = seedPost({
      _id: makeId(302),
      author: aiUser,
      parentPostId: leaf._id,
      rootPostId: parent._id,
      aiStatus: 'failed',
      aiFailure: {
        triggerTag: 'grok',
        triggerAuthorId: owner,
        errorMessage: 'timeout',
        retryable: true,
        attemptedProviders: ['gemini'],
      },
    });

    db.metas.set('m1', { _id: makeId(401), post: leaf._id });
    db.notifications.set('n1', { _id: makeId(501), post: leaf._id });

    await expect(deletePostWithTombstone(String(leaf._id), String(other))).rejects.toMatchObject({
      statusCode: 403,
    });

    const result = await deletePostWithTombstone(String(leaf._id), String(owner));
    expect(result).toEqual({ deletedId: String(leaf._id), mode: 'hard' });
    expect(db.posts.has(String(leaf._id))).toBe(false);
    expect(db.posts.has(String(failedChild._id))).toBe(false);
    expect(db.metas.size).toBe(0);
    expect(db.notifications.size).toBe(0);
    expect(db.posts.get(String(parent._id))?.repliesCount).toBe(0);
  });

  it('tombstones a post with active repostOf quote (preserving checkpoint) and cleans up failed AI children', async () => {
    const owner = makeId(1);
    const quoter = makeId(2);
    const aiUser = makeId(3);
    seedUser(owner, 'owner');
    seedUser(quoter, 'quoter');
    seedUser(aiUser, 'grok', true);

    const checkpoint = {
      summary: 'Prior branch summary',
      throughPostId: makeId(600),
      throughDepth: 4,
      mode: 'heuristic' as const,
      updatedAt: new Date(),
    };

    const target = seedPost({
      _id: makeId(600),
      author: owner,
      content: 'Original quoted post #ai',
      hashtags: ['ai'],
      mentions: ['grok'],
      likes: [quoter],
      contextCheckpoint: checkpoint,
    });

    seedPost({
      _id: makeId(601),
      author: quoter,
      content: 'Quoting this',
      repostOf: target._id,
    });

    const failedChild = seedPost({
      _id: makeId(602),
      author: aiUser,
      parentPostId: target._id,
      rootPostId: target._id,
      aiStatus: 'failed',
    });

    const result = await deletePostWithTombstone(String(target._id), String(owner));
    expect(result).toEqual({ deletedId: String(target._id), mode: 'tombstone' });
    expect(db.posts.has(String(failedChild._id))).toBe(false);

    const updated = db.posts.get(String(target._id))!;
    expect(updated.deletedAt).toBeInstanceOf(Date);
    expect(updated.content).toBe('');
    expect(updated.hashtags).toEqual([]);
    expect(updated.mentions).toEqual([]);
    expect(updated.likes).toEqual([]);
    expect(updated.contextCheckpoint).toEqual(checkpoint);
  });

  it('self-prunes ancestor tombstones upward when the last remaining child is deleted', async () => {
    const owner = makeId(1);
    const replier = makeId(2);
    seedUser(owner, 'owner');
    seedUser(replier, 'replier');

    const root = seedPost({
      _id: makeId(700),
      author: owner,
      repliesCount: 1,
    });
    const tombParent = seedPost({
      _id: makeId(701),
      author: owner,
      parentPostId: root._id,
      rootPostId: root._id,
      deletedAt: new Date(),
      content: '',
      repliesCount: 1,
    });
    const tombChild = seedPost({
      _id: makeId(702),
      author: replier,
      parentPostId: tombParent._id,
      rootPostId: root._id,
      deletedAt: new Date(),
      content: '',
      repliesCount: 1,
    });
    const leaf = seedPost({
      _id: makeId(703),
      author: owner,
      parentPostId: tombChild._id,
      rootPostId: root._id,
      content: 'last leaf',
    });

    const result = await deletePostWithTombstone(String(leaf._id), String(owner));
    expect(result).toEqual({ deletedId: String(leaf._id), mode: 'hard' });

    expect(db.posts.has(String(leaf._id))).toBe(false);
    expect(db.posts.has(String(tombChild._id))).toBe(false);
    expect(db.posts.has(String(tombParent._id))).toBe(false);
    expect(db.posts.has(String(root._id))).toBe(true);
    expect(db.posts.get(String(root._id))?.repliesCount).toBe(0);
  });

  it('tombstones a post when an active aiStreamBus stream targets it, and hard-deletes once done', async () => {
    const owner = makeId(1);
    seedUser(owner, 'owner');

    const activeTarget = seedPost({
      _id: makeId(801),
      author: owner,
      content: 'Waiting on @grok',
    });
    const completedTarget = seedPost({
      _id: makeId(802),
      author: owner,
      content: 'Done with @grok',
    });

    aiStreamBus.initStream('stream-active', String(owner), String(activeTarget._id));
    expect(aiStreamBus.hasActiveStreamForTarget(String(activeTarget._id))).toBe(true);

    const activeResult = await deletePostWithTombstone(String(activeTarget._id), String(owner));
    expect(activeResult).toEqual({ deletedId: String(activeTarget._id), mode: 'tombstone' });
    expect(db.posts.get(String(activeTarget._id))?.deletedAt).toBeInstanceOf(Date);

    aiStreamBus.initStream('stream-done', String(owner), String(completedTarget._id));
    aiStreamBus.emitError('stream-done', 'temporary error');
    expect(aiStreamBus.hasActiveStreamForTarget(String(completedTarget._id))).toBe(false);

    const doneResult = await deletePostWithTombstone(String(completedTarget._id), String(owner));
    expect(doneResult).toEqual({ deletedId: String(completedTarget._id), mode: 'hard' });
    expect(db.posts.has(String(completedTarget._id))).toBe(false);
  });

  it('filters For You and Following feeds by channel and defaults missing channel to general', async () => {
    const owner = makeId(1);
    seedUser(owner, 'owner');

    const acadPost = {
      ...seedPost({ _id: makeId(901), author: owner, content: 'Midsem notes #academics' }),
      channel: 'academics',
    };
    const hostelPost = {
      ...seedPost({ _id: makeId(902), author: owner, content: 'Kapili chai #hostels' }),
      channel: 'hostels',
    };
    const legacyPost = seedPost({ _id: makeId(903), author: owner, content: 'Old post' });
    db.posts.set(String(acadPost._id), acadPost);
    db.posts.set(String(hostelPost._id), hostelPost);
    db.posts.set(String(legacyPost._id), legacyPost);

    const acadPage = await getForYouFeed(String(owner), undefined, 10, undefined, 'academics');
    expect(acadPage.posts.map((p) => p.id)).toEqual([String(acadPost._id)]);
    expect(acadPage.posts[0].channel).toBe('academics');

    const hostelFollowing = await getFollowingFeed(String(owner), undefined, 10, 'hostels');
    expect(hostelFollowing.posts.map((p) => p.id)).toEqual([String(hostelPost._id)]);
    expect(hostelFollowing.posts[0].channel).toBe('hostels');

    const allPage = await getForYouFeed(String(owner), undefined, 10, undefined, 'all');
    const legacyDto = allPage.posts.find((p) => p.id === String(legacyPost._id));
    expect(legacyDto?.channel).toBe('general');
  });
});
