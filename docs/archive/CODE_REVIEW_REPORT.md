# X_Clone — Multi-Hat Code, Architecture, Product & UI/UX Review Report

**Repository:** `/home/iitgotham/X_Clone` (`HEAD dacf258`, Web Track — Task A)  
**Review Date:** 2026-12-21  
**Review Mode:** Read-only multi-hat audit (zero edits to existing application or test files)  
**Reference Documents:** `docs/PS.pdf`, `docs/DESIGN.md`, `docs/superpowers/plans/2026-12-18-x-clone-grok.md`, `AGENTS.md`, `README.md`

---

## Executive Summary

Overall, `X_Clone` is a well-structured, TypeScript-strict monorepo (`shared/`, `backend/`, `frontend/`) that delivers Stages 1–5 of **Task A (Web Track)**: X Light Theme UI across all 9 required screens, shared Zod `.strict()` DTO contracts, Mongoose persistence with idempotent seeding (`backend/seed.js` / `backend/src/seed.ts`), deterministic `@grok` auto-routing vs. distinct `@groq` direct calls, a 2-tier tree-safe context window with `B2` checkpoint summaries, decoupled SSE replay streaming (`aiStreamBus`), and fail-open Redis caching + circuit breaking.

All static verification checks pass (`npm run typecheck`, `npm run build`, and `npm test` — 13 files / 79 tests), and live UI inspection in headless Firefox (`1440x900` and `500x844`) confirms zero console errors, zero horizontal overflow, and faithful `#FFFFFF` / `#0F1419` / `#EFF3F4` / `#1D9BF0` styling.

However, the multi-hat audit surfaced **several critical/high defects** across concurrency, security, live state consistency, and mobile/composer UX, along with **plan/deliverable gaps** that should be addressed before final hackathon submission:

| Severity | Count | Top Highlights |
| --- | :---: | --- |
| **Critical / High** | **7** | `retryFailedPost` race overwriting succeeded AI replies; AI-account (`@grok`) impersonation via `x-user-handle`/`x-user-id`; `AppShell` modal composer dropping `aiPending` SSE streams; mobile `z-20` sticky header occluding page `z-10` headers; non-isolated `createNotification()` leaving partial DB mutations on 500; stale `postsById` closure under-counting parallel AI replies; AI profile defaulting to empty `Posts` tab (`"3 posts"` / `"No posts yet"`). |
| **Medium** | **13** | Mid-stream parent deletion orphaning in-flight AI replies; `CIRCUIT_PROBE_SEC` (`15s`) shorter than provider timeout+retry (`24s+`); Redis-offline dropping all LLM rate limits (`{ allowed: true }`); redundant double ancestor walks; missing `repostOf.aiMeta` populate on profiles; `PUT /api/users/onboarding` mutating `@handle` post-onboarding; dead focal Reply button & un-dismissible Repost menu; `Profile` cross-user stale leak; `AuthContext.toggleFollow` rollback race; `Home` tab switch stale posts; `PostComposer` impure state updater & autocomplete excluding followed users. |
| **Low / Hygiene** | **9+** | `seed.ts:772` notification target bug; `context.ts` XML tag truncation; `Explore` stale search results; missing `Bookmarks` on mobile & `Logout` below `1280px`; unused `frontend/src/mocks/seedData.ts`; `AGENTS.md`/`CLAUDE.md`/`docs/DESIGN.md`/`docs/PS.pdf` tracked in Git; missing `docs/architecture-note.pdf` deliverable (`PS.pdf` p. 5). |

---

## Graphify & Token-Optimization Telemetry

- **Initial State:** `graphify-out/cache/stat-index.json` existed in the repository, but `graphify-out/graph.json` and `GRAPH_REPORT.md` had not yet been generated.
- **Action Taken:** Built a deterministic code-only AST knowledge graph using `graphify` (`0` LLM input/output tokens; `pypdf` was not installed so `docs/PS.pdf` was extracted separately via `pdftotext` for spec comparison).
- **Graph Metrics:** `115` code files extracted → **`958` nodes, `2,413` edges, `44` communities** (`98% EXTRACTED`, `2% INFERRED`).
- **God Nodes Identified & Queried:** `AppError` (40 edges), `useAuth()` (38), `react` (33), `useFeed()` (28), `serializePost()` (27), `AvatarBadge()` (27), `useToast()` (25), `AppShell()` (25).
- **How It Optimized Token Usage:** Each specialist hat queried `graphify-out/GRAPH_REPORT.md` and `graphify-out/graph.json` first to pinpoint god nodes, bridge abstractions, and untested modules, limiting file reads to targeted slices rather than reading all 122 files end-to-end.

