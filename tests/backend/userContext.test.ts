import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAICacheKey,
  createCacheService,
  type RedisLikeClient,
} from '../../backend/src/services/cache.service';

// Mock mongoose models and env/cache dependencies for isolated unit testing of userContext.service
const mockState = vi.hoisted(() => ({
  userDoc: null as Record<string, unknown> | null,
  profileDoc: null as Record<string, unknown> | null,
  signalDocs: [] as Array<Record<string, unknown>>,
  graphEdges: [] as Array<Record<string, unknown>>,
  redisSignals: null as string[] | null,
  circuitState: { state: 'CLOSED' as const, cooldownRemainingSec: 0 },
  rateLimitAllowed: true,
  lastProfileUpdate: null as Record<string, unknown> | null,
  lastUserSelect: '',
}));

vi.mock('../../backend/src/config/env', () => ({
  env: {
    AI_TIMEOUT_MS: 12000,
    GROQ_API_KEY: 'test-groq-key',
    GROQ_MODEL_FAST: 'llama-3.1-8b-instant',
    USER_DOSSIER_MAX_PER_MIN: 6,
  },
}));

vi.mock('../../backend/src/models/User', () => ({
  UserModel: {
    findById: vi.fn(() => ({
      select: vi.fn((fields: string) => {
        mockState.lastUserSelect = fields;
        return {
          lean: vi.fn(async () => mockState.userDoc),
        };
      }),
    })),
    find: vi.fn(() => ({
      select: vi.fn(() => ({
        limit: vi.fn(() => ({
          lean: vi.fn(async () => []),
        })),
      })),
    })),
  },
}));

vi.mock('../../backend/src/models/Post', () => ({
  PostModel: {
    find: vi.fn(() => ({
      sort: vi.fn(() => ({
        limit: vi.fn(() => ({
          select: vi.fn(() => ({
            lean: vi.fn(async () => []),
          })),
        })),
      })),
    })),
  },
}));

vi.mock('../../backend/src/models/UserContextProfile', () => ({
  UserContextProfileModel: {
    findOne: vi.fn(() => ({
      lean: vi.fn(async () => mockState.profileDoc),
    })),
    findOneAndUpdate: vi.fn((_filter: unknown, update: { $set?: Record<string, unknown> }) => {
      mockState.lastProfileUpdate = update.$set ?? null;
      mockState.profileDoc = { ...(mockState.profileDoc ?? {}), ...(update.$set ?? {}) };
      return {
        lean: vi.fn(async () => mockState.profileDoc),
      };
    }),
    deleteOne: vi.fn(async () => ({ deletedCount: 1 })),
  },
}));

vi.mock('../../backend/src/models/UserSignalEvent', () => ({
  UserSignalEventModel: {
    find: vi.fn(() => ({
      sort: vi.fn(() => ({
        limit: vi.fn(() => ({
          lean: vi.fn(async () => mockState.signalDocs),
        })),
      })),
    })),
    deleteMany: vi.fn(async () => ({ deletedCount: 0 })),
  },
}));

vi.mock('../../backend/src/models/UserGraphEdge', () => ({
  UserGraphEdgeModel: {
    bulkWrite: vi.fn(async () => ({})),
    deleteMany: vi.fn(async () => ({ deletedCount: 0 })),
    find: vi.fn(() => ({
      sort: vi.fn(() => ({
        limit: vi.fn(() => ({
          lean: vi.fn(async () => mockState.graphEdges),
        })),
      })),
    })),
  },
}));

vi.mock('../../backend/src/services/cache.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../backend/src/services/cache.service')>();
  return {
    ...actual,
    acquireUserContextLock: vi.fn(async () => true),
    releaseUserContextLock: vi.fn(async () => {}),
    getCircuitState: vi.fn(async () => mockState.circuitState),
    checkAndRecordRateLimit: vi.fn(async () => ({ allowed: mockState.rateLimitAllowed, remaining: 5 })),
    getUserSignals: vi.fn(async () => mockState.redisSignals),
    invalidateUserForYouLatest: vi.fn(async () => {}),
    recordProviderFailure: vi.fn(async () => {}),
    recordProviderSuccess: vi.fn(async () => {}),
    clearUserSignals: vi.fn(async () => {}),
  };
});

