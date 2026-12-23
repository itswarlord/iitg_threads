import { POST_CHANNELS, type PostChannel } from '@shared';
import crypto from 'node:crypto';
import type {
  AITag,
  GrokTelemetryDTO,
  NewsItemDTO,
  ProviderId,
  TrendDTO,
  UserDTO,
} from '@shared';
import { env } from '../config/env';
import { getRedisClient, isRedisReady, markCacheBypass } from '../config/redis';
import { logger } from '../utils/logger';
import type { ForYouFeedCacheAdapter, ForYouSnapshot } from './feed.service';
import type { CachedAIReplyValue } from './llm/orchestrator';

const ALL_PROVIDERS: ProviderId[] = ['gemini', 'groq', 'openrouter'];

export const CACHE_TTLS = {
  FORYOU_SNAPSHOT_SEC: 120,
  FORYOU_LATEST_SEC: 60,
  TRENDS_SEC: 120,
  PROFILE_SEC: 180,
  GROK_TELEMETRY_SEC: 15,
  CIRCUIT_OPEN_SEC: 60,
  CIRCUIT_RECOVER_SEC: 180,
  // Must exceed AI_TIMEOUT_MS (+ retry/fallback overhead) so a live probe cannot expire mid-flight
  CIRCUIT_PROBE_SEC: Math.max(30, Math.ceil((env.AI_TIMEOUT_MS * 2 + 2000) / 1000)),
  CIRCUIT_FAIL_WINDOW_SEC: 30,
  CIRCUIT_FAIL_THRESHOLD: 2,
  CHECKPOINT_LOCK_SEC: 30,
  DEDUPE_AI_SEC: 10,
  RETRY_COOLDOWN_SEC: 5,
  RATE_LIMIT_WINDOW_MS: 60_000,
  RATE_LIMIT_KEY_SEC: 65,
  AI_CACHE_SEC: 300,
  USER_SIGNAL_WINDOW_SEC: 604_800,
  USER_SIGNAL_WINDOW_MAX: 30,
  USER_CONTEXT_LOCK_SEC: 20,
  DEDUPE_VIEW_SEC: 1_800,
} as const;

const DEICTIC_RE =
  /\b(?:this|that|these|those|it|its|above|below|previous|earlier|same|he|she|they|them|their|here)\b/i;

export interface RedisLikeClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number; NX?: boolean }): Promise<string | null>;
  del(keys: string | string[]): Promise<number>;
  ttl(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<boolean | number>;
  lPush(key: string, element: string | string[]): Promise<number>;
  lTrim(key: string, start: number, stop: number): Promise<string>;
  lRange(key: string, start: number, stop: number): Promise<string[]>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local maxPerMin = tonumber(ARGV[3])
local member = ARGV[4]
local ttlMs = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
local count = redis.call('ZCARD', key)
if count >= maxPerMin then
  redis.call('PEXPIRE', key, ttlMs)
  return {0, count}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, ttlMs)