---

## Verification Matrix (Exact Commands & Observed Outcomes)

| Check | Command | Outcome | Notes |
| --- | --- | --- | --- |
| **Typecheck** | `npm run typecheck` | **PASS** | `shared`, `backend`, `frontend` (`tsc --noEmit` / `tsc -b`) all exited `0`. |
| **Production Build** | `npm run build` | **PASS** | `shared`, `backend`, `frontend` (`vite build`: 1,650 modules, `1.29s`, `452.58 kB` JS / `30.78 kB` CSS) exited `0`. |
| **Unit / Component Tests** | `npm test` (`npx vitest run`) | **PASS** | **13 test files, 79/79 tests passed** (`3.15s`–`3.38s`). Heavy mocking caveats noted in Hat 3. |
| **Live Backend API Probes** | `curl` / HTTP probes against `http://localhost:5000` + fresh `tsx` Express differential check | **MIXED (Found Defects)** | `GET /api/health` → `200 {"status":"ok","mongo":true,"redis":true}`. Read/auth/search/trends/`test-route`/validation probes passed. However, live `pid 20576` (started `13:41:50` before `14:47` workspace updates) returned `500` on `POST /api/posts` and `NotificationModel.create()` during `like` (fresh `backend/src/app.ts` returned `201 Created`), exposing a real partial-write bug in `togglePostArrayField`. |
| **Live Rendered UI Inspection** | Headless **Mozilla Firefox `161.0.1`** + **Geckodriver `0.37.1`** (`1440x900` desktop & `500x844` mobile) against `http://localhost:5173` | **PASS (with UX findings)** | Playwright/Chromium not installed; Firefox WebDriver minimum width is `500px` (`<768px` mobile breakpoint). All 9 routes rendered with `rgb(255,255,255)` bg, `rgb(15,20,25)` ink, `rgb(239,243,244)` borders, `rgb(29,155,240)` accent, `0` console errors, `0` horizontal overflow. Confirmed `/profile/grok` `"3 posts"` / `"No posts yet"` UX bug. |

---

## Hat 1 — Code Quality, Backend Bugs, Security & Architecture

### 1.1 Critical & High Backend Bugs / Security Faults

1. **[HIGH] Concurrent `retryFailedPost` race can overwrite a succeeded AI reply back to `failed`**
   - **Evidence:** `backend/src/services/llm/orchestrator.ts:46, 254–275, 350–361, 595–600, 1060–1069`
   - **Root Cause:** `RETRY_COOLDOWN_SEC` (`5s`, line `46`) is shorter than a slow provider attempt (`AI_TIMEOUT_MS = 12000` + retry + fallback = `24s+`). If a user clicks **Retry** again after `5s` while retry #1 is still running, retry #2 starts on the same `retryOfPostId`. When retry #1 succeeds (`aiStatus: 'ok'`), retry #2 hits the atomic filter `{ _id: input.retryOfPostId, aiStatus: 'failed' }` (line `257`), gets `null`, and throws `AppError(409, 'RETRY_CONFLICT', ...)` (line `272`). `catch (unexpected)` (line `1060`) unconditionally calls `failWithPost` → `defaultPersistAIFailure` (line `351`), which updates `{ _id: input.retryOfPostId }` **without** checking `aiStatus: 'failed'` — wiping the already-succeeded post back to `content: ''` and `aiStatus: 'failed'` while leaving `repliesCount` incremented and `AIMessageMeta` orphaned.
   - **Fix:** Guard `defaultPersistAIFailure` with `{ _id: input.retryOfPostId, aiStatus: 'failed' }`, skip `failWithPost` when catching `RETRY_CONFLICT` (`409`), and hold an in-flight retry lock until completion.

