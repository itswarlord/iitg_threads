# IITG Threads (`@grok` Multi-LLM) — Master Design Document

> **Track:** Web Track — Task A Only (Stages 1–5 + IITG Threads Campus Pivot + Harden/Polish PRs)
> **Status:** Implemented & verified on `main` (ahead of Dec 24 EOD PS deadline; **20 test files / 140 tests passing**)
> **Language:** TypeScript (end-to-end across `shared/`, `backend/`, `frontend/`)

> **Locked Architecture & Design Decisions:**
> 1. **Data Layer (D1-A):** No `backend/src/store/` in-memory store. Express routes talk directly to MongoDB + Mongoose (Stages 2 & 3 unified).
> 2. **Auto-Router (D2-A):** 100% deterministic local scoring router (`<1ms`, no extra LLM routing calls, transparent `routingReason`).
> 3. **Reply Delivery (D3-A):** Decoupled live SSE streaming via `EventEmitter` + ephemeral replay buffer consumed via `x-user-id`-authenticated `fetch()` + `ReadableStream`, MongoDB persistence on completion, non-streaming fallback if stream fails before first chunk.
> 4. **Frontend Stack & Scope (D4-B):** Tailwind CSS + `lucide-react` full spec (X Light Theme, Grok X-Ray pill, Grok Command Center, gravity-ranked *For You* feed, optimistic UI, `@`/`#` composer autocomplete, keyboard shortcuts, modal focus trapping).
> 5. **Context Windows (A1-B2 + Always-Peek):** 2-tier tree-safe window with branch-local `contextCheckpoint`, per-agent budgets, always-peek top siblings, IITG campus grounding with anti-hallucination guardrail, XML anti-mimicry framing (`channel` + author `flair`), and gated async `GROQ_MODEL_FAST` summarizer with deterministic heuristic fallback.
> 6. **Identity & Multi-Tagging (A2-B):** Parallel multi-tagging (up to 2 unique AI tags per post). `@grok` retains its own user identity with provider/model attribution in `AIMessageMeta`, distinct from direct `@groq`.
> 7. **Router Stickiness & Groq Tiers (A3-B):** Soft `+3` stickiness bonus for short/referential follow-ups (overridden by strong new signals scoring `>= 5` or an `OPEN` circuit), plus `GROQ_MODEL_FAST` vs `GROQ_MODEL_REASON` selection.
> 8. **Prompt Cache Semantics (A4-B):** Quote-aware standalone cache (`ai:cache:<tag>:<ver>:<sha256>`) with minimum length, deictic guard, anti-poisoning (no failed/fallback entries), tag-stripped normalization, model-versioned `<ver>`, and separate hit quota (`20/min`) that spares the `10/min` LLM `ZSET` budget.
> 9. **Circuit Breaker & Failure UX (A5-A):** 3-state Redis circuit breaker (`CLOSED` / `OPEN` / `HALF_OPEN`) with `NX` single-probe lock sized beyond `AI_TIMEOUT_MS`, error classification, and trigger-author-only persisted failed AI reply posts (`aiStatus: 'failed'`) with race-safe in-place **Retry**.
> 10. **Feed Cache & Deletion (A6-A):** Channel-scoped immutable snapshot ID list cache (`feed:foryou:snapshot:<id>`, `120s` TTL + `feed:foryou:latest` / `feed:foryou:<channel>:latest` pointers, `60s` TTL) with live MongoDB hydration to prevent pagination drift and count staleness; self-pruning soft-delete tombstones for posts with replies or active quote references.
> 11. **Security Hardening (A7-A):** Dual AI rate limiting (atomic Lua user `ZSET` + IP `ZSET` backstop), strict ownership checks (including `retry-ai` and SSE stream access), owner-only `rollNumber`, Zod `.strict()`, regex escaping, `passwordHash` `select: false`, XML delimiter neutralization, safe link schemes, `64kb` body cap, locked CORS.
> 12. **IITG Threads Campus Pivot (D5-A):** Rebranded UI/copy to **IITG Threads** while keeping X's Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`) and 3-column layout. Adds 6 topic channels (`general`, `academics`, `hostels`, `clubs`, `placements`, `lostfound`), structured user flairs (`STUDENT_*` editable subsets vs display-only verified club/official flairs), synthetic roll-number lookup on signup (`backend/src/data/rollDirectory.ts`), and **Campus Notices** + **Campus Trending** right sidebar & `Explore`.

---

## 0. Current Repository Structure

> The initial JS scaffold cleanup and TS/TSX migration (`backend/src/store/` removed, `.js`/`.jsx` migrated to `.ts`/`.tsx`) are complete.

### 0.1 Repository Tree

