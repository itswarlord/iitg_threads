import mongoose from 'mongoose';
import { logger } from '../utils/logger';
import { env } from './env';

export async function connectDB(uri = env.MONGODB_URI): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  const conn = await mongoose.connect(uri);
  logger.info('[DB]', `Connected to MongoDB (${conn.connection.name})`);
  return conn;
}

export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