import { UserGraphEdgeModel } from '../../backend/src/models/UserGraphEdge';
import {
  acquireUserContextLock,
  recordProviderFailure,
} from '../../backend/src/services/cache.service';
import {
  buildOwnerScopedEdgeKey,
  computeDecayedWeight,
  getUserContextMRI,
  getUserContextSnippet,
  processUserContext,
  recordUserSignal,
  updateUserContextSettings,
} from '../../backend/src/services/userContext.service';

function createFakeRedisWithLists(initialReady = true) {
  let ready = initialReady;
  const strings = new Map<string, string>();
  const lists = new Map<string, string[]>();

  const client: RedisLikeClient = {
    async get(key) {
      if (!ready) throw new Error('offline');
      return strings.get(key) ?? null;
    },
    async set(key, value, options) {
      if (!ready) throw new Error('offline');
      if (options?.NX && strings.has(key)) return null;
      strings.set(key, value);
      return 'OK';
    },
    async del(keys) {
      if (!ready) throw new Error('offline');
      const list = Array.isArray(keys) ? keys : [keys];
      let n = 0;
      for (const k of list) {
        if (strings.delete(k) || lists.delete(k)) n += 1;
      }
      return n;
    },
    async ttl() {
      return 60;
    },
    async incr(key) {
      if (!ready) throw new Error('offline');
      const next = (Number.parseInt(strings.get(key) ?? '0', 10) || 0) + 1;
      strings.set(key, String(next));
      return next;
    },
    async expire() {
      return true;
    },
    async lPush(key, element) {
      if (!ready) throw new Error('offline');
      const arr = lists.get(key) ?? [];
      const items = Array.isArray(element) ? element : [element];
      for (const item of items) arr.unshift(item);
      lists.set(key, arr);
      return arr.length;
    },
    async lTrim(key, start, stop) {
      if (!ready) throw new Error('offline');
      const arr = lists.get(key) ?? [];
      lists.set(key, arr.slice(start, stop + 1));
      return 'OK';
    },
    async lRange(key, start, stop) {
      if (!ready) throw new Error('offline');
      const arr = lists.get(key) ?? [];
      return arr.slice(start, stop + 1);
    },
    async eval() {
      return [1, 1];
    },
  };

  return {
    client,
    setReady: (r: boolean) => {
      ready = r;
    },
  };
}

