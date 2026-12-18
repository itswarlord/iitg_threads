import { RESERVED_HANDLES } from '@shared';
import cors from 'cors';
import express from 'express';

if (!RESERVED_HANDLES.has('grok')) {
  throw new Error('Invalid @shared contract');
}

const app = express();

app.use(cors());
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', mongo: false, redis: false });
});

export default app;
