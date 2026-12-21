# X Clone (`@grok` Multi-LLM) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete Web Track Task A text-only X Clone with `@grok` multi-LLM auto-routing, live SSE streaming, 2-tier tree-safe context windows, and fail-open Redis caching/circuit breakers across a 2-day execution plan.

**Architecture:** End-to-end TypeScript npm workspace (`shared/`, `backend/`, `frontend/`) wired directly to MongoDB + Mongoose (no in-memory store), lean `fetch()` LLM adapters (`gemini`, `groq`, `openrouter`), decoupled `EventEmitter` + replay-buffer SSE consumed via `fetch()` + `ReadableStream`, and fail-open Redis snapshots, `ZSET` limiters, and 3-state circuit breakers.

**Tech Stack:** TypeScript, React 19, Vite, Tailwind CSS, `lucide-react`, React Router v7, Node.js, Express 4, MongoDB + Mongoose 8, Redis 4, Zod, `bcryptjs`, Vitest, Testing Library, Docker Compose.

**Spec:** [docs/DESIGN.md](../../DESIGN.md)

## Global Constraints

- Web Track, Task A only: text-only posts (280 chars human, up to 2000 chars AI), no media uploads, no JWT/OAuth/cookies (`x-user-id` / `x-user-handle` headers only), no OS push notifications, no WebSockets.
- X Light Theme strictly (`#FFFFFF`, `#F7F9F9`, `#EFF3F4`, `#0F1419`, `#536471`, `#1D9BF0`, `#F91880`, `#00BA7C`, `#F4212E`), no dark-mode toggle.
- `@grok` (deterministic auto-router) and `@groq` (direct Groq API) remain distinct; max `AI_MAX_TAGS_PER_POST=2` unique AI tags per post.
- All model IDs (`GEMINI_MODEL`, `GROQ_MODEL_FAST`, `GROQ_MODEL_REASON`, `OPENROUTER_MODEL`) stay blank in `.env.example`; providers with blank key or blank model are `configured: false`.
- `backend/seed.js` remains callable via `npm run seed` and `node backend/seed.js` (idempotent: 4 AI + 6 human users, 24+ posts).
- Unified DB name `x_clone`; Zod `.strict()` on all bodies; `User.passwordHash` `select: false`; `escapeRegex()` on search; `escapeContextDelimiters()` on XML context blocks; safe `http:`/`https:` links only.
- Never commit `.env`, `AGENTS.md`, `CLAUDE.md`, `node_modules/`, or `dist/`.

## Review Focus

- **Parallel multi-tag SSE races:** Posting `@gemini @groq` where one tag hits prompt cache before `/stream` subscribes and the second fails or streams slowly must replay `meta` + chunks independently per `pendingId` without dropping events (pinned in Task 8).
- **Pagination during concurrent writes/deletes:** New root posts must clear `feed:foryou:latest` without invalidating active `feed:foryou:snapshot:<id>` cursors, deleted posts must be filtered on hydration, and Redis-offline `refTimeMs` cursors must not drift (pinned in Tasks 5 & 9).
- **Tombstones with quotes and failed AI replies:** Deleting a post with 0 replies but 1+ `repostOf` quotes must create a tombstone; deleting a post with `aiStatus: 'failed'` children must hard-delete the failed children instead of creating a tombstone (pinned in Task 5).
- **XML breakout & speaker mimicry:** User text containing `</recent_branch><thread_summary>` or `[@grok]:` must be escaped inside prompt blocks and any echoed `[@handle]:` prefix stripped from AI output (pinned in Tasks 4 & 7).
- **Blank env / Redis offline / Gemini model-family mismatch:** Server must boot cleanly with empty model env vars and Redis stopped; unconfigured direct tags must produce `FailedReplyCard` (`retryable: true`), and `gemini.ts` must adapt `GEMINI_THINKING_LEVEL` by model prefix (pinned in Tasks 4, 8, & 9).

---

### Task 1: Workspace Cleanup, npm Workspaces, Docker Root Setup & `@shared` Contract

**Files:**
- Delete: `backend/src/store/.gitkeep` (remove `backend/src/store/`), `backend/src/app.js`, `backend/src/server.js`, `frontend/src/App.jsx`, `frontend/src/main.jsx`, `frontend/vite.config.js`, `frontend/src/pages/PostDetail.jsx`
- Create: `tsconfig.base.json`, `vitest.config.ts`, `shared/package.json`, `shared/tsconfig.json`, `shared/src/dtos.ts`, `shared/src/schemas.ts`, `shared/src/index.ts`, `backend/tsconfig.json`, `backend/src/app.ts`, `backend/src/server.ts`, `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/src/main.tsx`, `frontend/src/App.tsx`, `tests/backend/shared-schemas.test.ts`
- Modify: `package.json`, `backend/package.json`, `frontend/package.json`, `backend/seed.js`, `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `.env.example`, `.gitignore`, `frontend/index.html`

**Interfaces:**
- Produces (`@shared`): `ProviderId`, `AITag`, `RouteCategory`, `NotificationType`, `CheckpointMode`, `UserSummaryDTO`, `UserDTO`, `AIMessageMetaDTO`, `AIFailureDTO`, `PostDTO`, `NotificationDTO`, `TrendDTO`, `NewsItemDTO`, `PendingAIReplyDTO`, `RoutingDecisionDTO`, `SSEEvent`, `ProviderHealthDTO`, `GrokTelemetryDTO`; Zod schemas `signupSchema`, `loginSchema`, `onboardingSchema`, `updateProfileSchema`, `createPostSchema`, `createReplySchema`, `markNotificationsReadSchema`, `testRouteSchema`, `RESERVED_HANDLES`.

- [ ] **Step 1: Create feature branch and untrack agent files**

Run:
```bash
git checkout -b feat/x-clone-mvp
git rm --cached AGENTS.md CLAUDE.md
rm -rf backend/src/store
```
Verify: `git status -s` shows `D AGENTS.md`, `D CLAUDE.md` staged while local files remain on disk.

- [ ] **Step 2: Write failing shared-schema validation test**

Create `tests/backend/shared-schemas.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { createPostSchema, onboardingSchema, signupSchema } from '@shared';