describe('User Context Engine', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockState.userDoc = {
      _id: '507f1f77bcf86cd799439011',
      handle: 'iitg_dev',
      name: 'IITG Dev',
      bio: 'Building campus tools in CSE',
      hostel: 'Kapili',
      branch: 'CSE',
      yearLabel: '3rd Year',
      rollNumber: '220101099', // even if present on mock object, must NEVER appear in output
      following: [],
      isAI: false,
    };
    mockState.profileDoc = {
      personalizeFeed: true,
      personalizeAI: true,
      mutedKeys: [],
      topChannels: [{ key: 'academics', label: 'academics', score: 6, rawWeight: 6, prior: false }],
      topHashtags: [{ key: 'dsa', label: 'dsa', score: 5, rawWeight: 5, prior: false }],
      topAuthors: [],
      aiCategories: [{ key: 'coding', label: 'coding', score: 4, rawWeight: 4, prior: false }],
      profileMarkdown: '# Existing LLM Dossier\n- Loves algorithms',
      dossierMode: 'llm',
      dossierUpdatedAt: new Date(),
      pendingEventsSinceDossier: 0,
    };
    mockState.signalDocs = [
      {
        _id: 'sig1',
        type: 'like',
        weight: 3,
        channel: 'academics',
        hashtags: ['dsa'],
        createdAt: new Date(),
      },
      {
        _id: 'sig2',
        type: 'bookmark',
        weight: 5,
        channel: 'placements',
        hashtags: ['interviews'],
        createdAt: new Date(),
      },
      {
        _id: 'sig3',
        type: 'reply',
        weight: 6,
        channel: 'academics',
        hashtags: ['dsa', 'midsems'],
        createdAt: new Date(),
      },
    ];
    mockState.graphEdges = [];
    mockState.redisSignals = null;
    mockState.circuitState = { state: 'CLOSED', cooldownRemainingSec: 0 };
    mockState.rateLimitAllowed = true;
    mockState.lastProfileUpdate = null;
    mockState.lastUserSelect = '';
  });

  it('computes 7-day exponential decay accurately', () => {
    expect(computeDecayedWeight(10, 0)).toBeCloseTo(10, 5);
    expect(computeDecayedWeight(10, -2)).toBeCloseTo(10, 5);
    expect(computeDecayedWeight(10, 7)).toBeCloseTo(5, 5);
    expect(computeDecayedWeight(10, 14)).toBeCloseTo(2.5, 5);
  });

  it('builds owner-scoped edgeKey so two users never collide on the same channel or tag', () => {
    const k1 = buildOwnerScopedEdgeKey('userA', 'user', 'userA', 'engages_channel', 'channel', 'academics');
    const k2 = buildOwnerScopedEdgeKey('userB', 'user', 'userB', 'engages_channel', 'channel', 'academics');
    const co1 = buildOwnerScopedEdgeKey('userA', 'tag', 'dsa', 'co_occurs_tag', 'tag', 'midsems');
    const co2 = buildOwnerScopedEdgeKey('userB', 'tag', 'dsa', 'co_occurs_tag', 'tag', 'midsems');

    expect(k1).not.toBe(k2);
    expect(co1).not.toBe(co2);
    expect(k1.startsWith('userA|')).toBe(true);
    expect(k2.startsWith('userB|')).toBe(true);
  });

  it('never selects or includes rollNumber in getUserContextSnippet or getUserContextMRI', async () => {
    const snippet = await getUserContextSnippet('507f1f77bcf86cd799439011');
    expect(mockState.lastUserSelect).not.toContain('rollNumber');
    expect(snippet).not.toBeNull();
    expect(snippet!.text).not.toContain('220101099');

    const mri = await getUserContextMRI('507f1f77bcf86cd799439011', []);
    expect(mockState.lastUserSelect).not.toContain('rollNumber');
    expect(JSON.stringify(mri)).not.toContain('220101099');
  });

  it('suppresses mutedKeys during processing and restores scores cleanly on unmute', async () => {
    // Mute #academics and #dsa
    mockState.profileDoc!.mutedKeys = ['channel:academics', 'tag:dsa'];
    await processUserContext('507f1f77bcf86cd799439011');

    const mutedChannels = (mockState.lastProfileUpdate?.topChannels as Array<{ key: string }>) ?? [];
    const mutedTags = (mockState.lastProfileUpdate?.topHashtags as Array<{ key: string }>) ?? [];
    expect(mutedChannels.some((c) => c.key === 'academics')).toBe(false);
    expect(mutedTags.some((t) => t.key === 'dsa')).toBe(false);

    // Unmute cleanly restores scores from historical UserSignalEvents
    await updateUserContextSettings('507f1f77bcf86cd799439011', { mutedKeys: [] });
    const restoredChannels = (mockState.lastProfileUpdate?.topChannels as Array<{ key: string }>) ?? [];
    const restoredTags = (mockState.lastProfileUpdate?.topHashtags as Array<{ key: string }>) ?? [];
    expect(restoredChannels.some((c) => c.key === 'academics')).toBe(true);
    expect(restoredTags.some((t) => t.key === 'dsa')).toBe(true);
  });

  it('preserves existing llm dossier when Groq fails on transient error', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
    } as Response);

    const res = await processUserContext('507f1f77bcf86cd799439011', { forceDossier: true });
    expect(res.dossierMode).toBe('llm');
    expect(mockState.lastProfileUpdate?.dossierMode).toBe('llm');
    expect(mockState.lastProfileUpdate?.profileMarkdown).toBe('# Existing LLM Dossier\n- Loves algorithms');
    fetchSpy.mockRestore();
  });

  it('handles Redis sliding window, epochs, and locks fail-open when Redis goes offline', async () => {
    const fake = createFakeRedisWithLists(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: () => true,
      onBypass: () => {},
    });

    await cache.pushUserSignal('u1', JSON.stringify({ id: '1', type: 'like' }));
    await cache.pushUserSignal('u1', JSON.stringify({ id: '2', type: 'view' }));
    const onlineSignals = await cache.getUserSignals('u1');
    expect(onlineSignals).toHaveLength(2);

    const ep1 = await cache.bumpForYouEpoch('academics');
    expect(ep1).toBe(1);
    expect(await cache.getForYouEpoch('academics')).toBe(1);

    expect(await cache.acquireUserContextLock('u1', 20)).toBe(true);
    expect(await cache.acquireUserContextLock('u1', 20)).toBe(false);
    await cache.releaseUserContextLock('u1');

    // Simulate Redis going offline
    fake.setReady(false);
    expect(await cache.getUserSignals('u1')).toBeNull();
    expect(await cache.pushUserSignal('u1', '{"id":"3"}')).toBe(false);
    await expect(cache.clearUserSignals('u1')).resolves.toBeUndefined();
    await expect(cache.invalidateUserForYouLatest('u1')).resolves.toBeUndefined();
  });

  it('isolates AI prompt cache keys by scopeHash while keeping unscoped keys intact', () => {
    const unscoped = buildAICacheKey('grok', 'llama-3.1', '@grok explain dijkstra algorithm');
    const userA = buildAICacheKey('grok', 'llama-3.1', '@grok explain dijkstra algorithm', null, 'scopeA123');
    const userB = buildAICacheKey('grok', 'llama-3.1', '@grok explain dijkstra algorithm', null, 'scopeB456');

    expect(unscoped).toMatch(/^ai:cache:grok:llama-3\.1:[a-f0-9]{64}$/);
    expect(userA).toMatch(/^ai:cache:grok:llama-3\.1:scopeA123:[a-f0-9]{64}$/);
    expect(userB).toMatch(/^ai:cache:grok:llama-3\.1:scopeB456:[a-f0-9]{64}$/);
    expect(userA).not.toBe(userB);
    expect(userA).not.toBe(unscoped);
  });

  it('reads per-user feed epoch only once in getUserForYouLatestSnapshotId', async () => {
    const fake = createFakeRedisWithLists(true);
    const getSpy = vi.spyOn(fake.client, 'get');
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: () => true,
      onBypass: () => {},
    });

    await cache.getUserForYouLatestSnapshotId('u1', 'all');
    const uepochReads = getSpy.mock.calls.filter(([k]) => k === 'feed:foryou:u:u1:uepoch');
    expect(uepochReads).toHaveLength(1);
  });

  it('recomputes mutedKeys immediately even when background context lock is held', async () => {
    vi.mocked(acquireUserContextLock).mockResolvedValueOnce(false);
    await updateUserContextSettings('507f1f77bcf86cd799439011', {
      mutedKeys: ['channel:academics'],
    });

    expect(Array.isArray(mockState.lastProfileUpdate?.topChannels)).toBe(true);
    const updatedChannels = mockState.lastProfileUpdate?.topChannels as Array<{ key: string }>;
    expect(updatedChannels.some((c) => c.key === 'academics')).toBe(false);
  });

  it('rejects rate-limited manual refresh before mutating graph edges', async () => {
    mockState.rateLimitAllowed = false;
    const bulkSpy = vi.mocked(UserGraphEdgeModel.bulkWrite);
    const delSpy = vi.mocked(UserGraphEdgeModel.deleteMany);
    bulkSpy.mockClear();
    delSpy.mockClear();

    await expect(
      processUserContext('507f1f77bcf86cd799439011', { forceDossier: true, manual: true }),
    ).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });

    expect(bulkSpy).not.toHaveBeenCalled();
    expect(delSpy).not.toHaveBeenCalled();
  });

  it('excludes self and AI accounts from topAuthors during processing', async () => {
    mockState.signalDocs = [
      {
        _id: 's-self',
        type: 'view',
        weight: 5,
        targetUserId: '507f1f77bcf86cd799439011',
        targetHandle: 'iitg_dev',
        channel: 'academics',
        hashtags: [],
        createdAt: new Date(),
      },
      {
        _id: 's-ai',
        type: 'like',
        weight: 4,
        targetUserId: 'ai-grok-id',
        targetHandle: 'grok',
        channel: 'academics',
        hashtags: [],
        createdAt: new Date(),
      },
      {
        _id: 's-human',
        type: 'like',
        weight: 3,
        targetUserId: 'human-priya',
        targetHandle: 'priya_ece',
        channel: 'lostfound',
        hashtags: [],
        createdAt: new Date(),
      },
    ];

    await processUserContext('507f1f77bcf86cd799439011');
    const authors = (mockState.lastProfileUpdate?.topAuthors as Array<{ handle: string }>) ?? [];
    expect(authors.map((a) => a.handle)).toEqual(['priya_ece']);
  });

  it('refreshes stale fallback dossiers without tripping the live groq circuit breaker', async () => {
    mockState.profileDoc!.dossierMode = 'fallback';
    mockState.profileDoc!.profileMarkdown = '# Old Stale Dossier\n- Top Channels: #placements';
    mockState.signalDocs = [
      {
        _id: 's1',
        type: 'reply',
        weight: 6,
        channel: 'lostfound',
        hashtags: ['bottle'],
        createdAt: new Date(),
      },
    ];

    const failSpy = vi.mocked(recordProviderFailure);
    failSpy.mockClear();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '' } }] }),
    } as Response);

    const res = await processUserContext('507f1f77bcf86cd799439011', { forceDossier: true });
    expect(res.dossierMode).toBe('fallback');
    expect(String(mockState.lastProfileUpdate?.profileMarkdown)).toContain('#lostfound');
    expect(failSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('prioritizes Campus, Channels, and Topics before Bio and Notes in getUserContextSnippet', async () => {
    const snippet = await getUserContextSnippet('507f1f77bcf86cd799439011');
    expect(snippet).not.toBeNull();
    const text = snippet!.text;
    expect(text.indexOf('Campus:')).toBeLessThan(text.indexOf('Channels:'));
    expect(text.indexOf('Channels:')).toBeLessThan(text.indexOf('Topics:'));
    expect(text.indexOf('Topics:')).toBeLessThan(text.indexOf('Bio:'));
    expect(text.indexOf('Bio:')).toBeLessThan(text.indexOf('Notes:'));
  });

  it('returns null from getUserContextSnippet when personalizeAI is false or user is AI', async () => {
    mockState.profileDoc!.personalizeAI = false;
    expect(await getUserContextSnippet('507f1f77bcf86cd799439011')).toBeNull();

    mockState.profileDoc!.personalizeAI = true;
    mockState.userDoc!.isAI = true;
    expect(await getUserContextSnippet('507f1f77bcf86cd799439011')).toBeNull();
  });

  it('falls back to Mongo and skips malformed Redis entries in getUserContextMRI', async () => {
    mockState.redisSignals = ['{bad-json', JSON.stringify({ id: 'ev1', type: 'like', weight: 3, hashtags: [], createdAt: new Date().toISOString() })];
    const fromRedis = await getUserContextMRI('507f1f77bcf86cd799439011', []);
    expect(fromRedis.tier1.source).toBe('redis');
    expect(fromRedis.tier1.events).toHaveLength(1);

    mockState.redisSignals = [];
    const fromMongo = await getUserContextMRI('507f1f77bcf86cd799439011', []);
    expect(fromMongo.tier1.source).toBe('mongo_fallback');
    expect(fromMongo.tier1.events.length).toBeGreaterThan(0);
  });

  it('builds co_occurs_tag edges for multi-tag events and omits muted tags from pairs', async () => {
    mockState.signalDocs = [
      {
        _id: 'co1',
        type: 'create_post',
        weight: 5,
        channel: 'academics',
        hashtags: ['dsa', 'midsems', 'mutedtag'],
        createdAt: new Date(),
      },
    ];
    mockState.profileDoc!.mutedKeys = ['tag:mutedtag'];
    const bulkSpy = vi.mocked(UserGraphEdgeModel.bulkWrite);
    bulkSpy.mockClear();

    await processUserContext('507f1f77bcf86cd799439011');
    const ops = bulkSpy.mock.calls[0]?.[0] as Array<{ updateOne: { update: { $set: { edgeType: string; srcKey: string; dstKey: string } } } }>;
    const coOps = ops.filter((op) => op.updateOne.update.$set.edgeType === 'co_occurs_tag');
    expect(coOps).toHaveLength(1);
    expect(coOps[0].updateOne.update.$set.srcKey).toBe('dsa');
    expect(coOps[0].updateOne.update.$set.dstKey).toBe('midsems');
  });

  it('never throws from recordUserSignal on invalid userId or missing view postId', async () => {
    await expect(recordUserSignal({ userId: 'not-an-id', type: 'like' })).resolves.toBeUndefined();
    await expect(
      recordUserSignal({ userId: '507f1f77bcf86cd799439011', type: 'view' }),
    ).resolves.toBeUndefined();
  });
});