2. **[HIGH] `resolveAuthUser` allows impersonating AI service accounts (`isAI: true`)**
   - **Evidence:** `backend/src/middleware/auth.ts:7–42` vs. `backend/src/controllers/auth.controller.ts:85`; `AGENTS.md §2`
   - **Root Cause:** `login()` explicitly rejects AI accounts (`if (!user || user.isAI)`), yet `resolveAuthUser` accepts any `x-user-id` or `x-user-handle` (e.g. `x-user-handle: grok`) without checking `!user.isAI`. Any caller can post, follow, or delete AI replies as `@grok`, `@gemini`, `@groq`, or `@openrouter`.
   - **Fix:** Return `null` in `resolveAuthUser` whenever `user.isAI` is true.

3. **[HIGH] Partial-write / optimistic-rollback desync in `togglePostArrayField` and `followToggle`**
   - **Evidence:** `backend/src/controllers/posts.controller.ts:126–139` (`togglePostArrayField`), `backend/src/controllers/users.controller.ts:313–321` (`followToggle`), verified empirically on `:5000`
   - **Root Cause:** Both endpoints mutate MongoDB (`$addToSet` on `likes`/`reposts`/`followers`) **before** calling `createNotification()`. If `NotificationModel.create()` throws, the request returns `500`, triggering optimistic UI rollback on the client while the database retains the mutation.
   - **Fix:** Wrap `createNotification()` in `try/catch` (log warning on failure; notification creation should never fail a primary like/repost/follow mutation) and consider deduplicating repeated toggle notifications.

### 1.2 Medium & Low Backend Bugs / Architectural Faults

4. **[MEDIUM] Mid-stream parent deletion orphans in-flight AI SSE replies**
   - **Evidence:** `backend/src/services/feed.service.ts:391–404, 478–513` (`deletePostWithTombstone`); `backend/src/services/llm/orchestrator.ts:277–320`; `docs/DESIGN.md §3.4`
   - **Detail:** Deleting a new post before its streaming AI reply persists causes `hasBlockingReferences` to see `0` children and hard-delete the parent. When the AI stream finishes, `defaultPersistAISuccess` inserts a reply pointing to a missing `parentPostId`.
   - **Fix:** Check `aiStreamBus` active streams in `hasBlockingReferences` (tombstone instead of hard-deleting) or abort/skip persistence if parent is missing/deleted.

5. **[MEDIUM] `CIRCUIT_PROBE_SEC` (15s) expires faster than a single provider timeout + retry (24s+)**
   - **Evidence:** `backend/src/services/cache.service.ts:26` (`CIRCUIT_PROBE_SEC = 15`); `backend/src/config/env.ts:56` (`AI_TIMEOUT_MS = 12000`); `backend/src/services/llm/providers/sseParser.ts:100–157`; `docs/DESIGN.md §5`
   - **Detail:** A single `HALF_OPEN` probe can run `12s` stream + `0.5s` backoff + `12s` fallback (`24.5s–36s`), allowing the `15s` Redis lock to expire and permitting concurrent `HALF_OPEN` probes.
   - **Fix:** Set `CIRCUIT_PROBE_SEC >= Math.ceil((AI_TIMEOUT_MS * 2 + 2000) / 1000)` (e.g., `30s`).

6. **[MEDIUM] `HALF_OPEN` probe contention skips provider without `attemptedProviders` tracking (`from: undefined`)**
   - **Evidence:** `backend/src/services/llm/orchestrator.ts:894–909, 1051–1059`
   - **Detail:** When `tryClaimHalfOpenProbe(provider)` returns `false`, `continue` skips pushing `provider` to `attemptedProviders`. The fallback log at line `906` emits `from: undefined`, and if all providers are skipped, `toSafeFailureMessage(null)` emits a generic failure with `attemptedProviders: []`.

7. **[MEDIUM] Redis offline completely disables all LLM rate limits**
   - **Evidence:** `backend/src/services/cache.service.ts:405–431` (`checkAndRecordRateLimit`); `PS.pdf` Stage 5 ("protect LLM endpoints")
   - **Detail:** Unlike `acquireCheckpointLock` and `acquireDedupeLock` (which have in-memory fallbacks), `checkAndRecordRateLimit` returns `{ allowed: true, remaining: maxPerMin }` whenever Redis is down, leaving free-tier LLM quotas unprotected. (When Redis is up, lines `413–425` also execute `zRemRangeByScore` → `zCard` → `zAdd` non-atomically across separate round-trips.)

