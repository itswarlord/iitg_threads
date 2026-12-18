import './registerShared';
import app from './app';
import { connectDB } from './config/db';
import { env } from './config/env';
import { logger } from './utils/logger';

async function bootstrap(): Promise<void> {
  await connectDB();
  app.listen(env.PORT, env.HOST, () => {
    logger.info('[SERVER]', `Backend listening on http://${env.HOST}:${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  logger.error('[SERVER]', err instanceof Error ? err.message : 'Failed to start server');
  process.exit(1);
});
