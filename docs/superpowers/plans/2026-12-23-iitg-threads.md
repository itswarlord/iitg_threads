# IITG Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform the X Clone (`@grok` multi-LLM) into **IITG Threads** — a campus-only microblogging app for IIT Guwahati with roll-number signup + owner-visible roll number, student flairs (`hostel`, `branch`, `yearLabel`, `verified`), 6 post topic channels with channel-scoped Redis snapshot caching, campus-grounded AI master prompt + XML metadata, a dedicated **Campus Notices + Campus Trending** right column, and rich Thunderbird-sourced club/body + student dorm seed data.

**Architecture:** End-to-end typed extension of the existing `shared/` → `backend/` (Express + Mongoose + Redis fail-open) → `frontend/` (React + Tailwind X Light Theme) stack on branch `feat/iitg-threads`, keeping all Stage 1–5 engine invariants intact.

**Tech Stack:** TypeScript, Zod, Express, Mongoose, Redis, React 18, Vite, Tailwind CSS, `lucide-react`, Vitest, Testing Library.

**Spec:** [2026-12-23-iitg-threads-design.md](../specs/2026-12-23-iitg-threads-design.md)

## Global Constraints
- Text-only posts (280 chars human, 2000 chars AI); no image/media uploads, no OS push notifications, no WebSockets.
- X Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`) and responsive 3-column layout; no dark-mode toggle.
- Header-based `x-user-id` auth (`x-user-handle` fallback); no JWT, OAuth, or cookies; `bcryptjs` `passwordHash` with `select: false`; Zod `.strict()`.
- Keep `@grok` (auto-router) and `@groq` (direct Groq API) distinct.
- Never commit personal emails, real student names/roll numbers, phone numbers, private URLs, `.env`, or secrets.
- `backend/seed.js` stays working and idempotent via `npm run seed`; keep `@iitg_dev` / `password123` as demo login account.
- Work on branch `feat/iitg-threads` (do not commit directly to `main`).

## Review Focus
1. **Owner-only `rollNumber` leakage:** Public `GET /api/users/:handle`, `GET /api/users/suggestions`, `GET /api/search`, and `PostDTO.author` must never emit `rollNumber`; only self-scoped responses (`/api/auth/signup`, `/api/auth/login`, `/api/auth/me`, `/api/users/onboarding`, `/api/users/profile`) include it.
2. **Self-labeling privilege escalation:** Students must not be able to pass `Club`, `Official`, or `Campus` via `onboardingSchema` or `updateProfileSchema` (display-only values reserved for seeded `verified` accounts).
3. **Channel snapshot cache cross-contamination & invalidation:** Paginating `?channel=academics` must not reuse the `all` snapshot, and creating/deleting a post in `hostels` must invalidate both `feed:foryou:latest` and `feed:foryou:hostels:latest`.
4. **Blank-query channel browsing:** Clicking a `PostCard` channel chip navigates to `/explore?channel=<channel>` with no `q`; both `GET /api/search` and `Explore.tsx` must return recent posts for that channel instead of an empty state.
5. **XML injection via campus metadata:** Malicious or odd values in `channel` or `flair` must pass through `escapeContextDelimiters()` before entering `<root_post>` or speaker prefixes in `buildContext()`.

---

### Task 1: Shared Campus Constants, DTOs & Zod Schemas (`@shared`)

**Files:**
- Modify: `shared/src/dtos.ts`
- Modify: `shared/src/schemas.ts`
- Test: `tests/backend/shared-schemas.test.ts`

**Interfaces:**
- Produces: `POST_CHANNELS`, `PostChannel`, `CHANNEL_META`, `STUDENT_HOSTELS`, `STUDENT_BRANCHES`, `STUDENT_YEARS`, `IITG_HOSTELS`, `IITG_BRANCHES`, `IITG_YEARS`, `UserFlairDTO`, `RollLookupDTO`, `ROLL_NUMBER_REGEX`, updated `UserSummaryDTO` (`flair?`, `verified?`), updated `UserDTO` (`rollNumber?`), updated `PostDTO` (`channel: PostChannel`), updated `signupSchema`, `onboardingSchema`, `updateProfileSchema`, `createPostSchema`, `RESERVED_HANDLES`.

- [ ] **Step 1: Add failing schema tests in `tests/backend/shared-schemas.test.ts`**
  - Verify `signupSchema` requires `rollNumber` (normalized uppercase, 6–12 alphanumeric), rejects missing/invalid `rollNumber`, rejects extra keys.
  - Verify `onboardingSchema` & `updateProfileSchema` accept valid `STUDENT_*` flair or `''` (clear), allow flair-only `updateProfileSchema`, and reject display-only values `'Official'`, `'Club'`, `'Campus'`.
  - Verify `createPostSchema` defaults `channel` to `'general'`, accepts all 6 `POST_CHANNELS`, rejects unknown channel.
  - Verify `RESERVED_HANDLES` includes `'channels'`, `'threads'`, `'iitg'`, `'settings'`.
- [ ] **Step 2: Run Vitest on `tests/backend/shared-schemas.test.ts` (expect FAIL)**
- [ ] **Step 3: Implement shared constants, DTO fields, and Zod schemas in `shared/src/dtos.ts` and `shared/src/schemas.ts`**
  - Keep `shared/src/index.ts` re-exporting `*` from both files.
- [ ] **Step 4: Run Vitest on `tests/backend/shared-schemas.test.ts` (expect PASS)**
- [ ] **Step 5: Commit `feat(shared): add IITG Threads channels, flairs, and rollNumber schemas`**

---

### Task 2: Dummy Roll Directory, User Model & Auth/Profile APIs

**Files:**
- Create: `backend/src/data/rollDirectory.ts`
- Modify: `backend/src/models/User.ts`
- Modify: `backend/src/utils/serialize.ts`
- Modify: `backend/src/controllers/auth.controller.ts`
- Modify: `backend/src/routes/auth.routes.ts`
- Modify: `backend/src/controllers/users.controller.ts`
- Test: `tests/backend/roll-and-users.test.ts`

**Interfaces:**
- Consumes: `ROLL_NUMBER_REGEX`, `RollLookupDTO`, `UserDTO`, `UserSummaryDTO`, `SignupInput`, `OnboardingInput`, `UpdateProfileInput`.
- Produces: `SEEDED_ROLL_DIRECTORY`, `SAMPLE_SIGNUP_ROLLS` (guaranteed unregistered fake roll numbers for `/auth` quick-fill), `lookupRollProfile(rawRoll: string): RollLookupDTO`, `GET /api/auth/roll/:rollNumber`, `serializeUser(doc, viewerId?, postsCount?, includeSelfFields?)`.

- [ ] **Step 1: Write failing tests in `tests/backend/roll-and-users.test.ts`**
  - `lookupRollProfile` returns exact seeded match (`matched: true`) for seeded directory entry.
  - `lookupRollProfile` returns deterministic name/branch/hostel/year (`matched: false`) for arbitrary valid roll number (two calls return identical result; branch inferred from IITG dept codes `01`/`02`/`21`/`22`, year from `22`-`25` prefix).
  - `serializeUser` omits `rollNumber` by default and includes it only when `includeSelfFields === true`; always omits `passwordHash`; emits `flair` only when non-empty and `verified: true` only when true.
  - `serializeUserSummary` emits `flair`/`verified` and never emits `rollNumber`.
- [ ] **Step 2: Run test to verify FAIL**
- [ ] **Step 3: Implement `rollDirectory.ts`, `User.ts` (`rollNumber` unique sparse `select: false`, `hostel`, `branch`, `yearLabel`, `verified`), `serialize.ts`, `auth.controller.ts` (`lookupRoll`, `signup` duplicate `rollNumber` check + prefill + `includeSelfFields: true` on `signup`/`login`/`me`), `auth.routes.ts`, and `users.controller.ts` (`onboarding`/`updateProfile` flair persistence + clear-to-undefined + `includeSelfFields: true` + `getUserByHandle` public response without `rollNumber`)**
  - Normalize `''` flair values to `undefined` in `onboarding` and `updateProfile`.
  - Keep `getUserByHandle`, `getSuggestions` explicitly NOT selecting or emitting `rollNumber`.
- [ ] **Step 4: Run test to verify PASS**
- [ ] **Step 5: Commit `feat(auth): add dummy roll-number lookup, owner-only rollNumber, and user flairs`**

---

### Task 3: Post Channels, Channel-Scoped Redis Snapshots & Campus Explore/Trends

**Files:**
- Modify: `backend/src/models/Post.ts`
- Modify: `backend/src/services/cache.service.ts`
- Modify: `backend/src/services/feed.service.ts`
- Modify: `backend/src/controllers/posts.controller.ts`
- Modify: `backend/src/controllers/explore.controller.ts`
- Test: `tests/backend/feed-tombstones.test.ts` and `tests/backend/cache-circuit.test.ts`

**Interfaces:**
- Consumes: `POST_CHANNELS`, `PostChannel`, `serializePost`.
- Produces: `channel` on `Post`, `POST_POPULATE_PATHS` including `hostel branch yearLabel verified`, `getForYouFeed(viewerId, cursor?, limit?, cache?, channel?)`, `getFollowingFeed(viewerId, cursor?, limit?, channel?)`, `countNewRootPosts(tab, viewerId, sinceIso, channel?)`, `ForYouFeedCacheAdapter` optional `channel` param, `invalidateForYouLatest(channel?)`, `GET /api/posts/feed?channel=...`, `GET /api/search?q=&type=&channel=`.

- [ ] **Step 1: Add failing tests for channel-scoped snapshot keys, invalidation (`all` + specific channel), `serializePost` default channel, and blank-query `search` with `channel !== 'all'`**
- [ ] **Step 2: Run affected backend tests (expect FAIL)**
- [ ] **Step 3: Implement `Post.ts`, `serialize.ts` (`channel: doc.channel ?? 'general'`), `cache.service.ts` (`feed:foryou:<channel>:latest` while keeping `feed:foryou:latest` for `'all'`), `feed.service.ts` (channel filtering + updated `POST_POPULATE_PATHS`), `posts.controller.ts` (validate `?channel=`, inherit `parent.channel` on reply, invalidate affected channel on create/delete), and `explore.controller.ts` (blank-`q` channel browse, flair fields in user search `$or`, campus `NEWS_PRIORITY_HANDLES` & trend/news categories)**
- [ ] **Step 4: Run `feed-tombstones.test.ts` and `cache-circuit.test.ts` (expect PASS)**
- [ ] **Step 5: Commit `feat(feed): add topic channels, channel-scoped snapshot cache, and campus explore`**

---

### Task 4: Campus-Aware Master AI Prompt & XML Context Metadata

**Files:**
- Modify: `backend/src/services/llm/context.ts`
- Test: `tests/backend/context-checkpoint.test.ts`

**Interfaces:**
- Consumes: `PostChannel`, `escapeContextDelimiters`.
- Produces: IITG-grounded `SYSTEM_PROMPT` (with anti-hallucination rule) and `buildContext()` embedding escaped `channel` attribute on `<root_post>` and compact escaped author flair on speaker prefixes.

- [ ] **Step 1: Add failing tests in `tests/backend/context-checkpoint.test.ts`**
  - Verify `systemPrompt` mentions IIT Guwahati / IITG Threads context and explicitly prohibits inventing dates, mess menus, deadlines, or room numbers not in the thread.
  - Verify `buildContext` renders `<root_post channel="academics">` and `[@iitg_dev (CSE · Kapili · 3rd Year)]:` for students with flair, keeps `[@grok]:` without flair for AI authors, and neutralizes injected XML delimiters inside `flair` or `channel`.
- [ ] **Step 2: Run `context-checkpoint.test.ts` (expect FAIL)**
- [ ] **Step 3: Update `SYSTEM_PROMPT`, `ContextAuthorRef`, `ContextPostNode`, `defaultFetchPostById`, `defaultFetchDirectReplies`, and XML formatting in `backend/src/services/llm/context.ts`**
- [ ] **Step 4: Run `context-checkpoint.test.ts` (expect PASS)**
- [ ] **Step 5: Commit `feat(ai): ground master system prompt and XML context in IITG campus metadata`**

---

### Task 5: Campus Seed Data (Thunderbird Public Notices + Club & Dorm Posts)

**Files:**
- Modify: `backend/src/seed.ts`
- Modify: `frontend/src/mocks/seedData.ts`
- Test: Verify via `npm run typecheck` and double-run `npm run seed` idempotency (when Mongo is reachable)

**Interfaces:**
- Produces: 16 idempotent accounts (4 AI + 9 verified IITG clubs/boards + 3 students, every user with posts), 32–36 campus posts across all 6 channels including fun student dorm/hostel threads, deep 9+ turn checkpointed thread, quote reposts, `AIMessageMeta` samples, and targeted cleanup of retired seed handles (`sys_notes`, `quant_daily`, `indie_builder`, `tech_wire`) and retired `seedKey`s.

- [ ] **Step 1: Rewrite `backend/src/seed.ts` with the 16 accounts (zero `rollNumber` on seeded accounts so sample Sign Up roll numbers never collide) and 32–36 sanitized campus posts**
  - Club/board posts drawn from anonymized public Thunderbird notices (`@acad_office`, `@swc_iitg`, `@coding_club`, `@fec_iitg`, `@tech_board`, `@sports_board`, `@hab_updates`, `@placement_cell`, `@campus_pulse`).
  - Fun student dorm posts from `@iitg_dev` (Kapili), `@priya_ece` (Subansiri), and `@rohan_dsai` (Brahmaputra) — late-night Khoka runs, Lohit laundry banter, winter fog cycle rides, exam-grade reactions, hostel chai threads, Lost & Found.
  - Preserve deep 9+ turn branch with `contextCheckpoint` and sample `@grok`/`@gemini`/`@groq`/`@openrouter` replies.
  - Cleanly remove retired generic seed accounts (`sys_notes`, `quant_daily`, `indie_builder`, `tech_wire`) and stale `seed-*` keys not in the new set.
- [ ] **Step 2: Mirror campus accounts, channels, flairs, and campus posts in `frontend/src/mocks/seedData.ts`**
- [ ] **Step 3: Commit `feat(seed): reseed IITG Threads clubs, Thunderbird notices, and dorm life posts`**

---

### Task 6: Frontend Rebrand, Auth/Onboarding, Flairs, Channels & Campus Trending UI

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/src/utils/format.ts` (add `formatUserFlair`)
- Modify: `frontend/src/context/AuthContext.tsx` (signup takes `rollNumber`, adds `lookupRoll`)
- Modify: `frontend/src/context/FeedContext.tsx` (feed `channel` param, `createPost` takes `channel`)
- Modify: `frontend/src/components/layout/AppShell.tsx`
- Modify: `frontend/src/components/layout/LeftSidebar.tsx`
- Modify: `frontend/src/components/layout/RightSidebar.tsx` (**Campus Notices** + **Campus Trending**)
- Modify: `frontend/src/components/post/PostComposer.tsx` (channel picker + contextual placeholder)
- Modify: `frontend/src/components/post/PostCard.tsx` (verified badge, compact flair, non-`general` channel chip linking to `/explore?channel=...`)
- Modify: `frontend/src/pages/Auth.tsx` (Roll Number + User ID + Password + debounced lookup preview + clickable sample rolls + `Happening at IITG`)
- Modify: `frontend/src/pages/Onboarding.tsx` (prefilled name/flair + student-only dropdowns + owner roll display + preselect `@grok`, `@campus_pulse`, `@swc_iitg`)
- Modify: `frontend/src/pages/Home.tsx` (channel filter strip synced with feed)
- Modify: `frontend/src/pages/Explore.tsx` (channel filter strip + blank-query channel browse + **Campus Notices** / **Campus Trending** headings)
- Modify: `frontend/src/pages/Profile.tsx` (flair chips, verified badge, owner-only Roll Number with "Only visible to you", edit modal flair dropdowns)
- Modify: `frontend/src/pages/Grok.tsx` (`IITG Threads` copy + 3 IITG router-tester sample prompts)
- Modify: `README.md`
- Test: update & add tests in `tests/frontend/` (`pages.test.tsx`, `core-components.test.tsx`, `api-wiring.test.tsx`, etc.)