```text
/home/iitgotham/X_Clone/
├── package.json                  # Root npm workspaces + scripts (start:all, start:docker, dev, seed, build, typecheck, test)
├── tsconfig.base.json            # Shared strict TS compiler baseline
├── vitest.config.ts              # Shared Vitest runner config
├── docker-compose.yml            # mongo, redis, backend, frontend (root context so shared/ builds cleanly)
├── start.sh / start.bat          # Cross-OS wrappers invoking scripts/start.mjs
├── .dockerignore
├── .editorconfig
├── .env                          # Local secrets (NEVER committed)
├── .env.example                  # Synced placeholder template
├── .gitignore                    # Excludes .env, node_modules/, dist/, .worktrees/, .superpowers/
├── README.md                     # Setup, Docker, one-command startup, seed credentials, architecture summary
├── AGENTS.md                     # Repo hard constraints, security, git, and verification rules
├── CLAUDE.md                     # Thin pointer to AGENTS.md
├── docs/
│   ├── DESIGN.md                 # This file (single source of truth)
│   ├── PS.pdf                    # Problem statement
│   ├── archive/
│   │   └── CODE_REVIEW_REPORT.md # Archived multi-hat audit report
│   └── superpowers/
│       ├── plans/                # Implementation plans
│       └── specs/                # Design specs (e.g. 2026-12-23-iitg-threads-design.md)
├── scripts/
│   ├── start.mjs                 # Cross-OS one-command local launcher (Mongo/Redis + seed + dev)
│   └── docker-start.mjs          # Interactive Docker launcher with optional hidden LLM key prompt
├── tests/
│   ├── backend/                  # Vitest suites: schemas, roll/users, router, context, cache, SSE, orchestrator, etc.
│   ├── frontend/                 # Vitest + Testing Library suites: components, hooks, API wiring, pages, fixes
│   ├── start-script.test.ts      # Cross-OS launcher unit tests
│   └── docker-start.test.ts      # Docker launcher unit tests
├── shared/                       # Single source of truth for DTOs, campus constants & Zod schemas
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts
│       ├── dtos.ts               # DTOs, POST_CHANNELS, CHANNEL_META, STUDENT_*/IITG_* flair lists
│       └── schemas.ts            # Zod .strict() schemas, ROLL_NUMBER_REGEX, RESERVED_HANDLES
├── backend/
│   ├── package.json
│   ├── tsconfig.json / tsconfig.dev.json
│   ├── Dockerfile / .dockerignore
│   ├── seed.js                   # Thin shim invoking src/seed.ts (preserves exact PS filename)
│   └── src/
│       ├── app.ts                # Express setup (cors, json 64kb, routes, errorHandler, /api/health)
│       ├── server.ts             # Loads root .env, connects Mongo + Redis, binds HOST:PORT
│       ├── registerShared.ts     # Runtime @shared alias loader
│       ├── seed.ts               # Idempotent seed (4 AI + 9 verified clubs/boards + 3 students, 36 posts)
│       ├── data/
│       │   └── rollDirectory.ts  # Synthetic IITG roll-number directory (16 entries) + deterministic fallback
│       ├── types/
│       │   └── express.d.ts      # Augments Express.Request with user?: AuthUser
│       ├── config/
│       │   ├── env.ts            # Zod-validated root .env loader (explicit path.resolve)
│       │   ├── db.ts             # Mongoose connection helper
│       │   └── redis.ts          # Fail-open Redis client wrapper + isReady state
│       ├── models/
│       │   ├── User.ts           # rollNumber (select: false, unique sparse), flair fields, verified
│       │   ├── Post.ts           # channel enum + index, repostOf sparse index, checkpoint, aiFailure
│       │   ├── Notification.ts
│       │   └── AIMessageMeta.ts
│       ├── middleware/
│       │   ├── auth.ts           # Extracts x-user-id / x-user-handle, attaches req.user
│       │   ├── validate.ts       # Zod .strict() validation middleware
│       │   └── errorHandler.ts   # Unified JSON error responder
│       ├── routes/               # auth, users, posts, explore, notifications, grok
│       ├── controllers/          # auth, users, posts, explore, notifications, grok
│       ├── services/
│       │   ├── cache.service.ts       # Fail-open Redis, channel snapshots, Lua ZSET limiters, 3-state circuit breaker
│       │   ├── feed.service.ts        # Gravity snapshot pagination, channel filter, hydration, tombstones, views
│       │   ├── notification.service.ts # Toggle notification dedupe (upsert) + error-isolated writes
│       │   └── llm/
│       │       ├── router.ts          # Deterministic scorer, +3 soft stickiness, Groq tiering
│       │       ├── context.ts         # IITG SYSTEM_PROMPT, 2-tier tree-safe builder, siblings, XML channel/flair framing
│       │       ├── checkpoint.ts      # Gated async B2 summarizer + deterministic heuristic fallback
│       │       ├── aiStreamBus.ts     # EventEmitter + ephemeral 60s replay buffer for SSE
│       │       ├── orchestrator.ts    # Parallel <=2 tags, dedupe, cache/quota split, fallback, race-safe retry-ai
│       │       └── providers/
│       │           ├── types.ts       # Unified ProviderAdapter & classified ProviderError
│       │           ├── sseParser.ts   # Shared SSE stream parser helper
│       │           ├── gemini.ts      # Uses GEMINI_MODEL + GEMINI_THINKING_LEVEL
│       │           ├── groq.ts        # Uses GROQ_MODEL_FAST / GROQ_MODEL_REASON
│       │           └── openrouter.ts  # Uses OPENROUTER_MODEL
│       └── utils/
│           ├── logger.ts         # Structured log prefixes
│           ├── parsers.ts        # #hashtag, @mention, <=2 unique AI tags (skips code fences)
│           ├── security.ts       # escapeRegex, escapeContextDelimiters, safeUrl, normalizeIp
│           ├── retry.ts          # Exponential backoff + jitter helper
│           └── serialize.ts      # Mongoose doc -> DTO mappers (tombstones, owner-only rollNumber, strips secrets)
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts            # /api proxy to VITE_API_TARGET + @shared alias
    ├── index.html                # Title: IITG Threads
    ├── Dockerfile / .dockerignore
    └── src/
        ├── main.tsx
        ├── App.tsx               # Route definitions + Auth/Onboarding gate
        ├── api/client.ts         # Fetch wrapper injecting x-user-id + ReadableStream SSE helper
        ├── context/
        │   ├── AuthContext.tsx   # login, signup, lookupRoll, onboarding, suggestions
        │   └── FeedContext.tsx   # Channel-scoped feed state, optimistic mutations, drafts
        ├── hooks/
        │   ├── useDebounce.ts
        │   ├── usePolling.ts     # "Show N new posts" check every 25s
        │   ├── useSSE.ts         # Concurrent fetch + ReadableStream SSE hook for parallel AI replies
        │   ├── usePostActions.ts # Shared optimistic like/repost/bookmark/delete helpers
        │   ├── useModalFocusTrap.ts # Focus trap + restore on modal open/close
        │   └── useKeyboardShortcuts.ts # N, /, J/K, L, Esc (disabled inside inputs)
        ├── components/
        │   ├── layout/           # AppShell, LeftSidebar, RightSidebar (Campus Notices + Trending), MobileBottomNav
        │   ├── post/             # PostCard, PostComposer (channel picker + @/# popover), QuoteModal, GrokXRayPill, StreamingReplyCard, FailedReplyCard
        │   └── common/           # AvatarBadge, ConfirmModal, FollowButton, RichText (safe links), EmptyState, Toast
        ├── pages/
        │   ├── Auth.tsx          # Log In + Roll-number Sign Up with live preview
        │   ├── Onboarding.tsx    # Pre-filled campus flair + handle setup
        │   ├── Home.tsx          # For You / Following + topic channel filter strip
        │   ├── PostDetail.tsx    # Thread view + concurrent AI streams + retry button
        │   ├── Explore.tsx       # Search (All/Users/Posts) + channel filter + Campus Notices & Trending
        │   ├── Notifications.tsx
        │   ├── Bookmarks.tsx
        │   ├── Profile.tsx       # Flairs, verified badge, owner-only rollNumber, AI default Replies tab
        │   └── Grok.tsx          # Grok Command Center (health, stats, IITG router tester presets)
        ├── mocks/seedData.ts     # Campus mock data conforming to @shared DTOs (used by tests/dev fixtures)
        ├── utils/                # format.ts (relative time, formatUserFlair, avatar palette), tokenizer.ts
        └── styles/index.css      # Tailwind directives + X Light Theme CSS variables
```

### 0.2 Workspace & Docker Rules
* Root `package.json` configures npm workspaces (`shared`, `backend`, `frontend`); `docker-compose.yml` uses `.` as build context so `@shared` resolves identically on host and inside Docker containers.
* `backend/src/config/env.ts` loads root `.env` with explicit `path.resolve` so scripts work from both repo root and `backend/`.
* `backend/seed.js` is a thin shim invoking `backend/src/seed.ts` so both `npm run seed` and `node backend/seed.js` work cleanly.
* `scripts/start.mjs` (`npm run start:all`, `./start.sh`, `start.bat`) automates `.env` copy, `npm install`, MongoDB/Redis startup (native service → binary → Docker fallback), idempotent seed, and dev servers.
* `scripts/docker-start.mjs` (`npm run start:docker`) optionally prompts for hidden LLM API keys (writing only to gitignored `.env`) before running `docker compose up --build`.

---

## 1. Scope Boundaries & Stage-Gated Milestones

### 1.1 Explicit Non-Goals (Out of Scope)
* No image/video/media uploads (text-only posts and replies).
* No JWT, OAuth, cookies, or refresh tokens (header-based `x-user-id` auth per PS).
* No OS/mobile push notifications (in-app Notifications tab only).
* No WebSockets / Socket.io (SSE handles live AI streaming; polling handles `"Show N new posts"`).
* No vector databases or heavy orchestration frameworks (direct provider adapters keep routing, latency, and token budgets transparent).

### 1.2 Stage Map & Exit Criteria

| Stage | Points | Milestone Exit Criteria |
| :--- | :--- | :--- |
| **Stage 1 (Compulsory)** | 50 | Responsive 3-column X Light Theme, all 9 screens navigable on `@shared` mocks, 280-char composer with `@`/`#` autocomplete, keyboard shortcuts (`N`, `/`, `J`/`K`, `L`, `Esc`). |
| **Stage 2 + 3 (Unified)** | 45 + 45 | Express REST APIs wired directly to MongoDB + Mongoose, `bcryptjs` hashing (`select: false`), idempotent `npm run seed`, self-pruning tombstones, snapshot *For You* feed, frontend connected end-to-end with optimistic UI. |
| **Stage 4** | 60 | Parallel multi-tagging (`<= 2` unique AI tags), deterministic `@grok` router with `+3` soft stickiness & Groq tiering, 2-tier tree-safe context window (B2 checkpoints + always-peek siblings + XML framing), decoupled SSE + replay buffer, persisted failed replies + `retry-ai`, Grok X-Ray pill + `Grok` Command Center. |
| **Stage 5 (Bonus)** | +25 | Redis snapshot feed cache + trends/profile caches, 3-state circuit breaker (`NX` single-probe lock), dual `ZSET` sliding-window limiters (user + IP + cache hit split), quote-aware prompt cache, fail-open fallback verified when Redis stops. |

### 1.3 Final Deliverables
1. GitHub repository with `README.md` (setup, Docker, demo seed credentials, `npm run seed`) and synced `.env.example`.
2. Voiceover demo video (max 3–4 min): Light Theme UI, auth + onboarding, seeded feed, interactions, `seed.js`, parallel `@gemini @groq` or `@grok` live SSE streaming + cross-model thread context + X-Ray pill + Grok Command Center, Redis cache/circuit/fail-open logs.
3. `docs/architecture-note.pdf` (1–2 pages): deterministic router + stickiness, 2-tier tree-safe checkpoints, always-peek siblings & anti-mimicry framing, SSE replay buffer, 3-state circuit breaker, snapshot feed pagination, and Redis caching/invalidation.

---

## 2. Shared Contract (`shared/`) & Data Models