8. **[MEDIUM] Already-onboarded users can mutate `@handle` via `PUT /api/users/onboarding`**
   - **Evidence:** `backend/src/controllers/users.controller.ts:39–122`; `docs/DESIGN.md §3.2`
   - **Detail:** `onboarding()` does not check `if (req.user!.onboarded)`, allowing post-onboarding `@handle` changes despite `PUT /api/users/profile` restricting edits to `{ name?, bio? }`.

9. **[MEDIUM] Redundant double MongoDB ancestor walks & duplicate focal populates**
   - **Evidence:** `backend/src/services/llm/orchestrator.ts:741` + `868`; `backend/src/services/llm/context.ts:205–236, 505`; `backend/src/controllers/posts.controller.ts:61–69, 274–298`
   - **Detail:** `orchestrator.ts` runs `walkBranchAncestors` (up to 30 sequential `findById` calls) for `decideRoute`, then `buildContext` runs `walkBranchAncestors` a second time on the same branch. `getPostDetail` also fetches and populates the focal post twice (`fetchPopulatedPostById` then `findOneAndUpdate` + `.populate`), while `loadAncestors` loads the entire `rootPostId` tree into memory.

10. **[MEDIUM] DTO drift in `getProfile` (omits `repostOf.aiMeta` populate)**
    - **Evidence:** `backend/src/controllers/users.controller.ts:194–197, 227–230` vs. `backend/src/services/feed.service.ts:11–21` (`POST_POPULATE_PATHS`)
    - **Detail:** Quoted AI posts inside Profile tabs omit `repostOf.aiMeta` (`null`), whereas Home, Bookmarks, Search, and PostDetail include it.

11. **[LOW] Additional Backend, Seed & Script Faults**
    - `backend/src/seed.ts:771–773`: `@groq`'s seeded `ai_reply` notification links to `root04Id` (`seed-root-04`) instead of `postMap.get('seed-reply-04-groq')` (while `@grok` at line `769` correctly links to `grokReplyId`).
    - `backend/src/controllers/posts.controller.ts:359–385` & `models/Post.ts:146–150`: `likePost` / `repostPost` do not invalidate `feed:foryou:latest` or `trends:top`; `Post` has no sparse index on `repostOf` for `hasBlockingReferences`.
    - `backend/src/utils/parsers.ts` (`seed-root-05` verified live): Hashtag regex `/#([a-zA-Z0-9_]+)/g` extracts CSS hex codes like `#FFFFFF`, `#0F1419`, `#EFF3F4` into `hashtags: ["ffffff", "0f1419", "eff3f4", ...]`.
    - `backend/src/services/llm/context.ts:456–474`: Final overflow `truncateText(preamble, ...)` can slice closing `</recent_branch>` XML tags, and `nativePairs` is never trimmed if it alone exceeds `budget.total`.
    - `backend/src/services/llm/providers/sseParser.ts:120–124` & `orchestrator.ts:937–951`: `JSON.parse` does not catch mid-stream `{"error":...}` payloads inside HTTP 200 SSE streams; `emittedAnyChunk` is flipped inside `createLeadingTagStripper` before buffered prefix bytes reach `aiStreamBus`.
    - `backend/src/controllers/users.controller.ts:135–146`: `suggestions` calls `.limit(30)` without a DB `.sort()` before sorting by `followers.length` in JS.
    - `backend/src/services/llm/checkpoint.ts:129`: `setTimeout` lacks `timer.unref?.()`.
    - `backend/src/utils/security.ts:14–26`: `safeUrl()` is unit-tested but never called anywhere in `backend/src/`.
    - `scripts/docker-start.mjs:80, 86`: `promptHidden` assumes `process.stdin.setRawMode` exists whenever `isTTY` is true.

---

## Hat 2 — Frontend Bugs, UI/UX & Accessibility

### 2.1 High & Medium Frontend Bugs

1. **[HIGH] `AppShell` modal composer drops `aiPending` (breaks live `@grok` streaming)**
   - **Evidence:** `frontend/src/components/layout/AppShell.tsx:59–69` vs. `frontend/src/pages/Home.tsx:76–86` & `QuoteModal.tsx:37–45`
   - **Detail:** `handleModalSubmit` calls `await createPost(content)` without destructuring `{ post, aiPending }` or navigating to `/post/${post.id}` with `{ state: { aiPending } }`. Tagging `@grok`/`@gemini`/`@groq`/`@openrouter` from the sidebar **Post** button, **`N`** shortcut, or mobile **`+`** FAB never opens the live SSE `StreamingReplyCard` stream.

