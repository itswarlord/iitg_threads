import { describe, expect, it, vi } from 'vitest';
import type { AITag, ProviderId } from '@shared';
import {
  buildAICacheKey,
  CACHE_TTLS,
  createCacheService,
  type RedisLikeClient,
} from '../../backend/src/services/cache.service';

interface StoredEntry {
  value: string;
  expiresAt: number | null;
}

function createFakeRedis(initialReady = true) {
  let ready = initialReady;
  let nowMs = 1_700_000_000_000;
  let failNext = false;
  const strings = new Map<string, StoredEntry>();
  const lists = new Map<string, { items: string[]; expiresAt: number | null }>();
  const zsets = new Map<string, { entries: Array<{ score: number; value: string }>; expiresAt: number | null }>();

  const pruneString = (key: string) => {
    const entry = strings.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= nowMs) {
      strings.delete(key);
    }
  };

  const pruneZset = (key: string) => {
    const entry = zsets.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= nowMs) {
      zsets.delete(key);
    }
  };

  const maybeThrow = () => {
    if (failNext) {
      failNext = false;
      throw new Error('Redis connection lost');
    }
  };

  const client: RedisLikeClient = {
    async get(key) {
      maybeThrow();
      pruneString(key);
      return strings.get(key)?.value ?? null;
    },
    async set(key, value, options) {
      maybeThrow();
      pruneString(key);
      if (options?.NX && strings.has(key)) {
        return null;
      }
      const expiresAt = options?.EX ? nowMs + options.EX * 1000 : null;
      strings.set(key, { value, expiresAt });
      return 'OK';
    },
    async del(keys) {
      maybeThrow();
      const list = Array.isArray(keys) ? keys : [keys];
      let removed = 0;
      for (const k of list) {
        if (strings.delete(k)) removed += 1;
        if (lists.delete(k)) removed += 1;
        if (zsets.delete(k)) removed += 1;
      }
      return removed;
    },
    async ttl(key) {
      maybeThrow();
      pruneString(key);
      const entry = strings.get(key);
      if (!entry) return -2;
      if (entry.expiresAt === null) return -1;
      return Math.max(0, Math.ceil((entry.expiresAt - nowMs) / 1000));
    },
    async incr(key) {
      maybeThrow();
      pruneString(key);
      const existing = strings.get(key);
      const next = (existing ? Number(existing.value) : 0) + 1;
      strings.set(key, { value: String(next), expiresAt: existing?.expiresAt ?? null });
      return next;
    },
    async expire(key, seconds) {
      maybeThrow();
      const expiresAt = nowMs + seconds * 1000;
      const s = strings.get(key);
      if (s) {
        s.expiresAt = expiresAt;
        return true;
      }
      const l = lists.get(key);
      if (l) {
        l.expiresAt = expiresAt;
        return true;
      }
      const z = zsets.get(key);
      if (z) {
        z.expiresAt = expiresAt;
        return true;
      }
      return false;
    },
    async lPush(key, element) {
      maybeThrow();
      const entry = lists.get(key);
      if (entry && entry.expiresAt !== null && entry.expiresAt <= nowMs) {
        lists.delete(key);
      }
      const target = lists.get(key) ?? { items: [], expiresAt: null };
      const items = Array.isArray(element) ? element : [element];
      for (const item of items) target.items.unshift(item);
      lists.set(key, target);
      return target.items.length;
    },
    async lTrim(key, start, stop) {
      maybeThrow();
      const entry = lists.get(key);
      if (entry) {
        entry.items = entry.items.slice(start, stop + 1);
      }
      return 'OK';
    },
    async lRange(key, start, stop) {
      maybeThrow();
      const entry = lists.get(key);
      if (!entry) return [];
      if (entry.expiresAt !== null && entry.expiresAt <= nowMs) {
        lists.delete(key);
        return [];
      }
      return entry.items.slice(start, stop + 1);
    },
    async eval(_script, options) {
      maybeThrow();
      const key = options.keys[0];
      const now = Number(options.arguments[0]);
      const windowStart = Number(options.arguments[1]);
      const maxPerMin = Number(options.arguments[2]);
      const member = options.arguments[3];
      const ttlMs = Number(options.arguments[4]);

      pruneZset(key);
      let z = zsets.get(key);
      if (z) {
        z.entries = z.entries.filter((e) => e.score > windowStart);
      }
      const count = z?.entries.length ?? 0;
      if (count >= maxPerMin) {
        if (z) z.expiresAt = nowMs + ttlMs;
        return [0, count];
      }
      if (!z) {
        z = { entries: [], expiresAt: null };
        zsets.set(key, z);
      }
      const idx = z.entries.findIndex((e) => e.value === member);
      if (idx >= 0) {
        z.entries[idx] = { score: now, value: member };
      } else {
        z.entries.push({ score: now, value: member });
      }
      z.expiresAt = nowMs + ttlMs;
      return [1, z.entries.length];
    },
  };

  return {
    client,
    strings,
    zsets,
    setReady: (val: boolean) => {
      ready = val;
    },
    isReady: () => ready,
    advanceSec: (sec: number) => {
      nowMs += sec * 1000;
    },
    now: () => nowMs,
    failNextCommand: () => {
      failNext = true;
    },
  };
}