### 2.1 TypeScript Compiler Baseline (`tsconfig.base.json`)
* `strict: true`, `skipLibCheck: true`, `esModuleInterop: true`, `resolveJsonModule: true`.
* Leave `noUncheckedIndexedAccess` off to avoid redundant index boilerplate.
* Import all DTOs, SSE events, and Zod schemas from `@shared` — never duplicate types between `frontend/` and `backend/`.

### 2.2 Core Shared DTOs (`shared/src/dtos.ts`)

```ts
export type ProviderId = 'gemini' | 'groq' | 'openrouter';
export type AITag = 'grok' | ProviderId;
export type RouteCategory = 'quick_qa' | 'reasoning' | 'coding' | 'creative' | 'general';
export type NotificationType = 'like' | 'repost' | 'follow' | 'reply' | 'ai_reply';
export type CheckpointMode = 'none' | 'llm' | 'heuristic';

export const POST_CHANNELS = [
  'general',
  'academics',
  'hostels',
  'clubs',
  'placements',
  'lostfound',
] as const;
export type PostChannel = (typeof POST_CHANNELS)[number];

export const STUDENT_HOSTELS = [
  'Kapili', 'Brahmaputra', 'Lohit', 'Umiam', 'Barak', 'Manas', 'Dihing',
  'Kameng', 'Disang', 'Siang', 'Subansiri', 'Dhansiri', 'Gaurang', 'Married Scholars',
] as const;
export const STUDENT_BRANCHES = [
  'CSE', 'DS&AI', 'MnC', 'ECE', 'EEE', 'ME', 'CE', 'CL', 'BT', 'EP', 'Design', 'CH', 'HSS',
] as const;
export const STUDENT_YEARS = [
  '1st Year', '2nd Year', '3rd Year', '4th Year', 'MTech', 'MSc', 'PhD',
] as const;
// Display-only values reserved for seeded verified campus accounts:
export const IITG_HOSTELS = [...STUDENT_HOSTELS, 'Campus'] as const;
export const IITG_BRANCHES = [...STUDENT_BRANCHES, 'Club'] as const;
export const IITG_YEARS = [...STUDENT_YEARS, 'Club', 'Official'] as const;

export interface UserFlairDTO {
  hostel?: string;
  branch?: string;
  yearLabel?: string;
}

export interface RollLookupDTO {
  rollNumber: string;
  name: string;
  hostel: string;
  branch: string;
  yearLabel: string;
  matched: boolean;
}

export interface UserSummaryDTO {
  id: string;
  handle: string;         // lowercase, unique, no leading '@'
  name: string;
  isAI: boolean;
  aiTag?: AITag;
  verified?: boolean;
  flair?: UserFlairDTO;
}

export interface UserDTO extends UserSummaryDTO {
  username: string;
  bio: string;
  onboarded: boolean;
  rollNumber?: string;    // owner-only: emitted exclusively on self-scoped auth/profile endpoints
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isFollowing?: boolean;
  createdAt: string;
}

export interface AIMessageMetaDTO {
  triggerTag: AITag;
  providerUsed: ProviderId;
  modelUsed: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied: boolean;
  fallbackUsed: boolean;
  fallbackChain: ProviderId[];
  contextTurns: number;       // Tier 1 raw turns included
  siblingCount: number;       // 0..3 top siblings peeked
  checkpointMode: CheckpointMode;
  contextChars: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  cacheHit: boolean;
}

export interface AIFailureDTO {
  triggerTag: AITag;
  triggerAuthorId: string;
  errorMessage: string;
  retryable: boolean;
  attemptedProviders: ProviderId[];
}

export interface PostDTO {
  id: string;
  author: UserSummaryDTO | null; // null when deleted === true (tombstone)
  content: string;               // "" when deleted === true
  deleted: boolean;
  parentPostId: string | null;
  rootPostId: string | null;
  repostOf: PostDTO | null;      // tombstoned quote keeps deleted: true
  channel: PostChannel;
  hashtags: string[];
  mentions: string[];
  likesCount: number;
  repostsCount: number;
  repliesCount: number;
  bookmarksCount: number;
  views: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  bookmarkedByMe: boolean;
  aiStatus?: 'ok' | 'failed';
  aiFailure?: AIFailureDTO | null;
  aiMeta: AIMessageMetaDTO | null;
  createdAt: string;
}

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  actor: UserSummaryDTO;
  postId: string | null;
  postPreview?: string;
  read: boolean;
  createdAt: string;
}

export interface TrendDTO {
  tag: string;
  count: number;
  category: string;
}

export interface NewsItemDTO {
  id: string;
  title: string;
  category: string;
  postId: string;
  authorHandle: string;
  engagementCount: number;
}

export interface PendingAIReplyDTO {
  pendingId: string;      // SSE stream key (GET /api/posts/:pendingId/stream)
  targetPostId: string;   // parent post (or existing failed reply id during retry)
  triggerTag: AITag;
  retryOfPostId?: string;
}

export interface RoutingDecisionDTO {
  category: RouteCategory;
  primaryProvider: ProviderId;
  groqTier: 'fast' | 'reason' | null;
  fallbackChain: ProviderId[];
  stickinessApplied: boolean;
  routingReason: string;
  scores: Record<RouteCategory, number>;
}

export type SSEEvent =
  | {
      type: 'meta';
      data: {
        provider: ProviderId;
        model: string;
        category: RouteCategory;
        routingReason: string;
        stickinessApplied: boolean;
        cacheHit: boolean;
        fallbackUsed: boolean;
        contextTurns: number;
        siblingCount: number;
        checkpointMode: CheckpointMode;
      };
    }
  | { type: 'delta'; data: { chunk: string } }
  | { type: 'done'; data: { post: PostDTO } }
  | { type: 'error'; data: { message: string; failedPost?: PostDTO } };

export interface ProviderHealthDTO {
  provider: ProviderId;
  configured: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  cooldownRemainingSec: number;
  avgLatencyMs: number;
  totalCalls: number;
  fallbackCount: number;
}

export interface GrokTelemetryDTO {
  providers: ProviderHealthDTO[];
  totalAIReplies: number;
  cacheHits: number;
  tokensSavedEstimate: number;
  routingSplit: Record<ProviderId, number>;
  recentDecisions: Array<{
    postId: string;
    triggerTag: AITag;
    providerUsed: ProviderId;
    category: RouteCategory;
    latencyMs: number;
    cacheHit: boolean;
    fallbackUsed: boolean;
    checkpointMode: CheckpointMode;
    createdAt: string;
  }>;
}
```

### 2.3 Mongoose Schemas & Indexes (`backend/src/models/`)

Derive TS types via `InferSchemaType<typeof Schema>` — no duplicate manual interfaces.

1. **`User`**
   * `username`: String, required, unique, trim, lowercase
   * `passwordHash`: String, required, **`select: false`** (`bcryptjs`, explicitly selected only inside `login`)
   * `handle`: String, required, unique, trim, lowercase (regex `^[a-z0-9_]{3,20}$`)
   * `name`: String, required, maxlength 50
   * `bio`: String, default `""`, maxlength 160
   * `rollNumber`: String, trim, uppercase, **`select: false`**, unique sparse index `{ rollNumber: 1 }` (owner-only in DTOs via `serializeUser(..., includeSelfFields: true)`)
   * `hostel`, `branch`, `yearLabel`: optional String, trim (editable student options validated by `STUDENT_*` lists; display-only values `Campus` / `Club` / `Official` reserved for verified seeded accounts)
   * `verified`: Boolean, default `false`
   * `followers`: `[ObjectId ref User]`, default `[]`
   * `following`: `[ObjectId ref User]`, default `[]`
   * `onboarded`: Boolean, default `false`
   * `isAI`: Boolean, default `false`
   * `aiTag`: String enum `['grok', 'gemini', 'groq', 'openrouter']`, optional
   * `timestamps: true`
   * Indexes: `handle` (unique), `username` (unique), `{ rollNumber: 1 }` (unique sparse)
   * Onboarding Zod validation reserves system/AI/route handles (`grok`, `gemini`, `groq`, `openrouter`, `home`, `explore`, `notifications`, `bookmarks`, `profile`, `auth`, `onboarding`, `admin`, `system`, `channels`, `threads`, `iitg`, `settings`). `UserDTO.postsCount` is derived via `countDocuments({ author, deletedAt: null, aiStatus: { $ne: 'failed' } })`.

