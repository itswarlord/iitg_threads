import cors from 'cors';
import express from 'express';

const app = express();

app.use(cors());
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', mongo: false, redis: false });
});

export default app;