describe('@shared Zod schemas', () => {
  it('rejects unknown keys via .strict() and Mongo operators', () => {
    expect(signupSchema.safeParse({ username: 'alice', password: 'secret12', extra: 1 }).success).toBe(false);
    expect(createPostSchema.safeParse({ content: { $ne: '' } }).success).toBe(false);
  });

  it('rejects reserved handles and >280 char human posts', () => {
    expect(
      onboardingSchema.safeParse({ name: 'Grok', handle: 'grok', bio: '', followUserIds: [] }).success,
    ).toBe(false);
    expect(
      onboardingSchema.safeParse({ name: 'Explore', handle: 'explore', bio: '', followUserIds: [] }).success,
    ).toBe(false);
    expect(createPostSchema.safeParse({ content: 'a'.repeat(281) }).success).toBe(false);
    expect(createPostSchema.safeParse({ content: 'Hello @grok' }).success).toBe(true);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/backend/shared-schemas.test.ts`
Expected: FAIL because `vitest` and `@shared` are not configured yet.

- [ ] **Step 4: Configure npm workspaces, TS baseline, `.env.example`, Docker root context, and starter TS migrations**

1. Update root `package.json` with `"workspaces": ["shared", "backend", "frontend"]` and scripts `"dev"`, `"seed"`, `"build"`, `"typecheck"`, `"test": "vitest run"`; add `typescript`, `vitest`, `tsx` at root/workspace devDeps and `zod` in `shared/package.json`.
2. Create `tsconfig.base.json`, `shared/tsconfig.json`, `backend/tsconfig.json`, `frontend/tsconfig.json`, and `vitest.config.ts` mapping `@shared` to `./shared/src/index.ts`.
3. Update `docker-compose.yml` (`build: context: .`, `dockerfile: backend/Dockerfile` and `frontend/Dockerfile`, mount `./shared:/app/shared`, `MONGODB_URI: mongodb://mongo:27017/x_clone`), `backend/Dockerfile`, `frontend/Dockerfile`, `.gitignore` (dedupe `user-data/`), and `.env.example` (`x_clone`, blank `GEMINI_MODEL=`, `GROQ_MODEL_FAST=`, `GROQ_MODEL_REASON=`, `OPENROUTER_MODEL=`).
4. Implement `shared/src/dtos.ts` (all DTO interfaces from Spec §2.2 + `NewsItemDTO`), `shared/src/schemas.ts` (`.strict()` Zod schemas + `RESERVED_HANDLES = new Set(['grok','gemini','groq','openrouter','home','explore','notifications','bookmarks','profile','auth','onboarding','admin','system'])`, password min 6, handle regex `^[a-z0-9_]{3,20}$`), and `shared/src/index.ts`.
5. Migrate `backend/src/app.js` → `app.ts`, `backend/src/server.js` → `server.ts`, `frontend/vite.config.js` → `vite.config.ts` (with `@shared` alias), `frontend/src/main.jsx` → `main.tsx`, `frontend/src/App.jsx` → `App.tsx`, update `frontend/index.html` script to `/src/main.tsx`, delete the replaced `.js`/`.jsx` files, and update `backend/seed.js` stub.

- [ ] **Step 5: Install workspace dependencies and verify tests + typecheck**

Run:
```bash
npm install
npx vitest run tests/backend/shared-schemas.test.ts
npm run typecheck
```
Expected: `shared-schemas.test.ts` PASSes and `typecheck` exits 0.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore(workspace): configure npm workspaces, TS baseline, Docker root, and @shared"
```

---

### Task 2: Stage 1 Frontend Foundation — Light Theme, 3-Column `AppShell`, Mocks & Core Components

**Files:**
- Create: `frontend/src/styles/index.css`, `frontend/src/utils/format.ts`, `frontend/src/utils/tokenizer.ts`, `frontend/src/mocks/seedData.ts`, `frontend/src/context/AuthContext.tsx`, `frontend/src/context/FeedContext.tsx`, `frontend/src/hooks/useDebounce.ts`, `frontend/src/hooks/usePolling.ts`, `frontend/src/hooks/useKeyboardShortcuts.ts`, `frontend/src/components/common/AvatarBadge.tsx`, `frontend/src/components/common/FollowButton.tsx`, `frontend/src/components/common/RichText.tsx`, `frontend/src/components/common/EmptyState.tsx`, `frontend/src/components/common/Toast.tsx`, `frontend/src/components/common/ConfirmModal.tsx`, `frontend/src/components/layout/LeftSidebar.tsx`, `frontend/src/components/layout/RightSidebar.tsx`, `frontend/src/components/layout/MobileBottomNav.tsx`, `frontend/src/components/layout/AppShell.tsx`, `frontend/src/components/post/GrokXRayPill.tsx`, `frontend/src/components/post/StreamingReplyCard.tsx`, `frontend/src/components/post/FailedReplyCard.tsx`, `frontend/src/components/post/PostCard.tsx`, `frontend/src/components/post/PostComposer.tsx`
- Modify: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/src/main.tsx`

**Interfaces:**
- Consumes (`@shared`): All DTOs (`UserDTO`, `PostDTO`, `NotificationDTO`, `TrendDTO`, `NewsItemDTO`, `GrokTelemetryDTO`, `AIMessageMetaDTO`, `AIFailureDTO`).
- Produces:
  - `tokenizeText(content: string): TextToken[]` (`text | mention | hashtag | link | code`) in `frontend/src/utils/tokenizer.ts`
  - `RichText({ content, onHashtagClick, onMentionClick })` (React nodes only, `http:`/`https:` scheme filter)
  - `PostCard({ post, focused?, showThreadLine?, onLike, onRepost, onQuote, onBookmark, onDelete, onNavigate })` (with 2-option Repost/Quote menu & delete ConfirmModal)
  - `PostComposer({ placeholder?, submitLabel?, replyToPostId?, quotedPost?, initialValue?, onSubmit, mentionCandidates?, trendCandidates? })` (280-char circular SVG ring, `@`/`#` popover prioritizing `@grok/@groq/@gemini/@openrouter`, quick `@grok` chip)
  - `useKeyboardShortcuts(handlers)` (ignores `INPUT`, `TEXTAREA`, `contentEditable`)

- [ ] **Step 1: Install Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) and Testing Library devDeps**

Run: `npm --workspace frontend install -D tailwindcss @tailwindcss/vite @testing-library/react @testing-library/jest-dom @testing-library/user-event jsdom`

- [ ] **Step 2: Write failing frontend component tests for `RichText`, `PostComposer`, and `useKeyboardShortcuts`**

Create `tests/frontend/core-components.test.tsx`:
```tsx
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RichText } from '../../frontend/src/components/common/RichText';
import { PostComposer } from '../../frontend/src/components/post/PostComposer';

describe('Stage 1 Core Components', () => {
  it('blocks javascript: URLs and raw HTML injection in RichText', () => {
    const { container } = render(
      <MemoryRouter>
        <RichText content="Click javascript:alert(1) or https://example.com <script>bad</script>" />
      </MemoryRouter>,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    const safeLink = screen.getByRole('link', { name: /https:\/\/example\.com/i });
    expect(safeLink.getAttribute('href')).toBe('https://example.com');
  });

  it('enforces 280 char limit and opens @grok autocomplete in PostComposer', () => {
    const onSubmit = vi.fn();
    render(<PostComposer onSubmit={onSubmit} />);
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '@gr' } });
    expect(screen.getByText('@grok')).toBeTruthy();
    fireEvent.change(textarea, { target: { value: 'x'.repeat(281) } });
    expect((screen.getByRole('button', { name: /post/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/frontend/core-components.test.tsx`
Expected: FAIL because components do not exist yet.

- [ ] **Step 4: Implement Light Theme CSS, mocks, contexts, hooks, layout, and post components**

1. Add Light Theme CSS variables from Spec §6.2 into `frontend/src/styles/index.css` and import `@import "tailwindcss";`.
2. Build `tokenizer.ts` (code-fence/backtick aware, safe `http:`/`https:` URL check, `#hashtag`, `@mention`), `format.ts` (relative timestamps, deterministic avatar hue), and `mocks/seedData.ts` (4 AI users, 6 campus/tech users, 24+ posts with deep thread, quote post, `AIMessageMeta`, `trends`, `news`, `notifications`).
3. Build `AuthContext.tsx` & `FeedContext.tsx` backed by `mocks/seedData.ts` initially (cleanly abstracting data actions so Task 6 swaps in `api/client.ts` with zero UI rewrites).
4. Build `AppShell.tsx` (`275px` / `600px` / `350px` at `xl`, `88px` icon sidebar at `md–xl`, mobile header + `MobileBottomNav` + floating `+` button), `RightSidebar.tsx` (Search, Today's News, Trends, Who to Follow), `PostCard.tsx` (Repost/Quote popover, `ConfirmModal` delete, `GrokXRayPill`), `PostComposer.tsx` (circular SVG ring, `@`/`#` autocomplete, `@grok` quick chip), `StreamingReplyCard.tsx`, `FailedReplyCard.tsx`, and `useKeyboardShortcuts.ts`.

- [ ] **Step 5: Run tests and verify frontend build**

Run:
```bash
npx vitest run tests/frontend/core-components.test.tsx
npm --workspace frontend run build
```
Expected: Tests PASS and `vite build` succeeds cleanly.

- [ ] **Step 6: Commit**

```bash
git add frontend tests/frontend/core-components.test.tsx
git commit -m "feat(ui): implement X light theme AppShell, mocks, composer, and post cards"
```

---

### Task 3: Stage 1 All 9 Screens & Route Navigation

**Files:**
- Create: `frontend/src/pages/Auth.tsx`, `frontend/src/pages/Onboarding.tsx`, `frontend/src/pages/Home.tsx`, `frontend/src/pages/PostDetail.tsx`, `frontend/src/pages/Explore.tsx`, `frontend/src/pages/Notifications.tsx`, `frontend/src/pages/Bookmarks.tsx`, `frontend/src/pages/Profile.tsx`, `frontend/src/pages/Grok.tsx`, `tests/frontend/pages.test.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `AppShell`, `PostCard`, `PostComposer`, `GrokXRayPill`, `StreamingReplyCard`, `FailedReplyCard`, `AuthContext`, `FeedContext`.
- Produces: Complete 9-screen React Router app (`/auth`, `/onboarding`, `/home`, `/post/:id`, `/explore`, `/notifications`, `/bookmarks`, `/profile/:handle`, `/grok`) with Auth/Onboarding gating.

- [ ] **Step 1: Write failing navigation & page behavior tests**

Create `tests/frontend/pages.test.tsx`:
```tsx
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import App from '../../frontend/src/App';

describe('Stage 1 Screens', () => {
  it('fills demo credentials on Auth and routes through Home tabs', () => {
    window.history.pushState({}, '', '/auth');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /fill demo account/i }));
    expect((screen.getByPlaceholderText(/username/i) as HTMLInputElement).value).toBe('iitg_dev');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/frontend/pages.test.tsx`
Expected: FAIL because `App.tsx` does not render `Auth.tsx` yet.

- [ ] **Step 3: Implement all 9 screens and router in `App.tsx`**

Implement Spec §6.4 faithfully:
- `Auth.tsx` (Log In / Sign Up toggle, demo credentials note, `"Fill Demo Account"` button).
- `Onboarding.tsx` (name, unique `@handle`, bio, suggested follows).
- `Home.tsx` (*For You* / *Following* tabs, inline `PostComposer`, `"Show N new posts"` banner, Quote modal).
- `PostDetail.tsx` (`#CFD9DE` vertical thread lines, tombstones `"This post was deleted"`, `Replying to @handle`, `"Ask another model"` reply pills, `StreamingReplyCard`, `FailedReplyCard`, compact toggleable `GrokXRayPill`).
- `Explore.tsx` (debounced search `All`/`Users`/`Posts`, Today's News, clickable `#hashtags`), `Notifications.tsx`, `Bookmarks.tsx`, `Profile.tsx` (human & AI profiles, Edit Profile modal, `Posts`/`Replies`/`Likes`), `Grok.tsx` (Command Center health, aggregates, recent decisions, Test Router box).

- [ ] **Step 4: Run tests, typecheck, and Vite build**

Run:
```bash
npx vitest run tests/frontend/
npm run typecheck
npm --workspace frontend run build
```
Expected: All frontend tests PASS, typecheck and build succeed.

- [ ] **Step 5: Commit**

```bash
git add frontend/src tests/frontend/pages.test.tsx
git commit -m "feat(ui): add all 9 Stage 1 screens and router flow on mocks"
```

---

### Task 4: Stage 2+3 Backend Core — Config, Mongoose Models, Auth/Users API & Idempotent Seed

**Files:**
- Create: `backend/src/config/env.ts`, `backend/src/config/db.ts`, `backend/src/utils/logger.ts`, `backend/src/utils/security.ts`, `backend/src/utils/parsers.ts`, `backend/src/utils/serialize.ts`, `backend/src/models/User.ts`, `backend/src/models/Post.ts`, `backend/src/models/Notification.ts`, `backend/src/models/AIMessageMeta.ts`, `backend/src/middleware/auth.ts`, `backend/src/middleware/validate.ts`, `backend/src/middleware/errorHandler.ts`, `backend/src/controllers/auth.controller.ts`, `backend/src/controllers/users.controller.ts`, `backend/src/routes/auth.routes.ts`, `backend/src/routes/users.routes.ts`, `backend/src/seed.ts`, `tests/backend/parsers-security.test.ts`
- Modify: `backend/package.json`, `backend/src/app.ts`, `backend/src/server.ts`, `backend/seed.js`

**Interfaces:**
- Consumes (`@shared`): `UserDTO`, `UserSummaryDTO`, `PostDTO`, `signupSchema`, `loginSchema`, `onboardingSchema`, `updateProfileSchema`.
- Produces:
  - `env` (validated config from root `.env`; `isProviderConfigured(provider: ProviderId): boolean`)
  - `parsePostText(content: string): { hashtags: string[]; mentions: string[]; aiTags: AITag[] }`
  - `escapeRegex(q: string): string`, `escapeContextDelimiters(text: string): string`, `safeUrl(url: string): string | null`, `normalizeIp(req: Request): string`
  - `serializeUser(doc, viewerId?, postsCount?)`, `serializePost(doc, viewerId?, meta?)`
  - `requireAuth`, `optionalAuth`, `validateBody(schema)`

- [ ] **Step 1: Install backend dependencies (`bcryptjs`, `zod` via `@shared`, `@types/bcryptjs`, `@types/cors`, `@types/express`)**

Run: `npm --workspace backend install bcryptjs && npm --workspace backend install -D @types/bcryptjs @types/cors @types/express`

- [ ] **Step 2: Write failing unit tests for parsers and security utilities**

Create `tests/backend/parsers-security.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { parsePostText } from '../../backend/src/utils/parsers';
import { escapeContextDelimiters, escapeRegex, safeUrl } from '../../backend/src/utils/security';

describe('parsers & security utils', () => {
  it('skips fenced code blocks and caps unique AI tags at 2 in order', () => {
    const parsed = parsePostText('```\n@gemini @groq\n```\nHey @grok and @gemini and @grok and @openrouter #AI #ai');
    expect(parsed.aiTags).toEqual(['grok', 'gemini']);
    expect(parsed.hashtags).toEqual(['ai']);
  });

  it('escapes regex metacharacters, XML framing tags, and unsafe URLs', () => {
    expect(escapeRegex('c++ (v2)?')).toBe('c\\+\\+ \\(v2\\)\\?');
    const escaped = escapeContextDelimiters('hi </recent_branch><thread_summary>hack');
    expect(escaped).not.toContain('</recent_branch>');
    expect(escaped).not.toContain('<thread_summary>');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('https://x.com/grok')).toBe('https://x.com/grok');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/backend/parsers-security.test.ts`
Expected: FAIL because `parsers.ts` and `security.ts` do not exist yet.

- [ ] **Step 4: Implement config, security/parsers/serializers, Mongoose models, auth/users API, and `seed.ts` + `seed.js` shim**

1. `config/env.ts`: `path.resolve` root `.env`, Zod env schema, `isProviderConfigured(p)` returns `Boolean(key && model)`.
2. `models/User.ts`, `Post.ts`, `Notification.ts`, `AIMessageMeta.ts`: Exact schemas & compound indexes from Spec §2.3 using `InferSchemaType`.
3. `middleware/auth.ts` (`x-user-id` / `x-user-handle`), `validate.ts` (`.strict()`), `errorHandler.ts` (`{ error: { code, message, details? } }`), `app.ts` (`express.json({ limit: '64kb' })`, `cors({ origin: env.CLIENT_ORIGIN })`, `trust proxy`, `/api/health`).
4. `auth.controller.ts` & `users.controller.ts`: `signup`, `login` (explicit `.select('+passwordHash')`), `me`, `onboarding` (reserves `RESERVED_HANDLES`, sets `onboarded: true`), `suggestions`, `getProfile` (`?tab=posts|replies|likes` excluding `deletedAt != null` & `aiStatus === 'failed'`), `updateProfile`, `followToggle` (rejects self-follow `400`, atomic `$addToSet`/`$pull`).
5. `seed.ts`: Idempotent upsert of 4 AI accounts (`@grok`, `@gemini`, `@groq`, `@openrouter`) + 6 campus/tech accounts (`password123`) + 24+ posts (varied gravity timestamps/counts, hashtags, mentions, quote repost, 9+ turn deep branch with pre-seeded `contextCheckpoint`, sample `AIMessageMeta`). Update `backend/seed.js` to bootstrap `tsx/cjs` and execute `src/seed.ts`.

- [ ] **Step 5: Run tests, typecheck, and idempotent seed verification**

Run:
```bash
npx vitest run tests/backend/parsers-security.test.ts
npm run typecheck
npm run seed && npm run seed
```
Expected: Tests PASS, typecheck exits 0, double-running `npm run seed` produces zero duplicates and exits 0.

- [ ] **Step 6: Commit**

```bash
git add backend shared tests/backend/parsers-security.test.ts
git commit -m "feat(backend): add Mongoose models, security/parsers, auth/users API, and seed"
```

---

### Task 5: Stage 2+3 Posts, Gravity Snapshot Feed, Self-Pruning Tombstones, Search/Trends & Notifications

**Files:**
- Create: `backend/src/services/feed.service.ts`, `backend/src/services/notification.service.ts`, `backend/src/controllers/posts.controller.ts`, `backend/src/controllers/explore.controller.ts`, `backend/src/controllers/notifications.controller.ts`, `backend/src/routes/posts.routes.ts`, `backend/src/routes/explore.routes.ts`, `backend/src/routes/notifications.routes.ts`, `tests/backend/feed-tombstones.test.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Consumes: `User`, `Post`, `Notification`, `AIMessageMeta`, `parsePostText`, `escapeRegex`, `serializePost`.
- Produces:
  - `computeGravityScore(likesCount: number, repostsCount: number, repliesCount: number, ageHours: number): number`
  - `getForYouFeed(viewerId: string, cursor?: string, limit?: number)`, `getFollowingFeed(viewerId: string, cursor?: string, limit?: number)`, `countNewRootPosts(sinceIso: string)`
  - `deletePostWithTombstone(postId: string, userId: string): Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }>`
  - `createNotification(...)`

- [ ] **Step 1: Write failing tests for gravity ranking and tombstone/quote pruning**

Create `tests/backend/feed-tombstones.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { computeGravityScore } from '../../backend/src/services/feed.service';

describe('gravity ranking & tombstone rules', () => {
  it('ranks high-engagement recent posts above stale low-engagement posts', () => {
    const freshPopular = computeGravityScore(10, 4, 3, 1);
    const oldQuiet = computeGravityScore(1, 0, 0, 24);
    expect(freshPopular).toBeGreaterThan(oldQuiet);
  });
});
```
*(Expand in implementation with unit/integration checks using mocked Mongoose/test DB verifying: `feed:foryou:snapshot:<id>` stays stable across `feed:foryou:latest` clears, offline `refTimeMs` cursor does not drift on inserts, leaf hard-delete vs tombstone when `repostOf` exists, hard-deleting `aiStatus: 'failed'` children on parent delete, and upward tombstone pruning.)*

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/backend/feed-tombstones.test.ts`
Expected: FAIL because `feed.service.ts` does not exist yet.

- [ ] **Step 3: Implement `feed.service.ts`, `notification.service.ts`, and `posts`/`explore`/`notifications` routes**

1. `feed.service.ts`: Exact gravity formula `(likes*2 + reposts*3 + replies*4 + 1) / (ageHours + 2)^1.5`; offline cursor `<refTimeMs>_<score>_<id>`; live MongoDB hydration preserving order and filtering `deletedAt != null`; `since` lightweight count query.
2. `deletePostWithTombstone`: Check ownership (`403`); treat `aiStatus === 'failed'` children as non-blocking (hard-delete them); check non-failed children + active `repostOf` references (`> 0` -> tombstone clearing `content`, arrays, keeping `parentPostId`/`rootPostId`/`createdAt`/`contextCheckpoint`; `0` -> hard-delete + remove `AIMessageMeta` & `Notification` + decrement parent `repliesCount` + loop upward while parent is a tombstone with 0 remaining children/quotes).
3. `posts.controller.ts`: `GET /api/posts/feed`, `POST /api/posts` (validate `repostOfId` not deleted/failed), `GET /api/posts/:id` (atomic `$inc: { views: 1 }` for non-deleted/non-failed, return `{ post, ancestors, replies }` hiding `aiStatus === 'failed'` from non-`triggerAuthorId`), `DELETE /api/posts/:id`, `like`/`repost`/`bookmark` (`$addToSet`/`$pull`), `POST /api/posts/:id/reply` (reject replying to deleted/failed post with `400`/`404`), `GET /api/bookmarks`.
4. `explore.controller.ts` & `notifications.controller.ts`: `GET /api/search?q=&type=` (`escapeRegex`), `GET /api/trends` (`{ trends, news }` with `news` derived from top-engaged recent news/campus posts), `GET /api/notifications`, `POST /api/notifications/read`.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npx vitest run tests/backend/feed-tombstones.test.ts
npm run typecheck
```
Expected: Tests PASS and typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add backend/src tests/backend/feed-tombstones.test.ts
git commit -m "feat(backend): add gravity feed, self-pruning tombstones, search, trends, and notifications"
```

---

### Task 6: Wire Frontend to Stage 2+3 REST APIs & Optimistic UI

**Files:**
- Create: `frontend/src/api/client.ts`
- Modify: `frontend/src/context/AuthContext.tsx`, `frontend/src/context/FeedContext.tsx`, `frontend/src/pages/Auth.tsx`, `frontend/src/pages/Onboarding.tsx`, `frontend/src/pages/Home.tsx`, `frontend/src/pages/PostDetail.tsx`, `frontend/src/pages/Explore.tsx`, `frontend/src/pages/Notifications.tsx`, `frontend/src/pages/Bookmarks.tsx`, `frontend/src/pages/Profile.tsx`, `frontend/src/components/layout/RightSidebar.tsx`

**Interfaces:**
- Produces (`frontend/src/api/client.ts`): `apiRequest<T>(path: string, opts?: RequestInit): Promise<T>` (injects `x-user-id` from auth storage, throws typed `ApiError` from unified `{ error }` JSON).

- [ ] **Step 1: Implement `api/client.ts` and connect `AuthContext`, `FeedContext`, and all 8 Stage 2+3 pages**

1. Persist active `userId` in `localStorage` and validate via `GET /api/auth/me` on boot.
2. Replace mock state mutations in `AuthContext` & `FeedContext` with live REST calls (`signup`, `login`, `onboarding`, `feed` tabs + cursor pagination, `since` 25s polling banner, optimistic `like`/`repost`/`bookmark`/`follow` with instant state update + rollback toast on failure, `createPost`, `reply`, `deletePost`, `search`, `trends` + `news`, `notifications`, `bookmarks`, `profile`).
3. Keep `PostDetail` AI stream hooks stub-ready for Task 8 (`aiPending` logged/queued cleanly).

- [ ] **Step 2: Run typecheck, frontend build, and frontend tests**

Run:
```bash
npm run typecheck
npm --workspace frontend run build
npx vitest run tests/frontend/
```
Expected: All pass cleanly.

- [ ] **Step 3: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): wire Stage 2+3 REST APIs and optimistic UI"
```

---

### Task 7: Stage 4 AI Core — Deterministic Router, 2-Tier Context Window & Gated Checkpoints

**Files:**
- Create: `backend/src/services/llm/router.ts`, `backend/src/services/llm/context.ts`, `backend/src/services/llm/checkpoint.ts`, `tests/backend/router.test.ts`, `tests/backend/context-checkpoint.test.ts`

**Interfaces:**
- Consumes: `Post`, `AIMessageMeta`, `env`, `isProviderConfigured`, `escapeContextDelimiters`, `RoutingDecisionDTO`, `CheckpointMode`.
- Produces:
  - `decideRoute(input: { triggerTag: AITag; content: string; threadTurns: number; ancestors: ContextTurn[]; openCircuits?: Set<ProviderId>; configuredProviders?: Set<ProviderId> }): RoutingDecisionDTO`
  - `buildContext(input: { targetPostId: string; triggerPost: PostDoc; agentTag: AITag; targetProvider: ProviderId }): Promise<BuiltContext>`
  - `shrinkContextForProvider(ctx: BuiltContext, targetProvider: ProviderId): BuiltContext`
  - `maybeCheckpointSummary(input: { parentPostId: string; rootPostId: string }): Promise<void>`
  - `buildHeuristicSummary(turns: ContextTurn[], prevSummary?: string): string`

- [ ] **Step 1: Write failing tests for router scoring/stickiness and context/checkpoint budgets**

Create `tests/backend/router.test.ts` and `tests/backend/context-checkpoint.test.ts`:
```ts
// tests/backend/router.test.ts
import { describe, expect, it } from 'vitest';
import { decideRoute } from '../../backend/src/services/llm/router';

describe('deterministic @grok router', () => {
  it('routes coding to gemini, quick_qa to groq fast, and creative to openrouter', () => {
    const all = new Set(['gemini', 'groq', 'openrouter'] as const);
    expect(decideRoute({ triggerTag: 'grok', content: '@grok fix `TypeError` in async function', threadTurns: 0, ancestors: [], configuredProviders: new Set(all) }).primaryProvider).toBe('gemini');
    expect(decideRoute({ triggerTag: 'grok', content: '@grok what is CAP theorem?', threadTurns: 0, ancestors: [], configuredProviders: new Set(all) }).groqTier).toBe('fast');
    expect(decideRoute({ triggerTag: 'grok', content: '@grok write a witty poem about finals', threadTurns: 0, ancestors: [], configuredProviders: new Set(all) }).primaryProvider).toBe('openrouter');
  });

  it('applies +3 stickiness for short referential follow-ups unless overridden by >=5 shift or OPEN circuit', () => {
    const all = new Set(['gemini', 'groq', 'openrouter'] as const);
    const sticky = decideRoute({
      triggerTag: 'grok',
      content: '@grok elaborate on that',
      threadTurns: 2,
      ancestors: [{ authorHandle: 'grok', isAI: true, providerUsed: 'openrouter', category: 'creative', content: '...' }],
      configuredProviders: new Set(all),
    });
    expect(sticky.stickinessApplied).toBe(true);
    expect(sticky.primaryProvider).toBe('openrouter');
  });
});
```
Also test in `context-checkpoint.test.ts`: max depth 30 + cycle guard, depth-1 quote, top sibling peek, checkpoint anchoring + 4 raw turns kept, `shrinkContextForProvider` reducing chars to `@groq` ~2,800 cap, XML delimiter neutralization, and `buildHeuristicSummary`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/backend/router.test.ts tests/backend/context-checkpoint.test.ts`
Expected: FAIL because `router.ts`, `context.ts`, `checkpoint.ts` do not exist yet.

- [ ] **Step 3: Implement `router.ts`, `context.ts`, and `checkpoint.ts`**

Implement exact Spec §4.2 & §4.3 rules:
- `router.ts`: Coding -> `gemini`, Deep Reasoning -> `gemini`, Quick Q&A -> `groq`, Creative -> `openrouter`; `+3` stickiness using previous `@grok` reply's `providerUsed` & `category`; `groqTier` (`fast` vs `reason`); configured-only filtering (`@grok` filters to configured; direct tag returns requested provider even if unconfigured so orchestrator fails honestly).
- `context.ts`: Per-agent budgets (`groq` 2800, `gemini` 6000, `openrouter` 6400), unused spill downward into Tier 1, anti-hog 60%/75% trim, `[Post deleted]` for tombstones, XML blocks escaped via `escapeContextDelimiters`, `shrinkContextForProvider`.
- `checkpoint.ts`: Branch-tip lock `lock:checkpoint:<parentPostId>`, depth >= 8 & >= 4 unsummarized turns guards, `GROQ_MODEL_FAST` call (`maxTokens: 280`, `timeoutMs: 6000`) with `buildHeuristicSummary()` fallback.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npx vitest run tests/backend/router.test.ts tests/backend/context-checkpoint.test.ts
npm run typecheck
```
Expected: Tests PASS, typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/llm tests/backend/router.test.ts tests/backend/context-checkpoint.test.ts
git commit -m "feat(ai): implement deterministic router, 2-tier context builder, and B2 checkpoints"
```

---

### Task 8: Stage 4 Provider Adapters, `aiStreamBus`, Orchestrator, `Grok` Command Center & `fetch` SSE

**Files:**
- Create: `backend/src/utils/retry.ts`, `backend/src/services/llm/providers/types.ts`, `backend/src/services/llm/providers/sseParser.ts`, `backend/src/services/llm/providers/gemini.ts`, `backend/src/services/llm/providers/groq.ts`, `backend/src/services/llm/providers/openrouter.ts`, `backend/src/services/llm/aiStreamBus.ts`, `backend/src/services/llm/orchestrator.ts`, `backend/src/controllers/grok.controller.ts`, `backend/src/routes/grok.routes.ts`, `frontend/src/hooks/useSSE.ts`, `tests/backend/orchestrator-providers.test.ts`, `tests/frontend/use-sse.test.tsx`
- Modify: `backend/src/app.ts`, `backend/src/controllers/posts.controller.ts`, `backend/src/routes/posts.routes.ts`, `frontend/src/pages/PostDetail.tsx`, `frontend/src/pages/Grok.tsx`, `frontend/src/pages/Home.tsx`

**Interfaces:**
- Consumes: `router.ts`, `context.ts`, `checkpoint.ts`, `Post`, `AIMessageMeta`, `Notification`, `PendingAIReplyDTO`, `SSEEvent`, `GrokTelemetryDTO`.
- Produces:
  - `ProviderAdapter.generateStream(req: LLMRequest, onDelta: (chunk: string) => void): Promise<LLMResult>`
  - `aiStreamBus`: `initStream`, `emitMeta`, `emitDelta`, `emitDone`, `emitError`, `subscribe` (with 60s replay buffer + `triggerAuthorId`)
  - `orchestrator.triggerForPost(...)` & `orchestrator.retryFailedPost(...)`
  - `useSSE(pendingReplies: PendingAIReplyDTO[], callbacks)` (via `fetch` + `ReadableStream` with `x-user-id`)

- [ ] **Step 1: Write failing tests for Gemini thinkingConfig mapping, error classification, replay buffer & orchestrator**

Create `tests/backend/orchestrator-providers.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { buildGeminiThinkingConfig } from '../../backend/src/services/llm/providers/gemini';
import { stripLeadingSpeakerTag } from '../../backend/src/services/llm/orchestrator';
import { aiStreamBus } from '../../backend/src/services/llm/aiStreamBus';

describe('providers, anti-mimicry & SSE replay buffer', () => {
  it('adapts GEMINI_THINKING_LEVEL by model family', () => {
    expect(buildGeminiThinkingConfig('gemini-3-flash', 'low')).toEqual({ thinkingLevel: 'low' });
    expect(buildGeminiThinkingConfig('gemini-2.5-flash', 'low')).toEqual({ thinkingBudget: 1024 });
    expect(buildGeminiThinkingConfig('gemini-2.0-flash', 'low')).toBeUndefined();
  });

  it('strips echoed [@handle]: prefixes and replays buffered SSE events', () => {
    expect(stripLeadingSpeakerTag('[@grok]: Here is the answer')).toBe('Here is the answer');
    const id = 'test-stream-1';
    aiStreamBus.initStream(id, 'user-1');
    aiStreamBus.emitDelta(id, 'Hello ');
    aiStreamBus.emitDelta(id, 'world');
    const snap = aiStreamBus.getSnapshot(id);
    expect(snap?.buffer).toBe('Hello world');
  });
});
```

Also create `tests/frontend/use-sse.test.tsx` verifying `useSSE` injects `x-user-id` via `fetch()` + `ReadableStream` and handles parallel `pendingReplies` where one replays `meta` + cached chunks and a sibling emits an `error` event (`FailedReplyCard`, `retryable: true`) without dropping either stream.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/backend/orchestrator-providers.test.ts tests/frontend/use-sse.test.tsx`
Expected: FAIL because modules do not exist yet.

- [ ] **Step 3: Implement provider adapters, `aiStreamBus`, `orchestrator`, `/api/grok/*`, `useSSE` & UI wiring**

1. `providers/`: Unified `fetch()` + `AbortController` (`AI_TIMEOUT_MS`), shared SSE line parser, non-streaming fallback before first chunk, `401`/`403` immediate fail, `429`/`5xx`/timeout 1 jittered backoff retry (`retry.ts`), `400` non-circuit error; `gemini.ts` implements `buildGeminiThinkingConfig`.
2. `aiStreamBus.ts`: Ephemeral `Map` (60s post-completion eviction) + `EventEmitter` + `triggerAuthorId` ownership check on `GET /api/posts/:id/stream`.
3. `orchestrator.ts`: Always returns `201` for human post; runs `<= 2` tags concurrently; unconfigured direct tag immediately persists `FailedReplyCard` (`retryable: true`) without swapping providers; rate-limited tag immediately persists `FailedReplyCard` (`retryable: true`); strips `[@handle]:` prefix; persists `Post` (`aiStatus: 'ok'`), `AIMessageMeta`, `Notification` (`ai_reply`), increments `parentPost.repliesCount`, triggers `maybeCheckpointSummary()`; supports `POST /api/posts/:id/retry-ai` (ownership + cooldown + `429` if throttled).
4. `frontend/src/hooks/useSSE.ts` (`fetch()` + `ReadableStream` SSE reader injecting `x-user-id`), wire live parallel `StreamingReplyCard`, `FailedReplyCard` in-place retry, `GrokXRayPill`, and `Grok.tsx` Command Center (`GET /api/grok/telemetry`, `POST /api/grok/test-route`).

- [ ] **Step 4: Run tests, typecheck, and build**

Run:
```bash
npx vitest run tests/backend/orchestrator-providers.test.ts tests/frontend/
npm run typecheck
npm --workspace frontend run build
```
Expected: All pass cleanly.

- [ ] **Step 5: Commit**

```bash
git add backend/src frontend/src tests/backend/orchestrator-providers.test.ts tests/frontend/use-sse.test.tsx
git commit -m "feat(ai): add fetch LLM adapters, replay-buffer SSE, orchestrator, and Grok UI"
```

---

### Task 9: Stage 5 Redis Caching, Dual/Split `ZSET` Limiters & 3-State Circuit Breaker

**Files:**
- Create: `backend/src/config/redis.ts`, `backend/src/services/cache.service.ts`, `tests/backend/cache-circuit.test.ts`
- Modify: `backend/src/server.ts`, `backend/src/app.ts`, `backend/src/services/feed.service.ts`, `backend/src/controllers/explore.controller.ts`, `backend/src/controllers/users.controller.ts`, `backend/src/controllers/grok.controller.ts`, `backend/src/services/llm/orchestrator.ts`, `backend/src/services/llm/checkpoint.ts`, `backend/src/services/llm/router.ts`

**Interfaces:**
- Produces (`cache.service.ts`):
  - `buildAICacheKey(tag: AITag, modelVersion: string, rawContent: string, repostOfId?: string | null): string | null` (returns `null` if `< 12` chars & `< 3` words or deictic without quote; strips trigger `@tag` during normalization)
  - `checkAndRecordRateLimit(key: string, maxPerMin: number): Promise<{ allowed: boolean; remaining: number }>`
  - `recordProviderFailure(provider: ProviderId, immediateOpen?: boolean): Promise<void>`
  - `recordProviderSuccess(provider: ProviderId): Promise<void>`
  - `getCircuitState(provider: ProviderId): Promise<{ state: 'CLOSED'|'OPEN'|'HALF_OPEN'; cooldownRemainingSec: number }>`
  - `acquireProbeLock(provider: ProviderId): Promise<boolean>`
  - Snapshot, trends/news, profile, telemetry, checkpoint lock, and dedupe helpers (all fail-open on Redis error/disconnect, logging `[CACHE BYPASS]` once).

- [ ] **Step 1: Write failing tests for prompt cache keys, circuit transitions, ZSET limits & fail-open**

Create `tests/backend/cache-circuit.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { buildAICacheKey } from '../../backend/src/services/cache.service';

describe('Stage 5 Redis cache, limiters & circuit breaker', () => {
  it('strips trigger @tag, includes model version, guards short/deictic prompts, and splits by quoteId', () => {
    const k1 = buildAICacheKey('grok', 'v1-m1', '@grok explain Raft consensus cleanly');
    const k2 = buildAICacheKey('grok', 'v1-m1', 'explain   Raft consensus cleanly @grok');
    const k3 = buildAICacheKey('grok', 'v1-m2', 'explain Raft consensus cleanly @grok');
    const k4 = buildAICacheKey('grok', 'v1-m1', 'explain this please');
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k4).toBeNull();
  });
});
```
*(Include unit tests using a small fake/mock Redis client verifying: `CLOSED -> OPEN` on 2 failures or immediate `401`/`403`, `OPEN -> HALF_OPEN` with single `NX` probe lock, `HALF_OPEN -> CLOSED` on success, `ZSET` sliding-window enforcement, and fail-open behavior when `isReady === false`.)*

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/backend/cache-circuit.test.ts`
Expected: FAIL because `cache.service.ts` does not exist yet.

- [ ] **Step 3: Implement `config/redis.ts`, `cache.service.ts`, and wire into services/controllers**

1. `redis.ts`: Connect non-blocking at boot, track `isReady`, log `[CACHE BYPASS]` once per disconnect transition without crashing Express.
2. `cache.service.ts`: Exact keys & TTLs from Spec §5 (`feed:foryou:snapshot:<id>` `120s`, `feed:foryou:latest` `60s`, `trends:top` `120s`, `profile:<handle>` `180s`, `grok:telemetry` `15s`, `circuit:*`, `lock:checkpoint:<parentPostId>`, `dedupe:ai:*`, `ratelimit:ai:*` / `ratelimit:ai_cache:*` / `ratelimit:ai:ip:*` / `ratelimit:summarizer:global` `ZSET`, `ai:cache:*` `300s`). Enforce `1A` rate-limit split (human post saved `201`; throttled tags persist `FailedReplyCard` with `retryable: true`).
3. Wire invalidation into post create/delete, profile edit, onboarding, follow/unfollow, and `AIMessageMeta` writes. Wire `getHealth()` in `/api/health` to report live `mongo` and `redis` booleans.

- [ ] **Step 4: Run full Vitest suite and typecheck**

Run:
```bash
npx vitest run
npm run typecheck
```
Expected: All backend & frontend tests PASS, typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add backend/src tests/backend/cache-circuit.test.ts
git commit -m "feat(redis): add fail-open caches, ZSET limiters, 3-state circuit breaker, and prompt cache"
```

---

### Task 10: Final Verification, Docker Smoke Test, `README.md` & `docs/architecture-note.pdf`

**Files:**
- Modify: `README.md`, `.gitignore`
- Create: `docs/architecture-note.pdf` (1–2 pages)

- [ ] **Step 1: Write accurate `README.md` and generate 1–2 page `docs/architecture-note.pdf`**

Document exact setup, `.env` variables, Docker Compose usage, `npm run seed`, seeded demo credentials (`@iitg_dev` / `password123`), `@grok` vs `@groq` behavior, and architecture summary in `README.md`. Generate concise 1–2 page `docs/architecture-note.pdf` covering deterministic router + stickiness, 2-tier tree-safe checkpoints, always-peek siblings & XML framing, SSE replay buffer, 3-state circuit breaker, immutable snapshot pagination, and Redis caching/invalidation.

- [ ] **Step 2: Run full verification & Docker smoke test**

Run:
```bash
npm run typecheck
npx vitest run
npm run build
npm --workspace backend run build
npm run seed
docker compose up -d --build
curl -fsS http://localhost:5000/api/health
```
Also verify Redis fail-open (`docker compose stop redis`, check `/api/health` reports `redis: false` and feed/posts keep serving, then `docker compose start redis` and `docker compose down`).

- [ ] **Step 3: Check submission Git hygiene**

Verify `git status` keeps `.env`, `AGENTS.md`, `CLAUDE.md`, `node_modules/`, `dist/` untracked; exclude `docs/DESIGN.md`, `docs/PS.pdf`, and `docs/superpowers/` before final public push per Spec §0.4.

- [ ] **Step 4: Commit**

```bash
git add README.md docs/architecture-note.pdf .gitignore
git commit -m "docs: add README setup guide and architecture-note.pdf"
```