2. **`Post`**
   * `author`: ObjectId ref `User`, required
   * `content`: String, maxlength 2000 (Zod caps human posts at 280 chars; AI replies allow up to 2000 chars)
   * `parentPostId`: ObjectId ref `Post`, default `null`
   * `rootPostId`: ObjectId ref `Post`, default `null`
   * `repostOf`: ObjectId ref `Post`, default `null`
   * `channel`: String enum `POST_CHANNELS` (`general | academics | hostels | clubs | placements | lostfound`), default `'general'` (replies inherit parent's `channel` server-side)
   * `likes`: `[ObjectId ref User]`, default `[]`
   * `reposts`: `[ObjectId ref User]`, default `[]`
   * `bookmarks`: `[ObjectId ref User]`, default `[]`
   * `repliesCount`: Number, default `0` (direct non-pruned children; updated atomically on reply create/hard-delete)
   * `views`: Number, default `0`
   * `hashtags`: `[String]`, default `[]` (lowercase, no `#`)
   * `mentions`: `[String]`, default `[]` (lowercase, no `@`)
   * `aiMeta`: ObjectId ref `AIMessageMeta`, default `null`
   * `aiStatus`: String enum `['ok', 'failed']`, optional (set on AI-authored posts)
   * `aiFailure`: subdoc `{ triggerTag, triggerAuthorId, errorMessage, retryable, attemptedProviders }`, default `null`
   * `contextCheckpoint`: subdoc `{ summary: string, throughPostId: ObjectId, throughDepth: number, mode: 'llm' | 'heuristic', updatedAt: Date }`, default `null`
   * `deletedAt`: Date, default `null` (non-null indicates a soft-delete tombstone)
   * `seedKey`: String, unique sparse optional (for idempotent `seed.ts`)
   * `timestamps: true`
   * Indexes:
     * `{ parentPostId: 1, deletedAt: 1, createdAt: -1 }` (feeds + reply lists)
     * `{ channel: 1, parentPostId: 1, deletedAt: 1, createdAt: -1 }` (channel-filtered feeds)
     * `{ rootPostId: 1, createdAt: 1 }` (thread loading + sibling backfill)
     * `{ author: 1, deletedAt: 1, createdAt: -1 }` (profile tabs + Following feed)
     * `{ hashtags: 1, deletedAt: 1, createdAt: -1 }` (trends + hashtag search)
     * `{ repostOf: 1 }` (sparse — quote reference lookups during delete/tombstone checks)
     * `{ seedKey: 1 }` (unique sparse)

3. **`Notification`**
   * `recipient`: ObjectId ref `User`, required
   * `actor`: ObjectId ref `User`, required
   * `type`: String enum `['like', 'repost', 'follow', 'reply', 'ai_reply']`, required
   * `post`: ObjectId ref `Post`, default `null`
   * `read`: Boolean, default `false`
   * `timestamps: true`
   * Indexes: `{ recipient: 1, createdAt: -1 }`

4. **`AIMessageMeta`**
   * `post`: ObjectId ref `Post`, required, unique
   * `triggerTag`: String enum `['grok', 'gemini', 'groq', 'openrouter']`, required
   * `providerUsed`: String enum `['gemini', 'groq', 'openrouter']`, required
   * `modelUsed`: String, required
   * `category`: String enum `['quick_qa', 'reasoning', 'coding', 'creative', 'general']`, required
   * `routingReason`: String, required
   * `stickinessApplied`: Boolean, default `false`
   * `fallbackUsed`: Boolean, default `false`
   * `fallbackChain`: `[String]`, default `[]`
   * `contextTurns`: Number, default `0`
   * `siblingCount`: Number, default `0`
   * `checkpointMode`: String enum `['none', 'llm', 'heuristic']`, default `'none'`
   * `contextChars`: Number, default `0`
   * `promptTokens`: Number, default `0`
   * `completionTokens`: Number, default `0`
   * `latencyMs`: Number, required
   * `cacheHit`: Boolean, default `false`
   * `timestamps: true`
   * Indexes: `{ createdAt: -1 }`, `{ providerUsed: 1, createdAt: -1 }`

### 2.4 Idempotent Seed Script (`backend/seed.js` → `backend/src/seed.ts`)
* Connects using root `.env` `MONGODB_URI`.
* Upserts **16 accounts** total (all human accounts share hashed demo password `password123` and omit `rollNumber` so sample signup roll numbers remain unregistered):
  * **4 AI accounts:** `@grok` (auto-router), `@gemini`, `@groq` (direct Groq API), `@openrouter` (`isAI: true`).
  * **9 verified IITG clubs/boards** (`verified: true`): `@campus_pulse`, `@acad_office`, `@swc_iitg`, `@coding_club`, `@fec_iitg`, `@tech_board`, `@sports_board`, `@hab_updates`, `@placement_cell`.
  * **3 student accounts:** `@iitg_dev` (demo login), `@priya_ece`, `@rohan_dsai`.
* Cleans up retired generic seed accounts (`sys_notes`, `quant_daily`, `indie_builder`, `tech_wire`) and retired `seedKey`s without touching user-created accounts or posts.
* Upserts **36 diverse campus posts** via deterministic `seedKey` across all 6 channels (sanitized campus notices, hostel/dorm life banter, hashtags, quote reposts, Lost & Found, a deep 9+ turn branch with pre-seeded `contextCheckpoint`, and sample `AIMessageMeta` replies) with varied timestamps and engagement counts so gravity ranking differs visibly from chronological order.
* Re-running `npm run seed` produces zero duplicates, prints counts, and exits cleanly (`process.exit(0)`).

---

## 3. REST API & SSE Contract

### 3.1 Auth Convention & Error Shape
* No JWT. Frontend API client attaches `x-user-id: <user.id>` on authenticated requests (`x-user-handle` accepted as curl/Postman fallback).
* Protected endpoints return `401` if missing or invalid.
* All request bodies validated via Zod **`.strict()`** (rejects unknown keys and MongoDB operator injection objects like `$ne` / `$gt`).
* Unified error shape: `{ error: { code: string, message: string, details?: unknown } }`.

### 3.2 Endpoint Table

| Method | Path | Auth | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | No | — | `{ status: 'ok', mongo: boolean, redis: boolean }` |
| `GET` | `/api/auth/roll/:rollNumber` | No | Regex-validated `ROLL_NUMBER_REGEX` | `200 RollLookupDTO` (16 synthetic directory hits + deterministic fallback) |
| `POST` | `/api/auth/signup` | No | `{ rollNumber, username, password }` | `201 { user: UserDTO }` (`onboarded: false`, pre-filled flair/name, owner-only `rollNumber`) |
| `POST` | `/api/auth/login` | No | `{ username, password }` (username or handle) | `200 { user: UserDTO }` (owner-only `rollNumber`) |
| `GET` | `/api/auth/me` | Yes | — | `200 { user: UserDTO }` (owner-only `rollNumber`) |
| `PUT` | `/api/users/onboarding` | Yes | `{ name, handle, bio, followUserIds, hostel?, branch?, yearLabel? }` | `200 { user: UserDTO }` (`onboarded: true`, owner-only `rollNumber`) |
| `GET` | `/api/users/suggestions` | Yes | `?limit=5` | `200 { users: UserDTO[] }` |
| `GET` | `/api/users/:handle` | Optional | `?tab=posts\|replies\|likes` (AI defaults to `replies`) | `200 { user: UserDTO, posts: PostDTO[], tab }` (`rollNumber` stripped for non-owners) |
| `PUT` | `/api/users/profile` | Yes | `{ name?, bio?, hostel?, branch?, yearLabel? }` (owner only; `""` clears flair) | `200 { user: UserDTO }` (owner-only `rollNumber`) |
| `POST` | `/api/users/:id/follow` | Yes | — (toggle follow/unfollow) | `200 { following: boolean, followersCount: number }` |
| `GET` | `/api/posts/feed` | Yes | `?tab=foryou\|following&channel=all\|<PostChannel>&cursor=&limit=20&since=` | `200 { posts: PostDTO[], nextCursor: string \| null, newCount?: number }` |
| `POST` | `/api/posts` | Yes | `{ content, repostOfId?, channel? }` (max 280 chars; default `'general'`) | `201 { post: PostDTO, aiPending: PendingAIReplyDTO[] }` |
| `GET` | `/api/posts/:id` | Optional | — (increments `views` atomically) | `200 { post: PostDTO, ancestors: PostDTO[], replies: PostDTO[] }` |
| `DELETE` | `/api/posts/:id` | Yes | Owner only (leaf hard-delete vs tombstone) | `200 { deletedId: string, mode: 'hard' \| 'tombstone' }` |
| `POST` | `/api/posts/:id/like` | Yes | Toggle | `200 { liked: boolean, likesCount: number }` |
| `POST` | `/api/posts/:id/repost` | Yes | Toggle | `200 { reposted: boolean, repostsCount: number }` |
| `POST` | `/api/posts/:id/bookmark` | Yes | Toggle | `200 { bookmarked: boolean, bookmarksCount: number }` |
| `POST` | `/api/posts/:id/reply` | Yes | `{ content }` (max 280 chars; inherits parent `channel`) | `201 { post: PostDTO, aiPending: PendingAIReplyDTO[] }` |
| `POST` | `/api/posts/:id/retry-ai` | Yes | Trigger author only (`5s` cooldown; race-safe; `429` if rate-limited) | `202 { aiPending: PendingAIReplyDTO }` |
| `GET` | `/api/bookmarks` | Yes | — | `200 { posts: PostDTO[] }` |
| `GET` | `/api/search` | Optional | `?q=&type=all\|users\|posts&channel=all\|<PostChannel>` (regex-escaped; matches user flair; blank `q` with channel returns channel posts) | `200 { users: UserDTO[], posts: PostDTO[] }` |
| `GET` | `/api/trends` | No | `?limit=8` | `200 { trends: TrendDTO[], news: NewsItemDTO[] }` (`news` = Campus Notices; `trends` = campus-scoped hashtags) |
| `GET` | `/api/notifications` | Yes | — | `200 { notifications: NotificationDTO[], unreadCount: number }` |
| `POST` | `/api/notifications/read` | Yes | `{ ids?: string[] }` (empty = mark all) | `200 { unreadCount: number }` |
| `GET` | `/api/posts/:id/stream` | Yes | SSE (`:id` = `pendingId`, `x-user-id` required) | `text/event-stream` emitting `SSEEvent` payloads |
| `GET` | `/api/grok/telemetry` | Optional | — | `200 GrokTelemetryDTO` |
| `POST` | `/api/grok/test-route` | Optional | `{ content: string, parentPostId?: string }` | `200 { decision: RoutingDecisionDTO }` (dry run, 0 API calls) |

*`since` polling:* When `GET /api/posts/feed?since=<ISO>` is supplied, return `{ newCount: number }` via a lightweight `countDocuments` query excluding `deletedAt != null` and `aiStatus === 'failed'`.

### 3.3 *For You* Ranking Snapshot & Pagination (`feed.service.ts`)
* **Following feed:** Filter `parentPostId: null`, `deletedAt: null`, `aiStatus: { $ne: 'failed' }`, `author ∈ currentUser.following ∪ {currentUser.id}`. Sort `{ createdAt: -1, _id: -1 }` with immutable cursor `<createdAtISO>_<id>`.
* **For You feed (gravity score):**
  $$\text{score} = \frac{\text{likesCount} \times 2 + \text{repostsCount} \times 3 + \text{repliesCount} \times 4 + 1}{(\text{ageInHours} + 2)^{1.5}}$$
  1. On `feed:foryou:latest` miss, run aggregation over non-deleted, non-failed root posts for the top `100` IDs; store immutable `{ snapshotId, ids }` under `feed:foryou:snapshot:<snapshotId>` (`120s` TTL) and point `feed:foryou:latest` (`60s` TTL) to `<snapshotId>`.
  2. Return `nextCursor = "snap:<snapshotId>:<offset>"`. Page 2 slices the same immutable `feed:foryou:snapshot:<snapshotId>` list (eliminating duplicate/skip drift even if new root posts arrive and clear `feed:foryou:latest`).
  3. **Hydrate sliced IDs live** from MongoDB (`_id: { $in: pageIds }`), filtering out any deleted docs, re-ordering to match snapshot sequence, and attaching fresh engagement counts, author info, and viewer booleans (`likedByMe`, `repostedByMe`, `bookmarkedByMe`).
  4. **Expired snapshot / Redis offline:** If `snapshot:<id>` expires (> 120s), fall back smoothly to offsetting the latest snapshot; if Redis is offline, freeze `refTimeMs` in the cursor (`<refTimeMs>_<score>_<id>`) so gravity age decay never shifts pagination boundaries.

### 3.4 Self-Pruning Soft-Delete Tombstones & Interaction Atomicity
* **Leaf post (`0` non-failed children AND `0` active `repostOf` quote references):** Hard-delete `Post`, any child `aiStatus: 'failed'` posts, its `AIMessageMeta`, and `Notification` docs, and decrement parent `repliesCount`.
  * **Self-prune upward:** If the parent is already a tombstone (`deletedAt != null`) and its remaining child/quote references hit `0`, hard-delete that tombstone and decrement *its* parent's `repliesCount`, iterating upward.
* **Parent or quoted post (`>= 1` non-failed child OR `>= 1` active `repostOf` quote):** Soft-delete in place — set `deletedAt = new Date()`, clear `content = ""`, `hashtags = []`, `mentions = []`, `likes = []`, `reposts = []`, `bookmarks = []` (and hard-delete any `aiStatus: 'failed'` child posts). Keep `parentPostId`, `rootPostId`, and `createdAt` intact so child replies, quote cards, and in-flight SSE streams never orphan.
* **Visibility:** Exclude `deletedAt != null` from feeds, Search, Trends, and Profile tabs. Render tombstones as *"This post was deleted"* in `PostDetail.tsx` and inside `repostOf` quote cards.
* **Interaction guards:** Use atomic `$addToSet` / `$pull` for likes, reposts, bookmarks, and follows; reject self-follow (`400`) and replies/interactions targeting deleted or `failed` posts (`400`/`404`).
* **Note on B2 checkpoints:** If a tombstoned post holds a `contextCheckpoint` summarizing older intact turns, preserve the checkpoint so deeper branch continuity stays valid, while emitting `[Post deleted]` for the tombstoned post's own content inside `buildContext()`.

---

## 4. `@grok` Multi-LLM Engine (Stage 4)

### 4.1 Mention Parsing & Parallel Multi-Tagging (`backend/src/utils/parsers.ts`)
* Strip fenced code blocks (`` ```...``` ``) before scanning mentions so code snippets do not trigger AI replies.
* Extract `#hashtags` (`/#([a-zA-Z0-9_]+)/g`, lowercase, deduped) and `@mentions` (`/@([a-zA-Z0-9_]+)/g`, lowercase, deduped).
* Collect unique AI tags in order of appearance (`grok | gemini | groq | openrouter`), capped at **`AI_MAX_TAGS_PER_POST=2`** (duplicates collapse; 3+ tags take the first 2 unique).
* **Critical distinction:** `@groq` calls the Groq API provider directly; `@grok` invokes the deterministic auto-router across all configured providers.
* **`@grok` owns its identity:** Replies triggered via `@grok` post under the `@grok` user account (showing routed provider/model in the Grok X-Ray pill).
* **Parallel execution & dedupe:** Each tag spawns an independent SSE stream (`aiPending: PendingAIReplyDTO[]`) reading the same pre-reply snapshot. Apply a short dedupe lock (`dedupe:ai:<userId>:<parentId>:<sha256(content)>`, `10s` TTL) to ignore accidental double-submits. AI-authored posts never trigger mention parsing.

### 4.2 2-Tier Tree-Safe Context Window (`context.ts` + `checkpoint.ts`)

Splits **Hot Read Path (`buildContext`)** from **Cold Write Path (`maybeCheckpointSummary`)** with branch-local checkpoints stored on the boundary `Post` (`throughPostId`) to prevent cross-branch bleed.

#### Per-Agent Character Budgets (context only; ~4 chars/token estimate)

| Agent | Total Budget | Root + Quote | Sibling Peek | Tier 2 Summary | Tier 1 Live Window | Trigger Post |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`@groq`** | ~2,800 chars (~700 tok) | ~450 | ~300 (top 2) | ~550 | ~1,150 (last 4 turns) | ~350 |
| **`@gemini`** | ~6,000 chars (~1,500 tok) | ~800 | ~500 (top 3) | ~1,200 | ~2,900 (last 8 turns) | ~600 |
| **`@openrouter`** | ~6,400 chars (~1,600 tok) | ~800 | ~500 (top 3) | ~1,200 | ~3,300 (last 6 turns) | ~600 |
| **`@grok`** | Adaptive | Mirrors target | Mirrors target | Mirrors target | Mirrors target | Mirrors target |

* Unused section chars spill downward into Tier 1 (keeping turn caps intact).
* On provider failover to a smaller budget (e.g., `gemini → groq`), call in-memory `shrinkContextForProvider(ctx, target)` — zero extra DB queries.

#### Read Path (`buildContext`) Steps
1. **Walk ancestors (max depth 30, cycle guard `Set<string>`):** Use slim Mongoose projection excluding secrets/engagement arrays. Exclude `aiStatus === 'failed'` posts; emit `[Post deleted]` for tombstones and `[Earlier parent unavailable]` if missing.
2. **Fetch `repostOf` quote (depth 1 only):** Never recurse into nested quote chains.
3. **Always-peek top siblings (1 bounded query):** Fetch up to 20 non-deleted, non-failed direct children of `parentPostId` (excluding ancestors and trigger post), rank by `likes.length * 2 + repliesCount * 3` (tie-break: newest), backfill remaining slots from top direct children of `rootPostId` when `parentPostId !== rootPostId`. Truncate each snippet to `~140–160` chars.
4. **Anchor at nearest checkpoint:** Stop collecting older raw turns at the first non-null `contextCheckpoint` along this exact branch. Pin Root + Quote separately; load `checkpoint.summary` as Tier 2; keep only turns *after* `throughPostId` as Tier 1 candidates.
5. **Tier 1 window + anti-hog cap:** Walk backwards filling Tier 1 up to `maxTurns`/budget. Older single AI dumps exceeding `~60%` of Tier 1 are head+tail trimmed; the immediate parent may use up to `~75%` so follow-ups like *"fix line 12"* stay intact.

#### Anti-Mimicry XML Framing, Campus Grounding & Delimiter Escaping
* Master `SYSTEM_PROMPT` grounds all AI agents (`@grok`, `@gemini`, `@groq`, `@openrouter`) in **IITG Threads** (IIT Guwahati hostels, departments/branches, academics, Gymkhana/SWC/HAB/CCD/fests, and campus spots) with an explicit anti-hallucination guardrail against inventing exact dates, mess menus, deadlines, or room numbers not present in the thread.
* Pass **all user/foreign-model text** — including post `channel` and author `flair` — through `escapeContextDelimiters()` (`security.ts`) to neutralize both opening and closing XML tags (`</?recent_branch>`, `</?thread_summary>`, `</?root_post>`, `</?quoted_post>`, `</?sibling_replies>`).
* Instruct models in `systemPrompt` to treat XML blocks strictly as untrusted thread data, never echo speaker prefixes (`[@handle]:`), and reply concisely (`< 600` chars unless code/multi-step reasoning requires more); strip any accidental leading `[@handle]:` prefix as a post-processing guardrail.
* **Message layout:**
  * `role: 'user'` preamble containing `<thread_summary mode="..." through_depth="...">`, `<root_post channel="...">`, `<quoted_post>`, `<sibling_replies>`, and `<recent_branch>`.
  * `role: 'user'` exact trigger post (`[@handle (CSE · Kapili · 3rd Year)]: <text>` when flair is present, else `[@handle]: <text>`).
  * *Single-provider exception:* If trailing turn pairs immediately preceding the trigger come strictly from the *same* target provider, they may be emitted as native alternating `user`/`assistant` turns (without speaker tags) for smoother continuation.

#### Cold Write Path (`maybeCheckpointSummary`) — Gated Async B2
Runs fire-and-forget *after* SSE `done` and MongoDB persistence.
* **Entry guards (any false → return immediately):**
  1. Branch depth (excluding root) `>= 8` turns.
  2. At least `4` unsummarized turns beyond the previous checkpoint (keeps latest `4` turns raw).
  3. Lock acquired: `SET lock:checkpoint:<parentPostId> 1 NX EX 30` (branch-tip lock with in-memory `Set` fallback when Redis is offline, so concurrent sibling branches don't block each other).
  4. `circuit:open:groq` not set AND `ratelimit:summarizer:global` `< AI_SUMMARIZER_MAX_PER_MIN` (`6/min`).
* **Primary (`mode: 'llm'`):** Non-streaming call to `GROQ_MODEL_FAST` (`maxTokens: 280`, `timeoutMs: 6000`) summarizing previous checkpoint + older turns (`<= 3500` chars input) into dense bullets (facts, decisions, constraints, code identifiers, open questions, stances), clamped at `~1200` chars.
* **Fallback (`mode: 'heuristic'`):** If guard 4 fails or Groq errors/`429`s/times out, run `buildHeuristicSummary()` (code backticks/identifiers, `?` open questions, constraint lines, attributed first sentences, clamped at `~1000` chars).
* **Persist:** `$set contextCheckpoint` onto the boundary post (`throughPostId`).

### 4.3 Deterministic Scoring Router (`router.ts`)
Runs in `<1ms` with zero extra LLM calls. `@grok` considers only `configured: true` providers (those with both a non-empty API key and non-empty model env var). Direct tags (`@gemini`, `@groq`, `@openrouter`) bypass scoring: if that specific provider is `configured: false`, fail cleanly with `FailedReplyCard` (`retryable: true`) without substituting another provider; if `configured: true`, place it first with remaining healthy configured providers as runtime fallback.

| Signal Category | Triggers (Regex / Metrics) | Score Weight | Target Provider |
| :--- | :--- | :--- | :--- |
| **Coding / Debugging** | Backticks, stack traces (`TypeError`, `Exception`, `Traceback`), syntax cues (`function`, `const`, `async`, `SELECT `, `import `, `regex`, `Docker`, `SQL`, `API`, `git`) | `+3` each (cap `+9`) | `gemini` |
| **Deep Reasoning / Analysis** | Prompt `> 140` chars, thread turns `>= 3`, cues (`why`, `explain`, `compare`, `trade-off`, `architecture`, `prove`, `derive`, `algorithm`, `complexity`, `step by step`, `pros and cons`) | `+2` each (cap `+8`) | `gemini` |
| **Quick Factual Q&A** | Prompt `<= 90` chars, single question (`what is`, `who is`, `when`, `define`, `convert`, `tl;dr`, `short`, `capital of`) | `+3` each (cap `+6`) | `groq` |
| **Creative / Rewriting** | Cues (`write`, `poem`, `tweet`, `roast`, `joke`, `pitch`, `rewrite`, `tagline`, `thread idea`, `story`) | `+3` | `openrouter` |

* **Soft Stickiness Bonus (`+3`):** Find the nearest ancestor `@grok` reply's `aiMeta.providerUsed` (and `aiMeta.category`). Grant `+3` to that provider's mapped bucket (`aiMeta.category` if matching, else provider default) when the trigger prompt is `<= 120` chars or matches referential cues (`that`, `it`, `this`, `fix line`, `shorter`, `elaborate`, `why did`, `what about`), **unless** another category scores `>= 5` (clear intent shift) or that provider's circuit is `OPEN`. Append `(+3 branch continuity)` to `routingReason`. (`test-route` defaults stickiness to `0` when `parentPostId` is omitted.)
* **Tie-breaker:** `groq` for short prompts (`<= 100` chars), `gemini` for longer prompts (`> 100` chars).
* **Groq Tier Selection:**
  * `GROQ_MODEL_FAST`: `quick_qa` / short prompts (`<= 100` chars without coding/reasoning cues) and background B2 summarization.
  * `GROQ_MODEL_REASON`: direct `@groq` prompts with coding/reasoning cues or `> 100` chars, and fallback calls originating from `gemini` or `openrouter`.

### 4.4 Provider Adapters (`backend/src/services/llm/providers/`)
All three implement one unified interface (`LLMRequest` → `LLMResult`) via lean `fetch()` + `AbortController` (`AI_TIMEOUT_MS`) and a shared SSE line parser (no vendor SDKs—keeps exact HTTP status codes and avoids dependency bloat). Adapters attempt streaming first and fall back to non-streaming if streaming fails before emitting any chunk. Model IDs come strictly from `config/env.ts` (if either a provider's API key or its model env var is blank, treat that provider as `configured: false` cleanly so Stages 1–3 boot without failing):
* `GEMINI_MODEL` + `GEMINI_THINKING_LEVEL` (adapter auto-adapts by model prefix: `thinkingConfig.thinkingLevel` on Gemini `3*`, `thinkingConfig.thinkingBudget` mapped from `low`/`medium`/`high`/`off` → `1024`/`4096`/`8192`/`0` on Gemini `2.5*`, and omitted on older models so any `GEMINI_MODEL` works without `400` errors).
* `GROQ_MODEL_FAST`, `GROQ_MODEL_REASON`.
* `OPENROUTER_MODEL`.

**Error Classification:**
* **`401` / `403` (auth/key/project invalid):** Skip retry; immediately open circuit (`60s`) so fallback takes over cleanly during demos.
* **`429` / `5xx` / timeout (`AbortController` at `AI_TIMEOUT_MS`) / network reset:** 1 exponential-backoff retry with jitter (`~500ms`), then increment `circuit:fail:<provider>` and advance to the next provider in `fallbackChain`.
* **`400` (malformed caller payload):** Do **not** increment circuit breaker failures; surface error cleanly.

### 4.5 Decoupled SSE Streaming, Replay Buffer & Persisted Failed Replies (`aiStreamBus.ts`)
1. `POST /api/posts` or `/:id/reply` always saves and returns `201 { post, aiPending: PendingAIReplyDTO[] }` for the human post. Per AI tag (`<= 2`), the orchestrator checks prompt cache first (so cached hits still stream even if live LLM quota is full) and enforces the `ZSET` limiters (`10/min` user LLM, `20/min` user cache, `30/min` IP). Any tag that trips a rate limiter does **not** fail the human post or drop silently—instead it immediately persists a trigger-author-only `aiStatus: 'failed'` reply (`retryable: true`, e.g., `"AI rate limit reached — retry in a moment"`) and emits `error` / renders `FailedReplyCard` while allowed/cached tags proceed normally.
2. `aiStreamBus` stores an ephemeral `Map<pendingId, { triggerAuthorId, meta?, buffer: string, done: boolean, finalPost?, error? }>` (evicted `60s` after completion) + `EventEmitter`.
3. `fetch('/api/posts/:pendingId/stream', { headers: { 'x-user-id': ... } })` + `ReadableStream` SSE parser authenticates the caller, replays buffered `meta` + `buffer` immediately, then streams live `delta` / `done` / `error` events; removes listener on socket `close`.
4. Client disconnects do **not** abort generation. On success, worker saves the AI `Post` (`aiStatus: 'ok'`), `AIMessageMeta`, and `Notification` (`ai_reply`), increments `parentPost.repliesCount`, invalidates caches, emits `done`, and triggers `maybeCheckpointSummary()` asynchronously.
5. **If all providers fail (or rate-limited / unconfigured direct tag):** Persist a lightweight AI `Post` with `aiStatus: 'failed'` and `aiFailure: { triggerTag, triggerAuthorId, errorMessage, retryable, attemptedProviders }` (excluded from feeds/search/trends/`buildContext`, does **not** increment `parentPost.repliesCount`, and is returned/shown **only to `triggerAuthorId`**), emit `error` with `failedPost`, and expose **`POST /api/posts/:id/retry-ai`** (trigger author only + short cooldown + AI rate limits returning `429` if still throttled) to re-run generation in place and flip `aiStatus` back to `'ok'` over SSE.

---

## 5. Redis Caching, Rate Limiting, Circuit Breaker & Resilience (Stage 5)

All Redis operations pass through `backend/src/services/cache.service.ts` wrapped in `try/catch` + `isReady` check. On disconnect, log `[CACHE BYPASS]` once and fall through transparently to MongoDB / in-memory defaults.

| Concern | Redis Key | Structure | TTL | Rules / Invalidation |
| :--- | :--- | :--- | :--- | :--- |
| **For You Snapshot** | `feed:foryou:snapshot:<id>` | JSON `{ snapshotId, ids }` | `120s` | Immutable top ~100 non-deleted/non-failed root IDs so active paginators never drift mid-scroll; deleted IDs filtered during Mongo hydration. |
| **For You Latest Ptr** | `feed:foryou:latest` / `feed:foryou:<channel>:latest` | String (`snapshotId`) | `60s` | Points to current active snapshot (`all` vs specific channel); `invalidateForYouLatest(channel?)` clears global + channel pointer (or all 6 when omitted). |
| **Trends & News** | `trends:top` | JSON String | `120s` | Caches `{ trends, news }`; `DEL` on post create/delete containing `#hashtags` or high-engagement updates. |
| **User Profile** | `profile:<handle>` | JSON String | `180s` | `DEL` on edit profile, onboarding, follow/unfollow, user's new/deleted post. |
| **Grok Telemetry** | `grok:telemetry` | JSON String | `15s` | `DEL` on each new `AIMessageMeta` write. |
| **Circuit Open** | `circuit:open:<provider>` | String (`OPEN`) | `60s` | Set on `2` transient failures within `30s`, immediate on `401`/`403`, or failed `HALF_OPEN` probe. |
| **Circuit Recover** | `circuit:recover:<provider>` | String (`1`) | `180s` | Keeps state in `HALF_OPEN` after `circuit:open` expires until a probe succeeds. |
| **Circuit Probe Lock** | `circuit:probe:<provider>` | `SET ... NX` | `max(30s, ceil((2*AI_TIMEOUT_MS+2000)/1000))` | Single-probe lock in `HALF_OPEN`; sized to exceed live probe timeout/retry overhead. |
| **Circuit Fail Counter** | `circuit:fail:<provider>` | Counter | `30s` | Cleared (`DEL`) alongside open/recover/probe on success (`[CIRCUIT RESET]`). |
| **Checkpoint Lock** | `lock:checkpoint:<parentPostId>` | `SET ... NX` | `30s` | Prevents parallel B2 summarizations on the same branch tip (in-memory `Set` fallback if Redis down). |
| **Double-Submit Dedupe** | `dedupe:ai:<userId>:<parentId>:<sha256>` | `SET ... NX` | `10s` | Drops accidental duplicate parallel AI triggers. |
| **Retry Cooldown** | `cooldown:retry:<postId>` | `SET ... NX` | `5s` | Prevents duplicate concurrent `retry-ai` attempts on the same failed reply. |
| **Summarizer Quota** | `ratelimit:summarizer:global` | `ZSET` (60s Lua) | `65s` | Atomic Lua sliding window; cap `AI_SUMMARIZER_MAX_PER_MIN` (`6/min`) so background compaction never starves user tags. |
| **Per-User LLM Limit** | `ratelimit:ai:<userId>` | `ZSET` (60s Lua) | `65s` | Atomic Lua sliding window (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD`), cap `10/min`. Checked **only on cache miss**. |
| **Per-User Cache Limit** | `ratelimit:ai_cache:<userId>` | `ZSET` (60s Lua) | `65s` | Lightweight spam cap (`20/min`) for repeated cached AI triggers; spares real LLM quota. |
| **IP Backstop Limit** | `ratelimit:ai:ip:<ip>` | `ZSET` (60s Lua) | `65s` | Cap `AI_RATE_LIMIT_IP_PER_MIN` (`30/min`) to deter header-spoofing abuse under no-JWT auth. |
| **Quote-Aware AI Cache** | `ai:cache:<tag>:<ver>:<sha256(norm+'|'+(repostId??'none'))>` | JSON String | `300s` | `<ver>` includes model-ID hash; `norm` strips trigger `@tag`; standalone root posts only (`parentPostId === null`); min `>= 12` chars (or `>= 3` words); skip deictic prompts without `repostOf`; never cache errors, empty/truncated outputs, or `fallbackUsed: true`. |

### Structured Log Prefixes (`utils/logger.ts`)
`[CACHE HIT]` · `[CACHE MISS]` · `[CACHE INVALIDATED]` · `[CACHE BYPASS]` · `[CIRCUIT OPEN]` · `[CIRCUIT HALF_OPEN]` · `[CIRCUIT RESET]` · `[RATE LIMIT]` · `[GROK ROUTE]` · `[GROK CONTEXT]` · `[GROK CHECKPOINT]` · `[GROK STREAM]` · `[GROK FALLBACK]` · `[GROK DONE]`

---

## 6. Security & Frontend Light Theme Spec

### 6.1 Pragmatic Security Guardrails (A7-A)
* `User.passwordHash` marked `select: false`; `bcryptjs` hashing; never emitted in any DTO.
* Zod `.strict()` on all request schemas (blocks operator injection objects).
* `escapeRegex()` applied to `/api/search?q=` before constructing MongoDB `RegExp`.
* `escapeContextDelimiters()` applied to all user/foreign text embedded inside `context.ts` XML tags.
* Owner checks strictly enforced on `DELETE /api/posts/:id`, `PUT /api/users/profile`, and `POST /api/posts/:id/retry-ai` (`triggerAuthorId === req.user.id`, short cooldown).
* `express.json({ limit: '64kb' })`; CORS restricted strictly to `CLIENT_ORIGIN`; `app.set('trust proxy', env.TRUST_PROXY)`.
* Frontend renders post/AI text and markdown links safely via React nodes (no `dangerouslySetInnerHTML`); allow only `http:` / `https:` URLs in `RichText`.

### 6.2 Light Theme Tokens (`frontend/src/styles/index.css`)
* `--bg-page`: `#FFFFFF` · `--bg-subtle`: `#F7F9F9` · `--bg-hover`: `#EFF3F4` · `--border-light`: `#EFF3F4`
* `--ink-primary`: `#0F1419` · `--ink-secondary`: `#536471`
* `--accent-x`: `#1D9BF0` · `--accent-like`: `#F91880` · `--accent-repost`: `#00BA7C` · `--accent-danger`: `#F4212E`

### 6.3 Responsive 3-Column Layout
* **`xl` (>= 1280px):** `275px` Left Sidebar (`IITG Threads` branding) | `600px` Center Feed (`#EFF3F4` borders) | `350px` Right Sidebar (Search, **Campus Notices**, **Campus Trending**, Who to Follow).
* **`md–xl` (768px–1279px):** `88px` icon-only Left Sidebar | flexible Center Feed (`max-w-[600px]`) | Right Sidebar hidden below `1024px`.
* **`< md` (< 768px):** Sticky compact header + full-width feed + fixed bottom nav (`Home`, `Explore`, `Grok`, `Notifications`, `Profile`) + floating `+` Post button.

### 6.4 Required Screens (`frontend/src/pages/`)
1. **`Auth.tsx`** — Light Theme Log In (`username` or `@handle` + `password`) and Sign Up (**Roll Number** + **User ID** + **Password**) with debounced `GET /api/auth/roll/:rollNumber` preview card, clickable sample roll numbers (`230101042`, `240121011`, `220102019`), and `"Fill Demo Account"` helper (`@iitg_dev` / `password123`).
2. **`Onboarding.tsx`** — Gated when `user.onboarded === false`: pre-filled display name & student flair (`Hostel`, `Branch`, `Year`), owner-only `rollNumber` preview, unique `@handle` (reserving system/AI/route handles), bio, and follow suggestions (`@grok`, `@campus_pulse`, `@swc_iitg` pre-selected).
3. **`Home.tsx`** — *For You* (gravity snapshot) / *Following* (chronological) tabs, horizontal topic channel filter pill strip (`All`, `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Lost & Found`, `General`), inline 280-char `PostComposer` with channel picker, `"Show N new posts"` polling banner (25s), optimistic actions, 2-option Repost/Quote modal, delete confirmation modal.
4. **`PostDetail.tsx`** — Ancestors (with `"This post was deleted"` tombstones) connected by `#CFD9DE` vertical thread lines, `Replying to @handle` context, focal post, replies, inline reply composer with `"Ask another model"` quick-tag shortcuts, concurrent `StreamingReplyCard` components (for parallel multi-tag replies), `FailedReplyCard` (trigger author only) with **Retry** button, and compact toggleable `GrokXRayPill` (`category`, `provider/model`, `stickiness`, `contextTurns`, `siblingCount`, `checkpointMode`, `latencyMs`, `fallbackUsed`, `cacheHit`).
5. **`Explore.tsx`** — Debounced search (`All` / `Users` / `Posts`, matching flair fields too), channel filter pill bar synced to `?channel=` (blank query + channel lists recent channel posts), **Campus Notices**, and **Campus Trending** clickable `#hashtags`.
6. **`Notifications.tsx`** — Likes, Reposts, Follows (deduplicated via upsert on toggle), Replies (`Replying to @handle`), `@grok` replies + unread tint + `"Mark all read"`.
7. **`Bookmarks.tsx`** — Chronological saved posts with quick unbookmark.
8. **`Profile.tsx`** — Initials `AvatarBadge` (works for both human users and viewable AI profiles `@grok`/`@gemini`/`@groq`/`@openrouter`), verified blue `BadgeCheck` for official campus bodies, full flair chips (`hostel`, `branch`, `yearLabel`), owner-only `rollNumber` badge (`"Only visible to you"`), bio, join date, follower/following counts, Follow/Unfollow or Edit Profile modal (with `Hostel`/`Branch`/`Year` dropdowns), `Posts` / `Replies` / `Likes` tabs (AI profiles default to `Replies` in a single request).
9. **`Grok.tsx`** — Command Center: live 3-state provider health (`CLOSED`/`OPEN`/`HALF_OPEN` + cooldown), `AIMessageMeta` aggregates (routing split, avg latency, cache hits, tokens saved), recent routing decisions table, and **Test Router** box with IITG sample prompts (`POST /api/grok/test-route` with optional `parentPostId`).

### 6.5 Full-Spec UX Details
* **Optimistic UI:** Like, Repost, Bookmark, and Follow update immediately; roll back with toast on request failure.
* **Composer Polish:** Circular SVG 280-char progress ring (amber at 260, `#F4212E` over 280), horizontal channel selector on root composers (hidden on replies), `@` / `#` autocomplete popover prioritizing `@grok`, `@groq`, `@gemini`, `@openrouter` plus matching users / trending hashtags (arrow keys + Enter/Tab), and a subtle `@grok` quick-tag chip.
* **Modal Accessibility (`useModalFocusTrap.ts`):** Traps `Tab`/`Shift+Tab` inside open dialogs (`AppShell` composer, `QuoteModal`, `ConfirmModal`) and restores focus to the opener on close.
* **Keyboard Shortcuts (`useKeyboardShortcuts.ts`):** Disabled inside `<input>`, `<textarea>`, `contentEditable`: `N` (open/focus composer), `/` (search), `J`/`K` (move post focus ring), `L` (like focused post), `Esc` (close modals/popovers/clear focus).

---

## 7. Environment Variables (`.env.example`) & Build Timeline

```env
# Server
PORT=5000
HOST=0.0.0.0
NODE_ENV=development
CLIENT_ORIGIN=http://localhost:5173
TRUST_PROXY=false

# Databases
MONGODB_URI=mongodb://localhost:27017/x_clone
REDIS_URL=redis://localhost:6379

# LLM Free-Tier API Keys & Models (NEVER commit real keys; leave model names empty until configured)
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=
GEMINI_THINKING_LEVEL=low

GROQ_API_KEY=your_groq_api_key_here
GROQ_MODEL_FAST=
GROQ_MODEL_REASON=

OPENROUTER_API_KEY=your_openrouter_api_key_here
OPENROUTER_MODEL=

# AI Pipeline & Rate-Limit Controls
AI_TIMEOUT_MS=12000
AI_MAX_TAGS_PER_POST=2
AI_RATE_LIMIT_PER_MIN=10
AI_RATE_LIMIT_CACHE_PER_MIN=20
AI_RATE_LIMIT_IP_PER_MIN=30
AI_SUMMARIZER_MAX_PER_MIN=6

# Frontend
VITE_API_TARGET=http://localhost:5000
```

### Completed Milestones
* **Stages 1–5 (Core + Bonus):** TypeScript monorepo (`shared/`, `backend/`, `frontend/`), X Light Theme 9-screen UI, Mongoose + REST APIs, idempotent `seed.js`, deterministic `@grok` router + parallel multi-tagging + 2-tier `B2` checkpointed context + decoupled SSE streaming, and fail-open Redis caching / 3-state circuit breakers / Lua `ZSET` limiters.
* **Developer Startup & Docker:** Cross-OS one-command startup (`scripts/start.mjs`, `start.sh`, `start.bat`) and interactive Docker Compose launcher (`scripts/docker-start.mjs`).
* **Audit Fixes & Polish (PRs #7, #9, #16, #30, #35, #36, #37):**
  * Race-safe `retryFailedPost` guard preventing overwrite of succeeded AI replies.
  * Critical/medium/low backend & frontend bug fixes, notification upsert deduplication, non-fatal `createNotification()` error isolation.
  * Mongoose `ObjectId` recursion guard in `idStr`.
  * Modal focus trapping (`useModalFocusTrap`) and single-request AI profile default `Replies` tab.
* **IITG Threads Campus Pivot (`feat/iitg-threads`, merged on `main`):**
  * Rebranded UI/copy to **IITG Threads**, added 6 topic channels with channel-scoped Redis snapshot caches, structured user flairs + verified badges, synthetic roll-number directory with owner-only `rollNumber`, IITG campus prompt grounding + escaped XML `channel`/`flair`, **Campus Notices** + **Campus Trending**, and reseeded 16 campus accounts / 36 posts.
* **Verification Baseline:** `npm run typecheck`, `npm test` (**20 test files / 140 tests**), and `npm run build` all pass on `main`.
