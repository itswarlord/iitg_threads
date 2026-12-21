import './registerShared';
import app from './app';
import { connectDB, disconnectDB } from './config/db';
import { env } from './config/env';
import { connectRedis, disconnectRedis } from './config/redis';
import { logger } from './utils/logger';

async function bootstrap(): Promise<void> {
  await connectDB();
  connectRedis();

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info('[SERVER]', `Backend listening on http://${env.HOST}:${env.PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info('[SERVER]', `Received ${signal}, shutting down gracefully`);
    server.close(() => {
      void Promise.allSettled([disconnectRedis(), disconnectDB()]).finally(() => {
        process.exit(0);
      });
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.error('[SERVER]', err instanceof Error ? err.message : 'Failed to start server');
  process.exit(1);
});