2. **[HIGH] Mobile sticky header (`z-20`) occludes every page's sticky `top-0` (`z-10`) bar**
   - **Evidence:** `frontend/src/components/layout/AppShell.tsx:77–92` vs. `Home.tsx:122`, `PostDetail.tsx:271`, `Explore.tsx:129`, `Notifications.tsx:97`, `Bookmarks.tsx:27`, `Profile.tsx:143`, `Grok.tsx:87`
   - **Detail:** Below `768px`, `AppShell` renders a `sticky top-0 z-20` bar directly above each page's own `sticky top-0 z-10` header, causing duplicate stacked titles at `y=0` and completely covering `For You / Following` tabs, Explore search, `Back`, and `Mark all read` on scroll.
   - **Fix:** Give page sticky headers `top-[53px] md:top-0` (or replace per-page mobile titles cleanly via `AppShell`).

3. **[HIGH] Stale `postsById` closure in `PostDetail` `useSSE` `onDone` under-counts concurrent AI replies**
   - **Evidence:** `frontend/src/pages/PostDetail.tsx:133–146`
   - **Detail:** `onDone` reads `postsById[focalId]` from the render closure. When two concurrent AI streams (`AI_MAX_TAGS_PER_POST=2`) finish in the same tick (e.g., cached responses), both read the old `repliesCount` and write `repliesCount + 1` instead of `+ 2`.

4. **[HIGH] AI Profile defaults to empty `Posts` tab (`"3 posts"` above `"No posts yet"`)**
   - **Evidence:** `frontend/src/pages/Profile.tsx:25`, `backend/src/controllers/users.controller.ts:179–182`, `backend/src/controllers/explore.controller.ts:56–65`; confirmed live on `/profile/grok`
   - **Detail:** `postsCount` counts all non-deleted, non-failed posts (`3` for `@grok`), while `GET /api/users/:handle?tab=posts` filters `parentPostId: null`. Because AI bots only create replies, `/profile/grok` lands on `Posts` showing `"3 posts"` directly above `"No posts yet"`, while `Replies` holds all 3 items.

5. **[MEDIUM] Dead focal Reply button & un-dismissible focal Repost menu in `PostDetail`**
   - **Evidence:** `frontend/src/pages/PostDetail.tsx:454–460, 462–499` vs. `frontend/src/components/post/PostCard.tsx:54–63, 235–238`
   - **Detail:** The focal post's Reply button has no `onClick` handler to focus the reply composer, and its Repost/Quote dropdown lacks outside-click and `Escape` dismissal.

6. **[MEDIUM] Cross-profile navigation in `Profile.tsx` leaks previous user's profile & tab**
   - **Evidence:** `frontend/src/pages/Profile.tsx:25, 36–71, 308–388`
   - **Detail:** Navigating `/profile/alice` → `/profile/bob` retains Alice's header/bio/tab while Bob's request is in flight. Also, the Edit Profile modal lacks `Escape` dismissal.

7. **[MEDIUM] Concurrent `AuthContext.toggleFollow` race condition**
   - **Evidence:** `frontend/src/context/AuthContext.tsx:153–219`
   - **Detail:** Captures whole `prevUser` / `prevSuggestions` snapshots and rolls back wholesale in `catch`, corrupting `followingCount` and undoing a parallel follow if two suggested users are toggled rapidly and one fails.

8. **[MEDIUM] `Home` tab switch shows prior tab's posts while loading & `sinceRef` edge cases**
   - **Evidence:** `frontend/src/pages/Home.tsx:77–79, 167, 193`, `FeedContext.tsx:216–236`, `usePolling.ts:18`
   - **Detail:** Switching `For You` ↔ `Following` keeps old `feedIds` visible until the response returns (skipping skeleton loading); `Browse For You` button omits `setFocusedIndex(null)` / `clearPending()`; modal/quote posts update `feedIds` without advancing `sinceRef.current`, triggering `"Show 1 new post"` for the user's own post; `usePolling` never resets `pendingCount` to `0` when count drops back to `0`.

