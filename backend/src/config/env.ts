import path from 'node:path';
import type { ProviderId } from '@shared';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    if (!val) return false;
    return val.trim().toLowerCase() === 'true' || val.trim() === '1';
  });

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const envSchema = z.object({
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(5000)),
  HOST: z.preprocess(emptyToUndefined, z.string().trim().min(1).default('0.0.0.0')),
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'production', 'test']).default('development'),
  ),
  CLIENT_ORIGIN: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('http://localhost:5173'),
  ),
  TRUST_PROXY: booleanFromEnv,

  MONGODB_URI: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('mongodb://localhost:27017/x_clone'),
  ),
  REDIS_URL: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('redis://localhost:6379'),
  ),

  GEMINI_API_KEY: z.string().trim().default(''),
  GEMINI_MODEL: z.string().trim().default(''),
  GEMINI_THINKING_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['low', 'medium', 'high', 'off']).default('low'),
  ),

  GROQ_API_KEY: z.string().trim().default(''),
  GROQ_MODEL_FAST: z.string().trim().default(''),
  GROQ_MODEL_REASON: z.string().trim().default(''),

  OPENROUTER_API_KEY: z.string().trim().default(''),
  OPENROUTER_MODEL: z.string().trim().default(''),

  AI_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(12000)),
  AI_MAX_TAGS_PER_POST: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(5).default(2),
  ),
  AI_RATE_LIMIT_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(10),
  ),
  AI_RATE_LIMIT_CACHE_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(20),
  ),
  AI_RATE_LIMIT_IP_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(30),
  ),
  AI_SUMMARIZER_MAX_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(6),
  ),
  USER_DOSSIER_MAX_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(6),
  ),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('[ENV] Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;

export function isProviderConfigured(provider: ProviderId): boolean {
  switch (provider) {
    case 'gemini':
      return Boolean(env.GEMINI_API_KEY && env.GEMINI_MODEL);
    case 'groq':
      return Boolean(env.GROQ_API_KEY && (env.GROQ_MODEL_FAST || env.GROQ_MODEL_REASON));
    case 'openrouter':
      return Boolean(env.OPENROUTER_API_KEY && env.OPENROUTER_MODEL);
  }
}
