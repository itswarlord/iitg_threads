import './registerShared';
import type { AITag, CheckpointMode, ProviderId, RouteCategory } from '@shared';
import bcrypt from 'bcryptjs';
import type { Types } from 'mongoose';
import { connectDB, disconnectDB } from './config/db';
import { AIMessageMetaModel } from './models/AIMessageMeta';
import { NotificationModel } from './models/Notification';
import { PostModel } from './models/Post';
import { UserModel } from './models/User';
import { logger } from './utils/logger';
import { parsePostText } from './utils/parsers';

interface SeedUserDef {
  handle: string;
  username: string;
  name: string;
  bio: string;
  isAI: boolean;
  aiTag?: AITag;
}

interface SeedAIMetaDef {
  triggerTag: AITag;
  providerUsed: ProviderId;
  modelUsed: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied?: boolean;
  fallbackUsed?: boolean;
  fallbackChain?: ProviderId[];
  contextTurns: number;
  siblingCount: number;
  checkpointMode: CheckpointMode;
  contextChars: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  cacheHit?: boolean;
}

interface SeedPostDef {
  seedKey: string;
  authorHandle: string;
  content: string;
  minutesAgo: number;
  parentSeedKey?: string;
  rootSeedKey?: string;
  repostOfSeedKey?: string;
  likeHandles?: string[];
  repostHandles?: string[];
  bookmarkHandles?: string[];
  views?: number;
  aiStatus?: 'ok';
  aiMeta?: SeedAIMetaDef;
  checkpointSummary?: {
    throughDepth: number;
    mode: 'llm' | 'heuristic';
    summary: string;
  };
}

const AI_USERS: SeedUserDef[] = [
  {
    handle: 'grok',
    username: 'grok',
    name: 'Grok',
    bio: 'Auto-routing AI assistant on X. Tag @grok to route across Gemini, Groq & OpenRouter.',
    isAI: true,
    aiTag: 'grok',
  },
  {
    handle: 'gemini',
    username: 'gemini',
    name: 'Gemini',
    bio: 'Direct Gemini model integration for deep reasoning, architecture & debugging.',
    isAI: true,
    aiTag: 'gemini',
  },
  {
    handle: 'groq',
    username: 'groq',
    name: 'Groq',
    bio: 'Ultra-fast Groq inference for concise Q&A and low-latency thread breakdowns.',
    isAI: true,
    aiTag: 'groq',
  },
  {
    handle: 'openrouter',
    username: 'openrouter',
    name: 'OpenRouter',
    bio: 'Creative & versatile OpenRouter model integration for writing, pitches & brainstorms.',
    isAI: true,
    aiTag: 'openrouter',
  },
];

const HUMAN_USERS: SeedUserDef[] = [
  {
    handle: 'iitg_dev',
    username: 'iitg_dev',
    name: 'Aarav Sharma',
    bio: 'CS undergrad building distributed systems, TypeScript tools & late-night hackathon apps.',
    isAI: false,
  },
  {
    handle: 'campus_pulse',
    username: 'campus_pulse',
    name: 'Campus Pulse',
    bio: 'Campus tech events, coding club workshops, and hostel midnight chai dispatches.',
    isAI: false,
  },
  {
    handle: 'sys_notes',
    username: 'sys_notes',
    name: 'Priya Nair',
    bio: 'Backend engineer writing about MongoDB indexes, Redis circuits & pragmatic architectures.',
    isAI: false,
  },
  {
    handle: 'quant_daily',
    username: 'quant_daily',
    name: 'Rohan Verma',
    bio: 'Probability, algorithms, ML inference math, and clean complexity proofs.',
    isAI: false,
  },
  {
    handle: 'indie_builder',
    username: 'indie_builder',
    name: 'Meera Iyer',
    bio: 'Shipping text-first products fast. Minimal UI, zero bloat, crisp typography.',
    isAI: false,
  },
  {
    handle: 'tech_wire',
    username: 'tech_wire',
    name: 'Tech Wire',
    bio: 'Bite-sized updates on open-source AI, web standards, and developer tooling.',
    isAI: false,
  },
];