9. **[MEDIUM] `PostComposer` impure state updater & `@` autocomplete excludes followed users**
   - **Evidence:** `frontend/src/components/post/PostComposer.tsx:77–83, 106–108`; `backend/src/controllers/users.controller.ts:136`
   - **Detail:** `setCaret(next.length)` is called inside `setContent((prev) => ...)` (runs twice in React `<StrictMode>`). Also, `mentionCandidates` comes from `/api/users/suggestions`, which filters out accounts the viewer already follows (`$nin: viewer.following`) — so `@` autocomplete suggests strangers instead of followed friends or thread authors.

10. **[MEDIUM] `Explore.tsx` keeps stale search results while typing new queries**
    - **Evidence:** `frontend/src/pages/Explore.tsx:40–41, 51–71, 141–145`
    - **Detail:** `matchedUsers` / `matchedPostIds` are not cleared when a new search begins, and clearing the input leaves `activeQuery` lingering on `debouncedQuery` for `150ms`.

11. **[LOW] Additional Frontend Polish & Edge Cases**
    - `frontend/src/hooks/useSSE.ts:179` & `PostDetail.tsx:68–83`: No runtime validation on `done.post.id`; browser refresh preserves `location.state.aiPending`, re-subscribing to finished/expired streams.
    - `frontend/src/utils/tokenizer.ts:18, 84`: URL regex breaks on Wikipedia-style parentheses (`)`); fenced code blocks render the language tag (`ts`) as line 1 inside `<code>`.
    - `frontend/src/context/AuthContext.tsx:75–82`: Transient 500/network errors on `/api/auth/me` set `user = null`, forcing a redirect to `/auth` despite a valid stored user ID.
    - `frontend/src/context/FeedContext.tsx:154–156`: `next[item.repostOf.id] ?? item.repostOf` does not propagate `deleted: true` to an already-cached post.

### 2.2 UI/UX & Accessibility Findings

- **Missing `Log out` below `1280px` & Missing `Bookmarks` on `< 768px`:** `LeftSidebar.tsx:121` hides the user/logout pill with `hidden xl:flex`, and `MobileBottomNav.tsx:14–29` omits `Bookmarks` (a required screen in `PS.pdf` p. 3).
- **`J`/`K` Navigation & Guest Compose:** `Home.tsx:107–114` updates `focusedIndex` without `scrollIntoView({ block: 'nearest' })`. Signed-out guests on `/explore` or `/grok` can press `N` or click `Post` to open the Compose modal as `"Guest"` and only fail on submit.
- **Accessibility Gaps:** Clickable `<div>` user cards in `RightSidebar.tsx:114–118` and `Explore.tsx:246–249`; missing `aria-label` on `PostCard` views (`PostCard.tsx:339–342`); modals (`AppShell`, `QuoteModal`, `ConfirmModal`, `Profile`) lack focus trapping/restoration.
- **Empty States & Title Polish:** `RightSidebar` renders empty news/trends wrappers when arrays are empty; `Grok.tsx` renders an empty `<tbody>` when `recentDecisions` is empty; `PostDetail.tsx` shows no `"No replies yet"` empty state or `"Sign in to reply"` CTA for guests, and its focal quote card (`lines 415–427`) omits timestamp/AI badge/click navigation; `frontend/index.html:6` leaves `<title>X Clone</title>` static across routes.

---

## Hat 3 — Live Runtime Findings & Test Integrity Gaps

### 3.1 Live Server (`pid 20576`) vs. Current Source Differential

