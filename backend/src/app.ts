import cors from 'cors';
import express from 'express';
import { isMongoConnected } from './config/db';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import authRoutes from './routes/auth.routes';
import exploreRoutes from './routes/explore.routes';
import grokRoutes from './routes/grok.routes';
import notificationsRoutes from './routes/notifications.routes';
import postsRoutes from './routes/posts.routes';
import usersRoutes from './routes/users.routes';
import { getBookmarks } from './controllers/posts.controller';
import { requireAuth } from './middleware/auth';

const app = express();

app.set('trust proxy', env.TRUST_PROXY);
app.use(cors({ origin: env.CLIENT_ORIGIN }));
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    mongo: isMongoConnected(),
    redis: false,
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