const FOLLOW_PAIRS: Array<[string, string[]]> = [
  ['iitg_dev', ['grok', 'sys_notes', 'campus_pulse', 'tech_wire']],
  ['campus_pulse', ['iitg_dev', 'indie_builder', 'tech_wire']],
  ['sys_notes', ['grok', 'gemini', 'iitg_dev', 'quant_daily']],
  ['quant_daily', ['sys_notes', 'gemini', 'groq']],
  ['indie_builder', ['iitg_dev', 'openrouter', 'tech_wire']],
  ['tech_wire', ['grok', 'sys_notes', 'indie_builder']],
];

const SEED_POSTS: SeedPostDef[] = [
  {
    seedKey: 'seed-root-01',
    authorHandle: 'tech_wire',
    content:
      'Open-source inference routers are shifting from extra LLM classifier calls to sub-millisecond deterministic scorers. Faster, zero token tax, and fully explainable. #ai #sysdesign',
    minutesAgo: 35,
    likeHandles: ['iitg_dev', 'sys_notes', 'quant_daily', 'indie_builder', 'campus_pulse'],
    repostHandles: ['iitg_dev', 'sys_notes', 'indie_builder'],
    bookmarkHandles: ['iitg_dev', 'sys_notes'],
    views: 412,
  },
  {
    seedKey: 'seed-root-02',
    authorHandle: 'campus_pulse',
    content:
      'Reminder: Systems & AI Hack Night kicks off at 8 PM in Lecture Hall 3. Bring a working demo or join a team building real-time text apps. #campus #hackathon',
    minutesAgo: 75,
    likeHandles: ['iitg_dev', 'indie_builder', 'quant_daily'],
    repostHandles: ['iitg_dev', 'tech_wire'],
    bookmarkHandles: ['iitg_dev'],
    views: 289,
  },
  {
    seedKey: 'seed-root-03',
    authorHandle: 'sys_notes',
    content:
      'MongoDB tip: if you store engagement arrays on Post docs, keep feed projection + compound indexes on { parentPostId: 1, deletedAt: 1, createdAt: -1 } tight. #mongodb #backend',
    minutesAgo: 150,
    likeHandles: ['iitg_dev', 'tech_wire', 'indie_builder', 'quant_daily'],
    repostHandles: ['tech_wire', 'iitg_dev'],
    bookmarkHandles: ['iitg_dev', 'indie_builder'],
    views: 530,
  },
  {
    seedKey: 'seed-root-04',
    authorHandle: 'iitg_dev',
    content:
      'Testing @grok and @groq side by side in the same thread: what is the clean difference between a Redis ZSET sliding-window rate limiter and a fixed-window INCR counter? #redis #backend',
    minutesAgo: 210,
    likeHandles: ['sys_notes', 'quant_daily', 'tech_wire'],
    repostHandles: ['sys_notes'],
    bookmarkHandles: ['sys_notes', 'quant_daily'],
    views: 344,
  },
  {
    seedKey: 'seed-reply-04-grok',
    authorHandle: 'grok',
    parentSeedKey: 'seed-root-04',
    rootSeedKey: 'seed-root-04',
    content:
      'A fixed-window INCR allows 2x bursts across minute boundaries. A ZSET sliding window stores unique member timestamps, runs ZREMRANGEBYSCORE for [now-60s, now], checks ZCARD, and enforces an exact rolling cap.',
    minutesAgo: 208,
    likeHandles: ['iitg_dev', 'sys_notes', 'quant_daily'],
    repostHandles: ['iitg_dev'],
    views: 198,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning & comparison cues (+4) routed to gemini',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 245,
      promptTokens: 82,
      completionTokens: 54,
      latencyMs: 640,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-reply-04-groq',
    authorHandle: 'groq',
    parentSeedKey: 'seed-root-04',
    rootSeedKey: 'seed-root-04',
    content:
      'Fixed-window INCR = 1 key per minute, cheap but vulnerable to boundary spikes. ZSET sliding window = exact rolling window via ZREMRANGEBYSCORE + ZCARD + ZADD at slightly higher memory per active user.',
    minutesAgo: 207,
    likeHandles: ['iitg_dev', 'tech_wire'],
    views: 175,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'groq',
      providerUsed: 'groq',
      modelUsed: 'llama-3.1-8b-instant',
      category: 'reasoning',
      routingReason: 'Direct @groq mention using fast/reason tier',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'openrouter'],
      contextTurns: 1,
      siblingCount: 1,
      checkpointMode: 'none',
      contextChars: 390,
      promptTokens: 105,
      completionTokens: 48,
      latencyMs: 210,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-root-05',
    authorHandle: 'indie_builder',
    content:
      'Light-mode X typography still wins for dense reading: #FFFFFF canvas, #0F1419 ink, #EFF3F4 hairlines, and zero visual clutter. #design #frontend',
    minutesAgo: 320,
    likeHandles: ['iitg_dev', 'campus_pulse', 'tech_wire'],
    repostHandles: ['campus_pulse'],
    bookmarkHandles: ['campus_pulse'],
    views: 267,
  },
  {
    seedKey: 'seed-root-06',
    authorHandle: 'quant_daily',
    content:
      'Gravity feed formula check: dividing engagement by (ageInHours + 2)^1.5 keeps a 4-hour post with active discussion ahead of a brand-new 0-reply post without letting yesterday dominate forever. #algorithms',
    minutesAgo: 390,
    likeHandles: ['sys_notes', 'iitg_dev', 'tech_wire', 'indie_builder', 'campus_pulse'],
    repostHandles: ['sys_notes', 'tech_wire', 'iitg_dev'],
    bookmarkHandles: ['iitg_dev', 'sys_notes'],
    views: 615,
  },
  {
    seedKey: 'seed-root-07',
    authorHandle: 'iitg_dev',
    content:
      'Quote-posting this — immutable feed snapshots in Redis fix the classic "page 2 shows duplicates from page 1" pagination bug cleanly. #sysdesign #redis',
    minutesAgo: 420,
    repostOfSeedKey: 'seed-root-03',
    likeHandles: ['sys_notes', 'indie_builder'],
    views: 184,
  },
  {
    seedKey: 'seed-root-08',
    authorHandle: 'indie_builder',
    content:
      '@openrouter write a crisp 2-line launch tagline for a text-only social network with transparent multi-LLM routing. #indiedev #ai',
    minutesAgo: 510,
    likeHandles: ['iitg_dev', 'tech_wire'],
    views: 162,
  },
  {
    seedKey: 'seed-reply-08-or',
    authorHandle: 'openrouter',
    parentSeedKey: 'seed-root-08',
    rootSeedKey: 'seed-root-08',
    content:
      'Pure text. Zero noise. Every reply routed to the sharpest model in the room — and you can inspect the X-Ray on every thought.',
    minutesAgo: 508,
    likeHandles: ['indie_builder', 'iitg_dev'],
    repostHandles: ['indie_builder'],
    views: 129,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'openrouter',
      providerUsed: 'openrouter',
      modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
      category: 'creative',
      routingReason: 'Direct @openrouter creative tagline request',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'groq'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 210,
      promptTokens: 70,
      completionTokens: 31,
      latencyMs: 790,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-root-09',
    authorHandle: 'campus_pulse',
    content:
      'Library reading room stays open till 2 AM all week during end-sem prep. Free filter coffee at the North kiosk after 10 PM! #campus',
    minutesAgo: 620,
    likeHandles: ['iitg_dev', 'quant_daily', 'indie_builder', 'sys_notes'],
    repostHandles: ['iitg_dev', 'quant_daily'],
    views: 495,
  },
  {
    seedKey: 'seed-root-10',
    authorHandle: 'tech_wire',
    content:
      'Why fetch() + ReadableStream beats EventSource for authenticated SSE: you can send custom x-user-id headers without leaking tokens in query strings. #webdev #typescript',
    minutesAgo: 780,
    likeHandles: ['iitg_dev', 'sys_notes', 'indie_builder'],
    repostHandles: ['iitg_dev'],
    bookmarkHandles: ['iitg_dev', 'sys_notes'],
    views: 380,
  },
  {
    seedKey: 'seed-root-11',
    authorHandle: 'sys_notes',
    content:
      'Soft-delete tombstones should self-prune upward when their last child reply or quote reference disappears. Zero orphaned threads, zero permanent bloat. #architecture',
    minutesAgo: 960,
    likeHandles: ['iitg_dev', 'quant_daily'],
    views: 210,
  },
  {
    seedKey: 'seed-root-12',
    authorHandle: 'quant_daily',
    content:
      'Quick mental benchmark: ~4 chars per token is surprisingly reliable for bounding prompt context budgets in TypeScript without shipping a heavy tokenizer. #llm #algorithms',
    minutesAgo: 1200,
    likeHandles: ['sys_notes', 'tech_wire'],
    bookmarkHandles: ['sys_notes'],
    views: 274,
  },
  {
    seedKey: 'seed-root-13',
    authorHandle: 'iitg_dev',
    content:
      'Just shipped Zod .strict() on every API route so Mongo operator payloads like { "$ne": "" } get rejected at the door with HTTP 400. #security #typescript',
    minutesAgo: 1480,
    likeHandles: ['sys_notes', 'tech_wire', 'indie_builder'],
    repostHandles: ['sys_notes'],
    views: 318,
  },
  {
    seedKey: 'seed-root-14',
    authorHandle: 'campus_pulse',
    content:
      'New weekend reading thread: drop your favorite systems paper or postmortem below. Bonus points if it fits in a 280-char takeaway. #campus #sysdesign',
    minutesAgo: 2040,
    likeHandles: ['sys_notes', 'quant_daily'],
    views: 190,
  },

  // Deep 9+ turn branch with pre-seeded contextCheckpoint at turn 5
  {
    seedKey: 'seed-deep-00',
    authorHandle: 'iitg_dev',
    content:
      'Designing a resilient multi-LLM reply pipeline in Node + Redis. @grok where do naive SSE implementations break first under flaky mobile networks? #sysdesign #llm',
    minutesAgo: 900,
    likeHandles: ['sys_notes', 'quant_daily', 'tech_wire'],
    repostHandles: ['sys_notes'],
    bookmarkHandles: ['sys_notes'],
    views: 540,
  },
  {
    seedKey: 'seed-deep-01',
    authorHandle: 'grok',
    parentSeedKey: 'seed-deep-00',
    rootSeedKey: 'seed-deep-00',
    content:
      'Tying LLM generation directly to res.write() is the main failure point. If the client socket drops mid-stream, aborting wastes tokens and skips MongoDB persistence. Decouple generation onto an in-memory EventEmitter + short replay buffer.',
    minutesAgo: 898,
    likeHandles: ['iitg_dev', 'sys_notes'],
    views: 245,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Architecture & debugging cues routed to gemini',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 240,
      promptTokens: 80,
      completionTokens: 58,
      latencyMs: 690,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-02',
    authorHandle: 'sys_notes',
    parentSeedKey: 'seed-deep-01',
    rootSeedKey: 'seed-deep-00',
    content:
      'Agreed. And if a user opens PostDetail 3 seconds after posting, the replay buffer lets SSE catch up on already-generated chunks immediately without duplicating text.',
    minutesAgo: 890,
    likeHandles: ['iitg_dev'],
    views: 192,
  },
  {
    seedKey: 'seed-deep-03',
    authorHandle: 'iitg_dev',
    parentSeedKey: 'seed-deep-02',
    rootSeedKey: 'seed-deep-00',
    content:
      '@grok how long should we retain the replay buffer in memory after completion, and what happens if all providers fail?',
    minutesAgo: 882,
    views: 168,
  },
  {
    seedKey: 'seed-deep-04',
    authorHandle: 'grok',
    parentSeedKey: 'seed-deep-03',
    rootSeedKey: 'seed-deep-00',
    content:
      'Evict completed streams after 60s via setTimeout(...).unref(). If every provider fails, persist a lightweight failed reply doc (aiStatus: "failed") visible only to the trigger author with an in-place Retry endpoint.',
    minutesAgo: 880,
    likeHandles: ['iitg_dev', 'sys_notes'],
    views: 171,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning cues + (+3 branch continuity) routed to gemini',
      stickinessApplied: true,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 4,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 810,
      promptTokens: 215,
      completionTokens: 52,
      latencyMs: 610,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-05',
    authorHandle: 'quant_daily',
    parentSeedKey: 'seed-deep-04',
    rootSeedKey: 'seed-deep-00',
    content:
      'What about rate limits when a user retries or hits a cached prompt? Should cache hits burn the 10/min LLM quota?',
    minutesAgo: 870,
    likeHandles: ['iitg_dev'],
    views: 155,
    checkpointSummary: {
      throughDepth: 5,
      mode: 'llm',
      summary:
        '- Decouple LLM SSE generation from HTTP sockets using EventEmitter + 60s replay buffer.\n- Persist failed AI replies with aiStatus="failed" (trigger-author-only) for in-place retry.\n- Open question: separate prompt cache hits from the 10/min live LLM ZSET quota.',
    },
  },
  {
    seedKey: 'seed-deep-06',
    authorHandle: 'sys_notes',
    parentSeedKey: 'seed-deep-05',
    rootSeedKey: 'seed-deep-00',
    content:
      'Definitely check prompt cache BEFORE the 10/min LLM ZSET limiter, and track cache hits under a separate 20/min spam cap so cached replies stay fast.',
    minutesAgo: 860,
    likeHandles: ['quant_daily', 'iitg_dev'],
    views: 149,
  },
  {
    seedKey: 'seed-deep-06b',
    authorHandle: 'indie_builder',
    parentSeedKey: 'seed-deep-05',
    rootSeedKey: 'seed-deep-00',
    content:
      'Also make sure failed/fallback outputs are never written to the prompt cache — cache poisoning in demos is painful.',
    minutesAgo: 858,
    likeHandles: ['sys_notes', 'iitg_dev'],
    views: 132,
  },
  {
    seedKey: 'seed-deep-07',
    authorHandle: 'iitg_dev',
    parentSeedKey: 'seed-deep-06',
    rootSeedKey: 'seed-deep-00',
    content:
      'Good call! @groq summarize our final Redis key design in 2 sentences for the architecture note.',
    minutesAgo: 845,
    views: 140,
  },
  {
    seedKey: 'seed-deep-08',
    authorHandle: 'groq',
    parentSeedKey: 'seed-deep-07',
    rootSeedKey: 'seed-deep-00',
    content:
      'We pair a 10/min user ZSET + 30/min IP backstop for live LLM calls with a 20/min cache-hit ZSET, backed by 3-state circuit breakers (CLOSED/OPEN/HALF_OPEN with NX probe locks) and fail-open MongoDB fallbacks.',
    minutesAgo: 843,
    likeHandles: ['iitg_dev', 'sys_notes', 'quant_daily'],
    views: 158,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'groq',
      providerUsed: 'groq',
      modelUsed: 'llama-3.1-8b-instant',
      category: 'quick_qa',
      routingReason: 'Direct @groq concise summary with branch checkpoint',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'openrouter'],
      contextTurns: 3,
      siblingCount: 1,
      checkpointMode: 'llm',
      contextChars: 740,
      promptTokens: 195,
      completionTokens: 49,
      latencyMs: 185,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-09',
    authorHandle: 'iitg_dev',
    parentSeedKey: 'seed-deep-08',
    rootSeedKey: 'seed-deep-00',
    content:
      'Cleanest architecture we have written yet. Ready to wire up the rest of Stage 2+3 and Stage 4! #shipit',
    minutesAgo: 830,
    likeHandles: ['sys_notes', 'indie_builder'],
    views: 120,
  },
];