return {1, count + 1}
`;

export interface CacheClientProvider {
  getClient: () => RedisLikeClient | null;
  isReady: () => boolean;
  onBypass?: (reason: string) => void;
  now?: () => number;
}

export interface CircuitStateSnapshot {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  cooldownRemainingSec: number;
}

export interface CachedTrendsPayload {
  trends: TrendDTO[];
  news: NewsItemDTO[];
}

function normalizeHandle(handle: string): string {
  return handle.trim().toLowerCase().replace(/^@/, '');
}

function checkpointLockKey(keyOrParentPostId: string): string {
  return keyOrParentPostId.startsWith('lock:checkpoint:')
    ? keyOrParentPostId
    : `lock:checkpoint:${keyOrParentPostId}`;
}

function circuitKeys(provider: ProviderId) {
  return {
    open: `circuit:open:${provider}`,
    recover: `circuit:recover:${provider}`,
    probe: `circuit:probe:${provider}`,
    fail: `circuit:fail:${provider}`,
  };
}

/**
 * Quote-aware standalone prompt cache key builder.
 * Strips the trigger @tag, normalizes whitespace/case, rejects short (<12 chars AND <3 words)
 * and deictic prompts without a quoted post (repostOfId), and hashes norm + quoteId.
 */
export function buildAICacheKey(
  tag: AITag,
  modelVersion: string,
  rawContent: string,
  repostOfId?: string | null,
  scopeHash?: string | null,
): string | null {
  const tagRegex = new RegExp(`@${tag}\\b`, 'gi');
  const norm = rawContent.replace(tagRegex, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!norm) return null;

  const words = norm.split(' ').filter(Boolean);
  if (norm.length < 12 && words.length < 3) {
    return null;
  }

  const quoteId = repostOfId?.trim() || '';
  if (!quoteId && DEICTIC_RE.test(norm)) {
    return null;
  }

  const hash = crypto
    .createHash('sha256')
    .update(`${norm}|${quoteId || 'none'}`)
    .digest('hex');

  const cleanScope = scopeHash?.trim();
  return cleanScope
    ? `ai:cache:${tag}:${modelVersion}:${cleanScope}:${hash}`
    : `ai:cache:${tag}:${modelVersion}:${hash}`;
}

export function createCacheService(provider: CacheClientProvider) {
  const nowFn = provider.now ?? (() => Date.now());
  const onBypass = provider.onBypass ?? markCacheBypass;
  const fallbackCheckpointLocks = new Set<string>();
  const fallbackExpiryLocks = new Map<string, number>();
  const fallbackRateLimits = new Map<string, number[]>();

  const checkInMemoryRateLimit = (
    key: string,
    maxPerMin: number,
  ): { allowed: boolean; remaining: number } => {
    const now = nowFn();
    const windowStart = now - CACHE_TTLS.RATE_LIMIT_WINDOW_MS;

    if (fallbackRateLimits.size > 256) {
      for (const [k, timestamps] of fallbackRateLimits.entries()) {
        const kept = timestamps.filter((t) => t > windowStart);
        if (kept.length === 0) fallbackRateLimits.delete(k);
        else if (kept.length !== timestamps.length) fallbackRateLimits.set(k, kept);
      }
    }

    const entries = (fallbackRateLimits.get(key) ?? []).filter((t) => t > windowStart);
    if (entries.length >= maxPerMin) {
      if (entries.length > 0) fallbackRateLimits.set(key, entries);
      else fallbackRateLimits.delete(key);
      logger.warn(
        '[RATE LIMIT]',
        `Rate limit exceeded (in-memory) for ${key} (${entries.length}/${maxPerMin})`,
      );
      return { allowed: false, remaining: 0 };
    }

    entries.push(now);
    fallbackRateLimits.set(key, entries);
    return {
      allowed: true,
      remaining: Math.max(0, maxPerMin - entries.length),
    };
  };

  const acquireInMemoryExpiry = (key: string, ttlSec: number): boolean => {
    const now = nowFn();
    for (const [k, exp] of fallbackExpiryLocks.entries()) {
      if (exp <= now) fallbackExpiryLocks.delete(k);
    }
    const existing = fallbackExpiryLocks.get(key);
    if (existing && existing > now) return false;
    fallbackExpiryLocks.set(key, now + ttlSec * 1000);
    return true;
  };

  const withRedis = async <T>(
    op: (client: RedisLikeClient) => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    if (!provider.isReady()) return fallback;
    const client = provider.getClient();
    if (!client) return fallback;
    try {
      return await op(client);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onBypass(`Redis operation failed (${msg})`);
      return fallback;
    }
  };

  const getJson = async <T>(key: string): Promise<T | null> =>
    withRedis(async (client) => {
      const raw = await client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    }, null);

  const setJson = async (key: string, value: unknown, ttlSec: number): Promise<boolean> =>
    withRedis(async (client) => {
      await client.set(key, JSON.stringify(value), { EX: ttlSec });
      return true;
    }, false);

  const delKey = async (key: string, label?: string): Promise<void> => {
    await withRedis(async (client) => {
      await client.del(key);
      if (label) {
        logger.info('[CACHE INVALIDATED]', label);
      }
      return true;
    }, false);
  };

  // --- For You Snapshot Feed ---
  const forYouLatestKey = (channel?: PostChannel | 'all'): string =>
    !channel || channel === 'all' ? 'feed:foryou:latest' : `feed:foryou:${channel}:latest`;

  const getForYouLatestSnapshotId = async (channel?: PostChannel | 'all'): Promise<string | null> =>
    withRedis(async (client) => client.get(forYouLatestKey(channel)), null);

  const getForYouSnapshot = async (snapshotId: string): Promise<ForYouSnapshot | null> =>
    getJson<ForYouSnapshot>(`feed:foryou:snapshot:${snapshotId}`);

  const saveForYouSnapshot = async (
    snapshot: ForYouSnapshot,
    channel?: PostChannel | 'all',
  ): Promise<boolean> =>
    withRedis(async (client) => {
      const latestKey = forYouLatestKey(channel);
      await client.set(`feed:foryou:snapshot:${snapshot.snapshotId}`, JSON.stringify(snapshot), {
        EX: CACHE_TTLS.FORYOU_SNAPSHOT_SEC,
      });
      await client.set(latestKey, snapshot.snapshotId, {
        EX: CACHE_TTLS.FORYOU_LATEST_SEC,
      });
      return true;
    }, false);

  const forYouEpochKey = (channel?: PostChannel | 'all'): string =>
    `feed:foryou:epoch:${!channel || channel === 'all' ? 'all' : channel}`;

  const getForYouEpoch = async (channel?: PostChannel | 'all'): Promise<number> =>
    withRedis(async (client) => {
      const raw = await client.get(forYouEpochKey(channel));
      const parsed = raw ? Number.parseInt(raw, 10) : 0;
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }, 0);

  const bumpForYouEpoch = async (channel?: PostChannel | 'all'): Promise<number> =>
    withRedis(async (client) => client.incr(forYouEpochKey(channel)), 0);

  const userForYouEpochKey = (userId: string): string => `feed:foryou:u:${userId}:uepoch`;

  const getUserForYouEpoch = async (userId: string): Promise<number> =>
    withRedis(async (client) => {
      const raw = await client.get(userForYouEpochKey(userId));
      const parsed = raw ? Number.parseInt(raw, 10) : 0;
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }, 0);

  const getUserForYouLatestSnapshotId = async (
    userId: string,
    channel: PostChannel | 'all' = 'all',
    epoch?: number,
  ): Promise<string | null> =>
    withRedis(async (client) => {
      const [resolvedEpoch, uEpoch] = await Promise.all([
        epoch !== undefined ? Promise.resolve(epoch) : getForYouEpoch(channel),
        getUserForYouEpoch(userId),
      ]);
      const ch = !channel || channel === 'all' ? 'all' : channel;
      return client.get(`feed:foryou:u:${userId}:${ch}:e${resolvedEpoch}:ue${uEpoch}:latest`);
    }, null);

  const getUserForYouSnapshot = async (
    userId: string,
    snapshotId: string,
  ): Promise<ForYouSnapshot | null> =>
    getJson<ForYouSnapshot>(`feed:foryou:u:${userId}:snapshot:${snapshotId}`);

  const saveUserForYouSnapshot = async (
    userId: string,
    snapshot: ForYouSnapshot,
    channel: PostChannel | 'all' = 'all',
    epoch?: number,
  ): Promise<boolean> =>
    withRedis(async (client) => {
      const resolvedEpoch = epoch ?? (await getForYouEpoch(channel));
      const uEpoch = await getUserForYouEpoch(userId);
      const ch = !channel || channel === 'all' ? 'all' : channel;
      const latestKey = `feed:foryou:u:${userId}:${ch}:e${resolvedEpoch}:ue${uEpoch}:latest`;
      await client.set(
        `feed:foryou:u:${userId}:snapshot:${snapshot.snapshotId}`,
        JSON.stringify(snapshot),
        { EX: CACHE_TTLS.FORYOU_SNAPSHOT_SEC },
      );
      await client.set(latestKey, snapshot.snapshotId, {
        EX: CACHE_TTLS.FORYOU_LATEST_SEC,
      });
      return true;
    }, false);

  const invalidateUserForYouLatest = async (userId: string): Promise<void> => {
    await withRedis(async (client) => {
      await client.incr(userForYouEpochKey(userId));
      return true;
    }, false);
  };

  // Only clears latest pointer(s) so active snap:<id>:<offset> paginators remain immutable
  const invalidateForYouLatest = async (channel?: PostChannel): Promise<void> => {
    const keys = channel
      ? Array.from(new Set(['feed:foryou:latest', forYouLatestKey(channel)]))
      : ['feed:foryou:latest', ...POST_CHANNELS.map((ch) => forYouLatestKey(ch))];
    const epochChannels: Array<PostChannel | 'all'> = channel
      ? Array.from(new Set<'all' | PostChannel>(['all', channel]))
      : ['all', ...POST_CHANNELS];
    await Promise.all([
      ...keys.map((key) => delKey(key, key)),
      ...epochChannels.map((ch) => bumpForYouEpoch(ch)),
    ]);
  };

  // --- Trends & News ---
  const getCachedTrends = async (): Promise<CachedTrendsPayload | null> =>
    getJson<CachedTrendsPayload>('trends:top');

  const setCachedTrends = async (data: CachedTrendsPayload): Promise<void> => {
    await setJson('trends:top', data, CACHE_TTLS.TRENDS_SEC);
  };

  const invalidateTrends = async (): Promise<void> => delKey('trends:top', 'trends:top');

  // --- User Profile (viewer-independent UserDTO without isFollowing) ---
  const getCachedProfile = async (handle: string): Promise<UserDTO | null> => {
    const clean = normalizeHandle(handle);
    if (!clean) return null;
    return getJson<UserDTO>(`profile:${clean}`);
  };

  const setCachedProfile = async (handle: string, user: UserDTO): Promise<void> => {
    const clean = normalizeHandle(handle);
    if (!clean) return;
    const { isFollowing: _omit, ...viewerIndependent } = user;
    await setJson(`profile:${clean}`, viewerIndependent, CACHE_TTLS.PROFILE_SEC);
  };

  const invalidateProfile = async (handle: string): Promise<void> => {
    const clean = normalizeHandle(handle);
    if (!clean) return;
    await delKey(`profile:${clean}`, `profile:${clean}`);
  };

  // --- Grok Telemetry ---
  const getCachedGrokTelemetry = async (): Promise<GrokTelemetryDTO | null> =>
    getJson<GrokTelemetryDTO>('grok:telemetry');

  const setCachedGrokTelemetry = async (dto: GrokTelemetryDTO): Promise<void> => {
    await setJson('grok:telemetry', dto, CACHE_TTLS.GROK_TELEMETRY_SEC);
  };

  const invalidateGrokTelemetry = async (): Promise<void> =>
    delKey('grok:telemetry', 'grok:telemetry');

  // --- 3-State Circuit Breaker ---
  const readCircuitState = async (
    client: RedisLikeClient,
    p: ProviderId,
  ): Promise<CircuitStateSnapshot> => {
    const keys = circuitKeys(p);
    const [openVal, openTtl, recoverVal] = await Promise.all([
      client.get(keys.open),
      client.ttl(keys.open),
      client.get(keys.recover),
    ]);
    if (openVal) {
      return {
        state: 'OPEN',
        cooldownRemainingSec: openTtl > 0 ? openTtl : 0,
      };
    }
    if (recoverVal) {
      return { state: 'HALF_OPEN', cooldownRemainingSec: 0 };
    }
    return { state: 'CLOSED', cooldownRemainingSec: 0 };
  };

  const getCircuitState = async (p: ProviderId): Promise<CircuitStateSnapshot> =>
    withRedis((client) => readCircuitState(client, p), {
      state: 'CLOSED',
      cooldownRemainingSec: 0,
    });

  const getOpenCircuits = async (): Promise<Set<ProviderId>> => {
    const open = new Set<ProviderId>();
    const states = await Promise.all(
      ALL_PROVIDERS.map(async (p) => ({ p, snap: await getCircuitState(p) })),
    );
    for (const { p, snap } of states) {
      if (snap.state === 'OPEN') open.add(p);
    }
    return open;
  };

  const openCircuit = async (client: RedisLikeClient, p: ProviderId, reason: string) => {
    const keys = circuitKeys(p);
    await Promise.all([
      client.set(keys.open, 'OPEN', { EX: CACHE_TTLS.CIRCUIT_OPEN_SEC }),
      client.set(keys.recover, '1', { EX: CACHE_TTLS.CIRCUIT_RECOVER_SEC }),
      client.del([keys.probe, keys.fail]),
    ]);
    logger.warn('[CIRCUIT OPEN]', `${p} circuit OPEN for ${CACHE_TTLS.CIRCUIT_OPEN_SEC}s (${reason})`);
  };

  const acquireProbeLock = async (p: ProviderId): Promise<boolean> =>
    withRedis(async (client) => {
      const snap = await readCircuitState(client, p);
      if (snap.state === 'OPEN') return false;
      if (snap.state === 'CLOSED') return true;

      const keys = circuitKeys(p);
      const res = await client.set(keys.probe, '1', {
        NX: true,
        EX: CACHE_TTLS.CIRCUIT_PROBE_SEC,
      });
      if (res === 'OK') {
        logger.info('[CIRCUIT HALF_OPEN]', `Acquired single probe lock for ${p}`);
        return true;
      }
      return false;
    }, true);

  const recordProviderFailure = async (p: ProviderId, immediateOpen = false): Promise<void> => {
    await withRedis(async (client) => {
      const keys = circuitKeys(p);
      if (immediateOpen) {
        await openCircuit(client, p, 'auth/immediate failure');
        return true;
      }

      const recoverVal = await client.get(keys.recover);
      if (recoverVal) {
        await openCircuit(client, p, 'HALF_OPEN probe failed');
        return true;
      }

      const count = await client.incr(keys.fail);
      if (count === 1) {
        await client.expire(keys.fail, CACHE_TTLS.CIRCUIT_FAIL_WINDOW_SEC);
      }
      if (count >= CACHE_TTLS.CIRCUIT_FAIL_THRESHOLD) {
        await openCircuit(client, p, `${count} transient failures in ${CACHE_TTLS.CIRCUIT_FAIL_WINDOW_SEC}s`);
      }
      return true;
    }, false);
  };

  const recordProviderSuccess = async (p: ProviderId): Promise<void> => {
    await withRedis(async (client) => {
      const keys = circuitKeys(p);
      const [openVal, recoverVal] = await Promise.all([
        client.get(keys.open),
        client.get(keys.recover),
      ]);
      const removed = await client.del([keys.open, keys.recover, keys.probe, keys.fail]);
      if (openVal || recoverVal || removed > 0) {
        logger.info('[CIRCUIT RESET]', `${p} circuit reset to CLOSED`);
      }
      return true;
    }, false);
  };

  // --- Locks & Dedupe ---
  const acquireCheckpointLock = async (
    keyOrParentPostId: string,
    ttlSec: number = CACHE_TTLS.CHECKPOINT_LOCK_SEC,
  ): Promise<boolean> => {
    const key = checkpointLockKey(keyOrParentPostId);
    if (!provider.isReady() || !provider.getClient()) {
      if (fallbackCheckpointLocks.has(key)) return false;
      fallbackCheckpointLocks.add(key);
      return true;
    }

    const client = provider.getClient()!;
    try {
      const res = await client.set(key, '1', { NX: true, EX: ttlSec });
      return res === 'OK';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onBypass(`Checkpoint lock fallback (${msg})`);
      if (fallbackCheckpointLocks.has(key)) return false;
      fallbackCheckpointLocks.add(key);
      return true;
    }
  };

  const releaseCheckpointLock = async (keyOrParentPostId: string): Promise<void> => {
    const key = checkpointLockKey(keyOrParentPostId);
    fallbackCheckpointLocks.delete(key);
    await withRedis(async (client) => {
      await client.del(key);
      return true;
    }, false);
  };

  const acquireDedupeLock = async (
    key: string,
    ttlSec: number = CACHE_TTLS.DEDUPE_AI_SEC,
  ): Promise<boolean> => {
    if (!provider.isReady() || !provider.getClient()) {
      return acquireInMemoryExpiry(key, ttlSec);
    }
    const client = provider.getClient()!;
    try {
      const res = await client.set(key, '1', { NX: true, EX: ttlSec });
      return res === 'OK';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onBypass(`Dedupe lock fallback (${msg})`);
      return acquireInMemoryExpiry(key, ttlSec);
    }
  };

  const acquireRetryCooldown = async (
    postId: string,
    ttlSec: number = CACHE_TTLS.RETRY_COOLDOWN_SEC,
  ): Promise<boolean> => acquireDedupeLock(`retry:cooldown:${postId}`, ttlSec);

  // --- User Context Sliding Window, Locks & View Dedupe ---
  const userSignalStreamKey = (userId: string): string => `user:ctx:stream:${userId}`;

  const pushUserSignal = async (userId: string, eventJson: string): Promise<boolean> =>
    withRedis(async (client) => {
      const key = userSignalStreamKey(userId);
      await client.lPush(key, eventJson);
      await client.lTrim(key, 0, CACHE_TTLS.USER_SIGNAL_WINDOW_MAX - 1);
      await client.expire(key, CACHE_TTLS.USER_SIGNAL_WINDOW_SEC);
      return true;
    }, false);

  const getUserSignals = async (userId: string): Promise<string[] | null> =>
    withRedis<string[] | null>(async (client) => {
      const items = await client.lRange(
        userSignalStreamKey(userId),
        0,
        CACHE_TTLS.USER_SIGNAL_WINDOW_MAX - 1,
      );
      return items.length > 0 ? items : null;
    }, null);

  const clearUserSignals = async (userId: string): Promise<void> => {
    await delKey(userSignalStreamKey(userId), userSignalStreamKey(userId));
  };

  const acquireUserContextLock = async (
    userId: string,
    ttlSec: number = CACHE_TTLS.USER_CONTEXT_LOCK_SEC,
  ): Promise<boolean> => acquireDedupeLock(`lock:userctx:${userId}`, ttlSec);

  const releaseUserContextLock = async (userId: string): Promise<void> => {
    const key = `lock:userctx:${userId}`;
    fallbackExpiryLocks.delete(key);
    await delKey(key);
  };

  const acquireViewSignalDedupe = async (userId: string, postId: string): Promise<boolean> =>
    acquireDedupeLock(`dedupe:view:${userId}:${postId}`, CACHE_TTLS.DEDUPE_VIEW_SEC);

  // --- ZSET Sliding-Window Rate Limiter (atomic via Lua; in-memory fallback when Redis is down) ---
  const checkAndRecordRateLimit = async (
    key: string,
    maxPerMin: number,
  ): Promise<{ allowed: boolean; remaining: number }> => {
    if (!provider.isReady() || !provider.getClient()) {
      return checkInMemoryRateLimit(key, maxPerMin);
    }

    const client = provider.getClient()!;
    try {
      const now = nowFn();
      const windowStart = now - CACHE_TTLS.RATE_LIMIT_WINDOW_MS;
      const member = `${now}:${crypto.randomUUID().slice(0, 8)}`;
      const raw = await client.eval(RATE_LIMIT_LUA, {
        keys: [key],
        arguments: [
          String(now),
          String(windowStart),
          String(maxPerMin),
          member,
          String(CACHE_TTLS.RATE_LIMIT_KEY_SEC * 1000),
        ],
      });
      if (!Array.isArray(raw) || raw.length < 2) {
        throw new Error('Unexpected rate-limit eval response');
      }

      const allowed = Number(raw[0]) === 1;
      const count = Number(raw[1]);
      if (!allowed) {
        logger.warn('[RATE LIMIT]', `Rate limit exceeded for ${key} (${count}/${maxPerMin})`);
        return { allowed: false, remaining: 0 };
      }

      return {
        allowed: true,
        remaining: Math.max(0, maxPerMin - count),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onBypass(`Rate limit fallback (${msg})`);
      return checkInMemoryRateLimit(key, maxPerMin);
    }
  };

  // --- Quote-Aware AI Prompt Cache (anti-poisoning) ---
  const getCachedAIReply = async (key: string): Promise<CachedAIReplyValue | null> =>
    getJson<CachedAIReplyValue>(key);

  const setCachedAIReply = async (key: string, value: CachedAIReplyValue): Promise<void> => {
    if (!value.content || !value.content.trim()) return;
    await setJson(key, value, CACHE_TTLS.AI_CACHE_SEC);
  };

  const getForYouFeedCacheAdapter = (): ForYouFeedCacheAdapter => {
    const adapter = {
      getLatestSnapshotId: getForYouLatestSnapshotId,
      getSnapshot: getForYouSnapshot,
      saveSnapshot: saveForYouSnapshot,
      getForYouEpoch: async () => String(await getForYouEpoch()),
      getUserLatestSnapshotId: getUserForYouLatestSnapshotId,
      getUserSnapshot: getUserForYouSnapshot,
      saveUserSnapshot: saveUserForYouSnapshot,
    };
    return adapter;
  };

  return {
    buildAICacheKey,
    getForYouLatestSnapshotId,
    getForYouSnapshot,
    saveForYouSnapshot,
    invalidateForYouLatest,
    getForYouEpoch,
    bumpForYouEpoch,
    getUserForYouEpoch,
    getUserForYouLatestSnapshotId,
    getUserForYouSnapshot,
    saveUserForYouSnapshot,
    invalidateUserForYouLatest,
    pushUserSignal,
    getUserSignals,
    clearUserSignals,
    acquireUserContextLock,
    releaseUserContextLock,
    acquireViewSignalDedupe,
    getCachedTrends,
    setCachedTrends,
    invalidateTrends,
    getCachedProfile,
    setCachedProfile,
    invalidateProfile,
    getCachedGrokTelemetry,
    setCachedGrokTelemetry,
    invalidateGrokTelemetry,
    getCircuitState,
    getOpenCircuits,
    acquireProbeLock,
    recordProviderFailure,
    recordProviderSuccess,
    acquireCheckpointLock,
    releaseCheckpointLock,
    acquireDedupeLock,
    acquireRetryCooldown,
    checkAndRecordRateLimit,
    getCachedAIReply,
    setCachedAIReply,
    getForYouFeedCacheAdapter,
  };
}

export const cacheService = createCacheService({
  getClient: () => getRedisClient() as unknown as RedisLikeClient | null,
  isReady: isRedisReady,
  onBypass: markCacheBypass,
});

export const {
  getForYouLatestSnapshotId,
  getForYouSnapshot,
  saveForYouSnapshot,
  invalidateForYouLatest,
  getForYouEpoch,
  bumpForYouEpoch,
  getUserForYouEpoch,
  getUserForYouLatestSnapshotId,
  getUserForYouSnapshot,
  saveUserForYouSnapshot,
  invalidateUserForYouLatest,
  pushUserSignal,
  getUserSignals,
  clearUserSignals,
  acquireUserContextLock,
  releaseUserContextLock,
  acquireViewSignalDedupe,
  getCachedTrends,
  setCachedTrends,
  invalidateTrends,
  getCachedProfile,
  setCachedProfile,
  invalidateProfile,
  getCachedGrokTelemetry,
  setCachedGrokTelemetry,
  invalidateGrokTelemetry,
  getCircuitState,
  getOpenCircuits,
  acquireProbeLock,
  recordProviderFailure,
  recordProviderSuccess,
  acquireCheckpointLock,
  releaseCheckpointLock,
  acquireDedupeLock,
  acquireRetryCooldown,
  checkAndRecordRateLimit,
  getCachedAIReply,
  setCachedAIReply,
  getForYouFeedCacheAdapter,
} = cacheService;
