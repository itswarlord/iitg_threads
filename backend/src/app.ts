import cors from 'cors';
import express from 'express';
import { isMongoConnected } from './config/db';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import authRoutes from './routes/auth.routes';
import usersRoutes from './routes/users.routes';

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

app.use('/api', notFoundHandler);
app.use(errorHandler);

export default app;