- [ ] **Step 1: Implement `formatUserFlair`, `AuthContext`, `FeedContext`, layout components (`AppShell`, `LeftSidebar`, `RightSidebar`, `index.html`)**
- [ ] **Step 2: Implement `PostComposer`, `PostCard`, `Auth`, `Onboarding`, `Home`, `Explore`, `Profile`, `Grok`**
- [ ] **Step 3: Update & add frontend tests covering Roll No lookup signup, owner-only Roll No display on Profile, flair display, verified badge, channel picker & filter strip, blank-query channel browse on Explore, and Campus Trending headings**
- [ ] **Step 4: Run `npm run typecheck`, `npm test`, and `npm run build` — fix any issues until all pass**
- [ ] **Step 5: Update `README.md` with `IITG Threads`, sample roll numbers, and demo credentials**
- [ ] **Step 6: Commit `feat(ui): rebrand to IITG Threads with flairs, channels, roll signup, and campus trending`**

---

### Task 7: Final End-to-End Verification & Seed Idempotency Check
- [ ] Run `npm run typecheck && npm test && npm run build`
- [ ] Run `npm run seed` twice (if MongoDB is running locally) and verify zero duplicates and all 6 channels populated; smoke-check `/api/auth/roll/230101042`, `/api/posts/feed?channel=academics`, `/api/trends`.
- [ ] Check `git status` and `git diff --stat` to confirm no secrets, personal data, scratch files, or unintended edits.