describe('Stage 5 Redis cache, limiters & circuit breaker', () => {
  it('strips trigger @tag, includes model version, guards short/deictic prompts, and splits by quoteId', () => {
    const k1 = buildAICacheKey('grok', 'v1-m1', '@grok explain Raft consensus cleanly');
    const k2 = buildAICacheKey('grok', 'v1-m1', 'explain   Raft consensus cleanly @grok');
    const k3 = buildAICacheKey('grok', 'v1-m2', 'explain Raft consensus cleanly @grok');
    const k4 = buildAICacheKey('grok', 'v1-m1', 'explain this please');
    const kShort = buildAICacheKey('groq', 'v1-m1', '@groq hi');
    const kShortThreeWords = buildAICacheKey('groq', 'v1-m1', '@groq define CAP theorem');
    const kQuote1 = buildAICacheKey('grok', 'v1-m1', '@grok explain this please', 'post_a');
    const kQuote2 = buildAICacheKey('grok', 'v1-m1', '@grok explain this please', 'post_b');
    const kDirect = buildAICacheKey('gemini' as AITag, 'v1-m1', '@gemini explain Raft consensus cleanly');

    expect(k1).not.toBeNull();
    expect(k1).toMatch(/^ai:cache:grok:v1-m1:[0-9a-f]{64}$/);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k4).toBeNull();
    expect(kShort).toBeNull();
    expect(kShortThreeWords).not.toBeNull();
    expect(kQuote1).not.toBeNull();
    expect(kQuote2).not.toBeNull();
    expect(kQuote1).not.toBe(kQuote2);
    expect(kDirect).toMatch(/^ai:cache:gemini:v1-m1:[0-9a-f]{64}$/);
  });

  it('transitions CLOSED -> OPEN (2 transient failures), OPEN -> HALF_OPEN with single NX probe, HALF_OPEN -> CLOSED on success', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });
    const provider: ProviderId = 'gemini';

    expect(await cache.getCircuitState(provider)).toEqual({
      state: 'CLOSED',
      cooldownRemainingSec: 0,
    });
    expect(await cache.acquireProbeLock(provider)).toBe(true);

    // 1 transient failure keeps circuit CLOSED
    await cache.recordProviderFailure(provider, false);
    expect((await cache.getCircuitState(provider)).state).toBe('CLOSED');

    // 2nd transient failure within 30s opens circuit for 60s (recover window 180s)
    await cache.recordProviderFailure(provider, false);
    const opened = await cache.getCircuitState(provider);
    expect(opened.state).toBe('OPEN');
    expect(opened.cooldownRemainingSec).toBe(60);
    expect(await cache.acquireProbeLock(provider)).toBe(false);
    expect((await cache.getOpenCircuits()).has('gemini')).toBe(true);

    // After 61s, open expires while recover remains -> HALF_OPEN
    fake.advanceSec(61);
    const halfOpen = await cache.getCircuitState(provider);
    expect(halfOpen.state).toBe('HALF_OPEN');
    expect(halfOpen.cooldownRemainingSec).toBe(0);
    expect((await cache.getOpenCircuits()).has('gemini')).toBe(false);

    // Only one caller claims the NX probe lock
    expect(await cache.acquireProbeLock(provider)).toBe(true);
    expect(await cache.acquireProbeLock(provider)).toBe(false);

    // Success clears all keys and resets to CLOSED
    await cache.recordProviderSuccess(provider);
    expect(await cache.getCircuitState(provider)).toEqual({
      state: 'CLOSED',
      cooldownRemainingSec: 0,
    });
    expect(await cache.acquireProbeLock(provider)).toBe(true);
  });

  it('opens immediately on 401/403 and re-opens on failed HALF_OPEN probe', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    await cache.recordProviderFailure('groq', true);
    expect((await cache.getCircuitState('groq')).state).toBe('OPEN');

    fake.advanceSec(61);
    expect((await cache.getCircuitState('groq')).state).toBe('HALF_OPEN');
    expect(await cache.acquireProbeLock('groq')).toBe(true);

    // Failed probe immediately re-opens even though immediateOpen=false
    await cache.recordProviderFailure('groq', false);
    expect((await cache.getCircuitState('groq')).state).toBe('OPEN');
    expect(await cache.acquireProbeLock('groq')).toBe(false);
  });

  it('keeps CIRCUIT_PROBE_SEC >= 30 and holds the HALF_OPEN probe lock past 15s', async () => {
    expect(CACHE_TTLS.CIRCUIT_PROBE_SEC).toBeGreaterThanOrEqual(30);

    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    await cache.recordProviderFailure('gemini', true);
    fake.advanceSec(CACHE_TTLS.CIRCUIT_OPEN_SEC + 1);
    expect(await cache.acquireProbeLock('gemini')).toBe(true);

    fake.advanceSec(20);
    expect(await cache.acquireProbeLock('gemini')).toBe(false);

    fake.advanceSec(CACHE_TTLS.CIRCUIT_PROBE_SEC);
    expect(await cache.acquireProbeLock('gemini')).toBe(true);
  });

  it('enforces ZSET sliding-window rate limits and expires old entries after 60s', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    const r1 = await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2);
    const r2 = await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2);
    const r3 = await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2);

    expect(r1).toEqual({ allowed: true, remaining: 1 });
    expect(r2).toEqual({ allowed: true, remaining: 0 });
    expect(r3).toEqual({ allowed: false, remaining: 0 });

    fake.advanceSec(61);
    const r4 = await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2);
    expect(r4).toEqual({ allowed: true, remaining: 1 });
  });

  it('keeps active For You snapshots immutable when feed:foryou:latest is invalidated', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    const saved = await cache.saveForYouSnapshot({
      snapshotId: 'snap-1',
      ids: ['p1', 'p2', 'p3'],
    });
    expect(saved).toBe(true);
    expect(await cache.getForYouLatestSnapshotId()).toBe('snap-1');

    await cache.invalidateForYouLatest();
    expect(await cache.getForYouLatestSnapshotId()).toBeNull();
    expect(await cache.getForYouSnapshot('snap-1')).toEqual({
      snapshotId: 'snap-1',
      ids: ['p1', 'p2', 'p3'],
    });
  });

  it('fails open when Redis is offline or throws and uses in-memory checkpoint lock and rate-limit fallbacks', async () => {
    const onBypass = vi.fn();
    const fake = createFakeRedis(false);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      onBypass,
      now: fake.now,
    });

    expect(await cache.getForYouLatestSnapshotId()).toBeNull();
    expect(await cache.saveForYouSnapshot({ snapshotId: 's', ids: ['1'] })).toBe(false);
    expect(await cache.getCachedTrends()).toBeNull();
    expect(await cache.getCachedProfile('grok')).toBeNull();
    expect(await cache.getCachedGrokTelemetry()).toBeNull();
    expect(await cache.getCircuitState('gemini')).toEqual({
      state: 'CLOSED',
      cooldownRemainingSec: 0,
    });
    expect(await cache.acquireProbeLock('gemini')).toBe(true);

    // In-memory sliding-window rate-limit fallback still enforces quotas when Redis is offline
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2)).toEqual({
      allowed: true,
      remaining: 1,
    });
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2)).toEqual({
      allowed: true,
      remaining: 0,
    });
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2)).toEqual({
      allowed: false,
      remaining: 0,
    });
    fake.advanceSec(61);
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u1', 2)).toEqual({
      allowed: true,
      remaining: 1,
    });

    // In-memory checkpoint lock fallback still prevents concurrent runs when Redis is offline
    expect(await cache.acquireCheckpointLock('lock:checkpoint:p1', 30)).toBe(true);
    expect(await cache.acquireCheckpointLock('lock:checkpoint:p1', 30)).toBe(false);
    await cache.releaseCheckpointLock('lock:checkpoint:p1');
    expect(await cache.acquireCheckpointLock('lock:checkpoint:p1', 30)).toBe(true);

    // Command error on a ready client also fails open and calls onBypass
    fake.setReady(true);
    fake.failNextCommand();
    expect(await cache.getCachedTrends()).toBeNull();
    expect(onBypass).toHaveBeenCalledTimes(1);

    // Rate-limit eval error falls back to in-memory limiter and records bypass
    fake.failNextCommand();
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u2', 1)).toEqual({
      allowed: true,
      remaining: 0,
    });
    expect(onBypass).toHaveBeenCalledTimes(2);
    fake.failNextCommand();
    expect(await cache.checkAndRecordRateLimit('ratelimit:ai:u2', 1)).toEqual({
      allowed: false,
      remaining: 0,
    });
    expect(onBypass).toHaveBeenCalledTimes(3);
  });

  it('never caches poisoned (empty) AI replies and caches valid entries with exact key', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    const key = buildAICacheKey('grok', 'ver1', '@grok explain Raft consensus cleanly')!;
    await cache.setCachedAIReply(key, {
      content: '   ',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning cues',
      promptTokens: 10,
      completionTokens: 0,
    });
    expect(await cache.getCachedAIReply(key)).toBeNull();

    await cache.setCachedAIReply(key, {
      content: 'Raft elects a leader via randomized timeouts.',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning cues',
      promptTokens: 40,
      completionTokens: 12,
    });
    expect(await cache.getCachedAIReply(key)).toMatchObject({
      content: 'Raft elects a leader via randomized timeouts.',
      providerUsed: 'gemini',
    });

    fake.advanceSec(301);
    expect(await cache.getCachedAIReply(key)).toBeNull();
  });

  it('scopes For You snapshot pointers per channel and invalidates both all and target channel', async () => {
    const fake = createFakeRedis();
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    await cache.saveForYouSnapshot({ snapshotId: 'snap-all', ids: ['p1', 'p2'] }, 'all');
    await cache.saveForYouSnapshot({ snapshotId: 'snap-acad', ids: ['p1'] }, 'academics');
    await cache.saveForYouSnapshot({ snapshotId: 'snap-hostel', ids: ['p2'] }, 'hostels');

    expect(await cache.getForYouLatestSnapshotId('all')).toBe('snap-all');
    expect(await cache.getForYouLatestSnapshotId('academics')).toBe('snap-acad');
    expect(await cache.getForYouLatestSnapshotId('hostels')).toBe('snap-hostel');

    await cache.invalidateForYouLatest('academics');
    expect(await cache.getForYouLatestSnapshotId('all')).toBeNull();
    expect(await cache.getForYouLatestSnapshotId('academics')).toBeNull();
    // Unrelated channel pointer and immutable snapshot payloads stay intact
    expect(await cache.getForYouLatestSnapshotId('hostels')).toBe('snap-hostel');
    expect(await cache.getForYouSnapshot('snap-acad')).toEqual({
      snapshotId: 'snap-acad',
      ids: ['p1'],
    });
  });

  it('caps user signal Redis list at 30 newest-first events and returns null when empty', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    expect(await cache.getUserSignals('u1')).toBeNull();
    for (let i = 1; i <= 35; i += 1) {
      await cache.pushUserSignal('u1', JSON.stringify({ id: `ev-${i}` }));
    }

    const signals = await cache.getUserSignals('u1');
    expect(signals).toHaveLength(CACHE_TTLS.USER_SIGNAL_WINDOW_MAX);
    expect(JSON.parse(signals![0]).id).toBe('ev-35');
    expect(JSON.parse(signals![29]).id).toBe('ev-6');

    fake.advanceSec(CACHE_TTLS.USER_SIGNAL_WINDOW_SEC + 1);
    expect(await cache.getUserSignals('u1')).toBeNull();
  });

  it('isolates per-user For You snapshot epochs without invalidating other users', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    await cache.saveUserForYouSnapshot('u1', { snapshotId: 'u1-s1', ids: ['p1'] }, 'all');
    await cache.saveUserForYouSnapshot('u2', { snapshotId: 'u2-s1', ids: ['p2'] }, 'all');

    expect(await cache.getUserForYouLatestSnapshotId('u1', 'all')).toBe('u1-s1');
    expect(await cache.getUserForYouLatestSnapshotId('u2', 'all')).toBe('u2-s1');

    await cache.invalidateUserForYouLatest('u1');
    expect(await cache.getUserForYouLatestSnapshotId('u1', 'all')).toBeNull();
    expect(await cache.getUserForYouLatestSnapshotId('u2', 'all')).toBe('u2-s1');
    expect(await cache.getUserForYouSnapshot('u1', 'u1-s1')).toEqual({
      snapshotId: 'u1-s1',
      ids: ['p1'],
    });
  });

  it('deduplicates view signals, retry cooldowns, and strips viewer-only isFollowing from cached profiles', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    expect(await cache.acquireViewSignalDedupe('u1', 'p1')).toBe(true);
    expect(await cache.acquireViewSignalDedupe('u1', 'p1')).toBe(false);
    fake.advanceSec(CACHE_TTLS.DEDUPE_VIEW_SEC + 1);
    expect(await cache.acquireViewSignalDedupe('u1', 'p1')).toBe(true);

    expect(await cache.acquireRetryCooldown('p9', 5)).toBe(true);
    expect(await cache.acquireRetryCooldown('p9', 5)).toBe(false);
    fake.advanceSec(6);
    expect(await cache.acquireRetryCooldown('p9', 5)).toBe(true);

    await cache.setCachedProfile('@IITG_Dev', {
      id: 'u1',
      handle: 'iitg_dev',
      username: 'iitg_dev',
      name: 'Aarav',
      bio: '',
      onboarded: true,
      isAI: false,
      followersCount: 10,
      followingCount: 4,
      postsCount: 2,
      isFollowing: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const cached = await cache.getCachedProfile('iitg_dev');
    expect(cached).not.toBeNull();
    expect('isFollowing' in cached!).toBe(false);
  });

  it('keeps circuit states isolated per provider', async () => {
    const fake = createFakeRedis(true);
    const cache = createCacheService({
      getClient: () => fake.client,
      isReady: fake.isReady,
      now: fake.now,
    });

    await cache.recordProviderFailure('groq', true);
    expect((await cache.getCircuitState('groq')).state).toBe('OPEN');
    expect((await cache.getCircuitState('gemini')).state).toBe('CLOSED');
    expect((await cache.getCircuitState('openrouter')).state).toBe('CLOSED');
  });
});
