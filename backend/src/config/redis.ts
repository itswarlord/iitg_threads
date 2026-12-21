import { createClient } from 'redis';
import { logger } from '../utils/logger';
import { env } from './env';

type AppRedisClient = ReturnType<typeof createClient>;

let client: AppRedisClient | null = null;
let ready = false;
let bypassLogged = false;
let connecting = false;

export function markCacheBypass(reason: string): void {
  if (bypassLogged) return;
  bypassLogged = true;
  logger.warn('[CACHE BYPASS]', `${reason} — falling back to MongoDB / in-memory defaults`);
}

export function getRedisClient(): AppRedisClient | null {
  return client;
}

export function isRedisReady(): boolean {
  return ready && Boolean(client?.isReady);
}

/**
 * Initiates a non-blocking Redis connection. Server boot never waits or crashes if Redis is down.
 */
export function connectRedis(url = env.REDIS_URL): void {
  if (client || connecting) return;
  connecting = true;

  const instance = createClient({
    url,
    socket: {
      connectTimeout: 2_000,
      reconnectStrategy(retries) {
        return Math.min(Math.max(500, retries * 500), 10_000);
      },
    },
  });

  instance.on('ready', () => {
    ready = true;
    bypassLogged = false;
    logger.info('[SERVER]', 'Connected to Redis');
  });

  instance.on('reconnecting', () => {
    ready = false;
  });

  instance.on('end', () => {
    ready = false;
    markCacheBypass('Redis connection ended');
  });

  instance.on('error', (err) => {
    ready = false;
    const msg = err instanceof Error ? err.message : String(err);
    markCacheBypass(`Redis unavailable (${msg})`);
  });

  client = instance;

  void instance.connect().catch((err) => {
    ready = false;
    const msg = err instanceof Error ? err.message : String(err);
    markCacheBypass(`Redis initial connect failed (${msg})`);
  }).finally(() => {
    connecting = false;
  });
}

export async function disconnectRedis(): Promise<void> {
  const current = client;
  client = null;
  ready = false;
  connecting = false;
  if (!current) return;

  try {
    if (current.isOpen) {
      await current.quit();
    }
  } catch {
    try {
      await current.disconnect();
    } catch {
      // Ignore shutdown errors
    }
  }
}