- Probing the already-running backend on `:5000` (`pid 20576`, started `13:41:50` before `14:47` workspace/build updates) returned `500 INTERNAL_ERROR` on `POST /api/posts` and on `NotificationModel.create()` inside `POST /api/posts/:id/like` (while `POST /api/posts/:id/bookmark` succeeded `200`).
- Booting a fresh Express instance from current `backend/src/app.ts` against the same MongoDB/Redis returned `201 Created` cleanly on `POST /api/posts`.
- **Actionable Takeaway:** Restart the stale dev process before any demo, and fix the `togglePostArrayField` / `followToggle` partial-write bug (Hat 1/Hat 3 #3) so a notification error can never corrupt state.

### 3.2 Test Suite Blind Spots (`vitest run`: 13 files, 79 tests)

- **Backend Integration Gap:** `tests/backend/feed-tombstones.test.ts:113–272` mocks all 4 Mongoose models in JS; `tests/backend/cache-circuit.test.ts:14–149` uses `createFakeRedis`; `tests/backend/orchestrator-providers.test.ts` stubs DB callbacks and `fetch`. **Zero tests** execute real Express routes (`auth`, `users`, `explore`, `notifications`, `posts` CRUD), real Mongoose schemas/indexes, real Redis (`redis@4.7.0`), or `npm run seed`.
- **Frontend Mocking Blind Spot:** `tests/frontend/*.test.tsx` mocks `globalThis.fetch` completely, masking contract/UI mismatches such as the `/profile/grok` empty `Posts` tab and `AppShell` modal `aiPending` drop.

---

## Cross-Hat Product & Plan Alignment (`PS.pdf`, `AGENTS.md`, `docs/DESIGN.md`)

| Requirement / Constraint | Reference | Observed Implementation vs. Spec |
| --- | --- | --- |
| **Web Track, Task A Scope & Prohibitions** | `PS.pdf` pp. 1–2; `AGENTS.md §1`; `DESIGN.md §1.1` | **Aligned:** Text-only, Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`), no dark-mode toggle, no media uploads, no JWT/OAuth/cookies, no WebSockets, `@grok` (auto-router) distinct from `@groq` (direct Groq). |
| **All 9 Required Screens** | `PS.pdf` p. 3; `DESIGN.md §6.4` | **Aligned with Responsive Gaps:** All 9 pages exist, but mobile `<768px` lacks `Bookmarks` nav and suffers sticky header occlusion; `<1280px` lacks `Log out`. |
| **26 REST/SSE Endpoints & Seed** | `PS.pdf` pp. 3–5; `DESIGN.md §2.4, §3.2` | **Aligned with Minor Defects:** All 26 endpoints exist; `backend/seed.js` + `seed.ts` idempotently seed 10 users (4 AI + 6 human) and 28 posts. Fix `seed.ts:772` notification target and `users.controller.ts` `onboarding` / `getProfile` populate. |
| **Dead Code Removal** | `AGENTS.md §4`; `DESIGN.md §0.1` | **Minor Distortion:** `frontend/src/mocks/seedData.ts` (1,066 lines) is unused in `frontend/src/` (only imported by `tests/frontend/`); `PostDetail.tsx` retains dead `nestedReplyIdsByParent` state (`lines 50, 150–157, 171–178, 568–595`). |
| **Git / Repo Hygiene** | `DESIGN.md §0.4`; `AGENTS.md §3` | **Plan Distortion:** `AGENTS.md`, `CLAUDE.md`, `docs/DESIGN.md`, `docs/PS.pdf`, and `docs/superpowers/` remain tracked in Git (`AGENTS.md`/`CLAUDE.md` missing from `.gitignore`). |
| **Architecture Note PDF (Stage 4/5)** | `PS.pdf` p. 6 (`Task A Deliverables`); `DESIGN.md §1.3` | **Missing Deliverable:** No 1–2 page Architecture Note PDF exists in the repo (`docs/` only contains `DESIGN.md` and `PS.pdf`). |

---

## Hackathon Enhancement Ideas (Flashy, Memorable & Prioritized)

### Section A — PS-Compliant Ideas *(Strictly within `PS.pdf` + `AGENTS.md` Constraints)*
*(Text-only, X Light Theme, `x-user-id`, SSE + polling, free-tier Gemini/Groq/OpenRouter, Redis)*

1. **Live "Flight Recorder" Step Strip Inside `StreamingReplyCard`** (`frontend/src/components/post/StreamingReplyCard.tsx`)
   - Render the incoming SSE `meta` payload (`provider`, `model`, `category`, `routingReason`, `stickinessApplied`, `contextTurns`, `siblingCount`, `checkpointMode`, `cacheHit`) as a crisp 2-step status pill before tokens arrive (e.g., `1. Context: 4 turns + 2 siblings (B2: llm)` → `2. Routed: gemini-2.5-flash · coding (+3 sticky)`). Turns initial TTFT latency into a live showcase of Stage 4 engineering.
2. **One-Click "Inspect Thread in Grok Lab" & Thread Picker** (`GrokXRayPill.tsx`, `Grok.tsx`)
   - Add a `"Test follow-up →"` link in `GrokXRayPill` jumping to `/grok?parentPostId=<post.id>`, plus a dropdown of `telemetry.recentDecisions` threads in `Test Router` so you can prove `+3` stickiness vs. `>=5` intent-shift override on stage in 5 seconds without copying 24-char ObjectIds.
3. **Side-by-Side Parallel Model Comparison Toggle (`@grok @groq`)** (`PostDetail.tsx`)
   - When a post triggers 2 parallel AI replies, offer a `"Compare side-by-side"` toggle rendering both `StreamingReplyCard`/`PostCard` replies in a clean 2-column `#EFF3F4`-bordered split view with live latency/token metrics (`Groq 290ms vs Gemini 840ms`).
4. **Multi-Persona Demo Switcher (`Auth.tsx` & `LeftSidebar.tsx`)**
   - Add quick-fill chips for 3–4 seeded accounts (`@iitg_dev`, `@sys_notes`, `@campus_pulse`, all `password123`) on `/auth` and a `"Switch demo user"` menu item in the sidebar user pill so live demos of notifications, follows, and `Only visible to you` `FailedReplyCard`s require zero typing.
5. **Live Redis Fail-Open & Mongo Health Badge in `/grok`** (`Grok.tsx`)
   - Poll `/api/health` on mount/refresh in `Grok Command Center` to display `MongoDB: Connected` and `Redis: Connected / Fail-Open Bypass` alongside `Provider Circuit Health`, visually proving Stage 5 resilience when stopping Redis mid-demo.
6. **Keyboard Shortcuts Cheat-Sheet Modal (`?`) + `J`/`K` Auto-Scroll + `Enter` Open** (`useKeyboardShortcuts.ts`, `AppShell.tsx`, `Home.tsx`)
   - Pressing `?` opens a compact Light Theme shortcut legend (`N`, `/`, `J`/`K`, `L`, `Enter`, `Esc`), making keyboard navigation feel authentic to desktop X.

### Section B — Stretch Ideas *(Explicitly Beyond `PS.pdf` & `AGENTS.md` Constraints)*
*(Do **not** implement for the current Task A submission unless constraints are relaxed; documented as future post-hackathon evolution)*

1. **WebSocket / Multiplexed Live Timeline & Notification Push** — *Violates `AGENTS.md §1` / `DESIGN.md §1.1` ("no WebSockets").*
2. **JWT + HttpOnly Refresh Cookies & GitHub/Google OAuth** — *Violates `AGENTS.md §1` / `DESIGN.md §1.1` ("no JWT/OAuth/cookies").*
3. **Image / Diagram Uploads & Executable Code Sandboxes** — *Violates `AGENTS.md §1` ("strictly within text-only scope: no image/media uploads").*
4. **Service-Worker Web Push / OS Notifications** — *Violates `AGENTS.md §1` ("no OS push notifications").*
5. **Dark / Dim Mode Theme Switcher** — *Violates `AGENTS.md §1` ("No dark-mode toggle").*

---

## Prioritized Pre-Submission Action Plan

1. **P0 (Correctness & Security):** Fix `retryFailedPost` race (`orchestrator.ts:351, 1060`), reject `user.isAI` in `resolveAuthUser` (`middleware/auth.ts:16, 31`), isolate `createNotification()` in `try/catch` (`posts.controller.ts:132`, `users.controller.ts:315`), wire `aiPending` navigation in `AppShell.tsx:59–69`, and fix mobile sticky header overlap (`AppShell.tsx:77–92`).
2. **P1 (UX & Resilience):** Fix `PostDetail` `postsById` closure (`PostDetail.tsx:133–146`), default AI profiles to `replies` (`Profile.tsx:25`), fix focal Reply/Repost handlers (`PostDetail.tsx:454–499`), raise `CIRCUIT_PROBE_SEC` to `30s` (`cache.service.ts:26`), add Redis-offline in-memory rate-limit fallback (`cache.service.ts:430`), and prevent mid-stream parent hard-delete orphaning (`feed.service.ts`).
3. **P2 (Polish, Hygiene & Deliverables):** Expose `Log out` `<1280px` & `Bookmarks` `<768px`, fix `seed.ts:772` notification target & `getProfile` populate (`users.controller.ts:194, 227`), guard `onboarding` against already-onboarded handle changes, add at least 1 real Supertest/Express+Mongo smoke test, clean up tracked agent/doc files per `DESIGN.md §0.4`, and export the **1–2 page `docs/architecture-note.pdf`** required by `PS.pdf` p. 6.
