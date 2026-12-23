import cors from 'cors';
import express from 'express';
import { isMongoConnected } from './config/db';
import { env } from './config/env';
import { isRedisReady } from './config/redis';
import { setGrokTelemetryDeps } from './controllers/grok.controller';
import { getBookmarks } from './controllers/posts.controller';
import { requireAuth } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import authRoutes from './routes/auth.routes';
import exploreRoutes from './routes/explore.routes';
import grokRoutes from './routes/grok.routes';
import notificationsRoutes from './routes/notifications.routes';
import postsRoutes from './routes/posts.routes';
import usersRoutes from './routes/users.routes';
import {
  acquireDedupeLock,
  acquireProbeLock,
  acquireRetryCooldown,
  buildAICacheKey,
  checkAndRecordRateLimit,
  getCachedAIReply,
  getCachedGrokTelemetry,
  getCircuitState,
  getForYouFeedCacheAdapter,
  getOpenCircuits,
  invalidateGrokTelemetry,
  invalidateProfile,
  recordProviderFailure,
  recordProviderSuccess,
  setCachedAIReply,
  setCachedGrokTelemetry,
} from './services/cache.service';
import { setForYouFeedCacheAdapter } from './services/feed.service';
import { setOrchestratorDeps } from './services/llm/orchestrator';
import { getUserContextSnippet, recordAISignal } from './services/userContext.service';

setForYouFeedCacheAdapter(getForYouFeedCacheAdapter());

setGrokTelemetryDeps({
  getCachedTelemetry: getCachedGrokTelemetry,
  setCachedTelemetry: setCachedGrokTelemetry,
  getProviderCircuitStatus: async (provider) => {
    const snap = await getCircuitState(provider);
    return {
      circuitState: snap.state,
      cooldownRemainingSec: snap.cooldownRemainingSec,
    };
  },
  getOpenCircuits,
});

setOrchestratorDeps({
  acquireDedupe: acquireDedupeLock,
  acquireRetryCooldown,
  getOpenCircuits,
  tryClaimHalfOpenProbe: acquireProbeLock,
  recordProviderSuccess,
  recordProviderFailure: async (provider, opts) => {
    if (!opts.countsTowardCircuit) return;
    await recordProviderFailure(provider, opts.immediateOpen);
  },
  getCachedReply: async ({ tag, modelVersion, content, parentPostId, repostOfId, scopeHash }) => {
    if (parentPostId !== null) return null;
    const key = buildAICacheKey(tag, modelVersion, content, repostOfId, scopeHash);
    return key ? getCachedAIReply(key) : null;
  },
  setCachedReply: async ({ tag, modelVersion, content, parentPostId, repostOfId, scopeHash, value }) => {
    if (parentPostId !== null) return;
    const key = buildAICacheKey(tag, modelVersion, content, repostOfId, scopeHash);
    if (key) await setCachedAIReply(key, value);
  },
  getUserContextSnippet,
  recordAISignal,
  checkUserCacheLimit: async (userId) =>
    (await checkAndRecordRateLimit(`ratelimit:ai_cache:${userId}`, env.AI_RATE_LIMIT_CACHE_PER_MIN))
      .allowed,
  checkUserLLMLimit: async (userId) =>
    (await checkAndRecordRateLimit(`ratelimit:ai:${userId}`, env.AI_RATE_LIMIT_PER_MIN)).allowed,
  checkIpLimit: async (ip) =>
    (await checkAndRecordRateLimit(`ratelimit:ai:ip:${ip}`, env.AI_RATE_LIMIT_IP_PER_MIN)).allowed,
  invalidateCachesOnAIReply: async ({ aiHandle }) => {
    await Promise.all([invalidateGrokTelemetry(), invalidateProfile(aiHandle)]);
  },
});

const app = express();

app.set('trust proxy', env.TRUST_PROXY);
app.use(cors({ origin: env.CLIENT_ORIGIN }));
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    mongo: isMongoConnected(),
    redis: isRedisReady(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/posts', postsRoutes);
app.get('/api/bookmarks', requireAuth, getBookmarks);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/grok', grokRoutes);
app.use('/api', exploreRoutes);

app.use('/api', notFoundHandler);
app.use(errorHandler);

export default app;