export async function runSeed(): Promise<void> {
  await connectDB();

  try {
    const [humanPasswordHash, aiPasswordHash] = await Promise.all([
      bcrypt.hash('password123', 10),
      bcrypt.hash(`ai-service-${Date.now()}`, 10),
    ]);

    const userMap = new Map<string, Types.ObjectId>();

    for (const def of [...AI_USERS, ...HUMAN_USERS]) {
      const doc = await UserModel.findOneAndUpdate(
        { handle: def.handle },
        {
          $set: {
            username: def.username,
            name: def.name,
            bio: def.bio,
            onboarded: true,
            isAI: def.isAI,
            ...(def.aiTag ? { aiTag: def.aiTag } : {}),
          },
          $setOnInsert: {
            passwordHash: def.isAI ? aiPasswordHash : humanPasswordHash,
            followers: [],
            following: [],
          },
        },
        { upsert: true, new: true, runValidators: true },
      );
      userMap.set(def.handle, doc._id);
    }

    for (const [followerHandle, targetHandles] of FOLLOW_PAIRS) {
      const followerId = userMap.get(followerHandle);
      if (!followerId) continue;
      const targetIds = targetHandles
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));

      if (targetIds.length === 0) continue;
      await UserModel.updateOne(
        { _id: followerId },
        { $addToSet: { following: { $each: targetIds } } },
      );
      await UserModel.updateMany(
        { _id: { $in: targetIds } },
        { $addToSet: { followers: followerId } },
      );
    }

    const baseNow = Date.now();
    const postMap = new Map<string, Types.ObjectId>();

    for (const def of SEED_POSTS) {
      const authorId = userMap.get(def.authorHandle);
      if (!authorId) {
        throw new Error(`Missing seeded user: ${def.authorHandle}`);
      }

      const parentPostId = def.parentSeedKey ? postMap.get(def.parentSeedKey) ?? null : null;
      const rootPostId = def.rootSeedKey ? postMap.get(def.rootSeedKey) ?? null : null;
      const repostOf = def.repostOfSeedKey ? postMap.get(def.repostOfSeedKey) ?? null : null;

      const parsed = parsePostText(def.content);
      const likes = (def.likeHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));
      const reposts = (def.repostHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));
      const bookmarks = (def.bookmarkHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));

      const createdAt = new Date(baseNow - def.minutesAgo * 60_000);

      const post = await PostModel.findOneAndUpdate(
        { seedKey: def.seedKey },
        {
          $set: {
            author: authorId,
            content: def.content,
            parentPostId,
            rootPostId,
            repostOf,
            hashtags: parsed.hashtags,
            mentions: parsed.mentions,
            ...(def.aiStatus ? { aiStatus: def.aiStatus } : {}),
            deletedAt: null,
          },
          $addToSet: {
            likes: { $each: likes },
            reposts: { $each: reposts },
            bookmarks: { $each: bookmarks },
          },
          $setOnInsert: {
            views: def.views ?? 40,
            repliesCount: 0,
            createdAt,
            updatedAt: createdAt,
          },
        },
        { upsert: true, new: true, runValidators: true, timestamps: false },
      );

      postMap.set(def.seedKey, post._id);

      if (def.checkpointSummary) {
        await PostModel.updateOne(
          { _id: post._id },
          {
            $set: {
              contextCheckpoint: {
                summary: def.checkpointSummary.summary,
                throughPostId: post._id,
                throughDepth: def.checkpointSummary.throughDepth,
                mode: def.checkpointSummary.mode,
                updatedAt: createdAt,
              },
            },
          },
        );
      }

      if (def.aiMeta) {
        const metaDoc = await AIMessageMetaModel.findOneAndUpdate(
          { post: post._id },
          {
            $set: {
              triggerTag: def.aiMeta.triggerTag,
              providerUsed: def.aiMeta.providerUsed,
              modelUsed: def.aiMeta.modelUsed,
              category: def.aiMeta.category,
              routingReason: def.aiMeta.routingReason,
              stickinessApplied: Boolean(def.aiMeta.stickinessApplied),
              fallbackUsed: Boolean(def.aiMeta.fallbackUsed),
              fallbackChain: def.aiMeta.fallbackChain ?? [],
              contextTurns: def.aiMeta.contextTurns,
              siblingCount: def.aiMeta.siblingCount,
              checkpointMode: def.aiMeta.checkpointMode,
              contextChars: def.aiMeta.contextChars,
              promptTokens: def.aiMeta.promptTokens,
              completionTokens: def.aiMeta.completionTokens,
              latencyMs: def.aiMeta.latencyMs,
              cacheHit: Boolean(def.aiMeta.cacheHit),
            },
          },
          { upsert: true, new: true, runValidators: true },
        );

        await PostModel.updateOne({ _id: post._id }, { $set: { aiMeta: metaDoc._id } });
      }
    }

    // Recompute exact repliesCount for all seeded posts
    const seededIds = Array.from(postMap.values());
    const childCounts = await PostModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          parentPostId: { $in: seededIds },
          deletedAt: null,
          aiStatus: { $ne: 'failed' },
        },
      },
      { $group: { _id: '$parentPostId', count: { $sum: 1 } } },
    ]);
    const childCountMap = new Map<string, number>();
    for (const row of childCounts) {
      childCountMap.set(String(row._id), row.count);
    }
    await Promise.all(
      seededIds.map((id) =>
        PostModel.updateOne(
          { _id: id },
          { $set: { repliesCount: childCountMap.get(String(id)) ?? 0 } },
        ),
      ),
    );

    // Seed sample notifications idempotently
    const iitgId = userMap.get('iitg_dev');
    const sysId = userMap.get('sys_notes');
    const grokId = userMap.get('grok');
    const groqId = userMap.get('groq');
    const deepRootId = postMap.get('seed-deep-00');
    const grokReplyId = postMap.get('seed-reply-04-grok');
    const groqReplyId = postMap.get('seed-reply-04-groq');

    const notificationDefs = [
      iitgId && sysId
        ? { recipient: iitgId, actor: sysId, type: 'follow' as const, post: null }
        : null,
      iitgId && grokId && grokReplyId
        ? { recipient: iitgId, actor: grokId, type: 'ai_reply' as const, post: grokReplyId }
        : null,
      iitgId && groqId && groqReplyId
        ? { recipient: iitgId, actor: groqId, type: 'ai_reply' as const, post: groqReplyId }
        : null,
      iitgId && sysId && deepRootId
        ? { recipient: iitgId, actor: sysId, type: 'like' as const, post: deepRootId }
        : null,
    ].filter((n): n is NonNullable<typeof n> => Boolean(n));

    for (const n of notificationDefs) {
      await NotificationModel.updateOne(
        { recipient: n.recipient, actor: n.actor, type: n.type, post: n.post },
        { $setOnInsert: { read: false } },
        { upsert: true },
      );
    }

    const [totalUsers, totalPosts, totalMeta, totalNotifications] = await Promise.all([
      UserModel.countDocuments(),
      PostModel.countDocuments(),
      AIMessageMetaModel.countDocuments(),
      NotificationModel.countDocuments(),
    ]);

    logger.info('[SEED]', 'Seed completed cleanly', {
      users: totalUsers,
      posts: totalPosts,
      aiMessageMetas: totalMeta,
      notifications: totalNotifications,
    });
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('[SEED]', err instanceof Error ? err.message : 'Seed failed');
      process.exit(1);
    });
}
