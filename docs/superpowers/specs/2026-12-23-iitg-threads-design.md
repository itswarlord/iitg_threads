# IITG Threads — Campus Pivot Design Document

> **Date:** 2026-12-23  
> **Target Ship:** 2026-12-23 (ahead of Dec 24 EOD Web Track Task A deadline)  
> **Size:** Project (cross-layer change across `shared/`, `backend/`, `frontend/`, `tests/`)  
> **Base Branch:** `main` (create focused feature branch `feat/iitg-threads` before implementation)

---

## 1. Intent & Why

Transform the existing Web Track Task A X Clone (`@grok` Multi-LLM) into **IITG Threads** — a campus-only microblogging platform for IIT Guwahati students, clubs, and campus bodies — while preserving every working Stage 1–5 architectural feature (`@grok` deterministic auto-routing, parallel multi-tagging, 2-tier tree-safe context windows, SSE streaming with replay buffer, Redis snapshot pagination, 3-state circuit breakers, self-pruning tombstones, and security hardening).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Rebrand the entire UI and copy to **IITG Threads** while keeping X’s Light Theme and 3-column layout.
- Keep login as `username` (or `@handle`) + `password`; update signup to accept **Roll Number + User ID (`username`) + Password** with a live dummy roll-number lookup showing a student name preview (and pre-filling `/onboarding`).
- Add structured **User Flairs** (`hostel`, `branch`, `yearLabel`, optional `verified` badge for official clubs/bodies) visible on posts, profiles, search, and suggestions, and editable on profile.
- Add **Post Topic Channels** (`general`, `academics`, `hostels`, `clubs`, `placements`, `lostfound`) with composer picker, card chip badges, channel filter strip on `Home`, `?channel=` support on `GET /api/posts/feed` and `GET /api/search`, and channel-scoped Redis snapshot cache keys.
- Ground **all AI agents** (`@grok`, `@gemini`, `@groq`, `@openrouter`) in IIT Guwahati context inside the master `SYSTEM_PROMPT`, plus inject sanitized post `channel` and author `flair` inside `buildContext()` XML framing.
- Reseed `backend/src/seed.ts` (and `frontend/src/mocks/seedData.ts`) with real IITG clubs/boards sourced from sanitized public Thunderbird campus notices (SWC, Coding Club, FEC, Technical Board, Sports Board, HAB, Academic Office, CCD, Campus Pulse + 3 students + 4 AI = 16 accounts total, every user having campus posts) and 32+ diverse posts across all 6 channels, preserving the deep 9+ turn checkpointed branch and `AIMessageMeta` samples.
- Replace generic `Today’s News` / `What’s happening` in the right column and `Explore` with a dedicated **Campus Notices** + **Campus Trending** column.

### Non-Goals
- No real IITG SSO / OTP / email verification / JWT / OAuth / cookies (header-based `x-user-id` auth stays per PS).
- No image/media uploads, OS push notifications, or WebSockets.
- No separate `/events`, `/notices`, `/mess-menu`, or anonymous confessions subsystems.
- No dark-mode toggle or palette changes away from X’s Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`).
- No merging of `@grok` (auto-router) and `@groq` (direct Groq API).

### Anti-Goals (Would make this a failure even if it technically works)
- Breaking existing Stage 4/5 guarantees (SSE streaming, replay buffer, Redis fail-open, snapshot pagination immutability, circuit breakers, tombstones, rate limiting).
- Committing real student roll numbers, personal emails, phone numbers, or private inbox content to Git or `seed.ts`.
- Cluttering `PostCard` with heavy colorful badges or "AI-slop" gradients that destroy X’s crisp Light Theme aesthetic.
- Letting AI agents hallucinate fake campus dates, mess menus, or room numbers not present in the thread.

---

## 3. Hard Constraints (from `AGENTS.md` & `docs/DESIGN.md`)
- Text-only posts (280 chars human, 2000 chars AI).
- X Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`) and responsive 3-column layout.
- Header-based `x-user-id` auth (`x-user-handle` fallback); `bcryptjs` `passwordHash` with `select: false`; Zod `.strict()`.
- `backend/seed.js` remains working and idempotent via `npm run seed`.
- Keep `@iitg_dev` / `password123` working as the demo login account (matches `README.md`, `Auth.tsx`, and existing test fixtures).
- Ship cleanly with `npm run typecheck`, `npm test`, and `npm run build` passing.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **1. Lean Campus Pivot** | Rebrand to `IITG Threads`, roll-no lookup signup, campus seed data, updated trend buckets, campus `SYSTEM_PROMPT`. | Fastest and lowest regression risk, but posts remain flat with no topic channels or student flair identity. | Not picked |
| **2. Campus Pivot + Topic Channels & User Flairs** | Everything in Approach 1, plus `channel` on `Post` (filter strip on `Home`/`Explore`, composer picker, channel-scoped Redis snapshots) and `hostel`/`branch`/`yearLabel`/`verified` flair on `User` (pre-filled from roll lookup, shown on cards/profiles, injected into LLM context). | Touches `shared/`, models, `feed.service.ts`, `cache.service.ts`, `context.ts`, `seed.ts`, key UI components, and tests — clearly manageable today while making it genuinely feel like "Twitter for IITG". | **Selected by user** |
| **3. Full Campus Super-App** | Separate MongoDB `RollDirectory` collection, `/notices`, `/events`, hostel-restricted feeds, anonymous confessions. | High regression risk and stretches Task A hard constraints right before Dec 24 EOD. | Dropped |

---

## 5. Detailed Design

### 5.1 Shared Contract (`shared/src/dtos.ts` & `shared/src/schemas.ts`)

Add single-source-of-truth campus constants and types exported from `@shared`:

- **Channels (`PostChannel`):**
  ```ts
  export const POST_CHANNELS = [
    'general',
    'academics',
    'hostels',
    'clubs',
    'placements',
    'lostfound',
  ] as const;
  export type PostChannel = (typeof POST_CHANNELS)[number];

  export const CHANNEL_META: Record<PostChannel, { label: string; placeholder: string }> = {
    general: { label: 'General', placeholder: "What's happening on campus?" },
    academics: { label: 'Academics', placeholder: 'Course code, doubt, or exam note… Tag @grok' },
    hostels: { label: 'Hostels', placeholder: 'Hostel update, mess note, or maintenance alert…' },
    clubs: { label: 'Clubs & Fests', placeholder: 'Club event, workshop, or fest announcement…' },
    placements: { label: 'Placements', placeholder: 'Intern, placement prep, OA tip, or CCD update…' },
    lostfound: { label: 'Lost & Found', placeholder: 'Item, last seen location, and how to reach you…' },
  };
  ```
- **User Flair (`UserFlairDTO`):**
  - **Student-editable options (validated by `onboardingSchema` & `updateProfileSchema`):**
    - `STUDENT_HOSTELS`: `Kapili`, `Brahmaputra`, `Lohit`, `Umiam`, `Barak`, `Manas`, `Dihing`, `Kameng`, `Disang`, `Siang`, `Subansiri`, `Dhansiri`, `Gaurang`, `Married Scholars`
    - `STUDENT_BRANCHES`: `CSE`, `DS&AI`, `MnC`, `ECE`, `EEE`, `ME`, `CE`, `CL`, `BT`, `EP`, `Design`, `CH`, `HSS`
    - `STUDENT_YEARS`: `1st Year`, `2nd Year`, `3rd Year`, `4th Year`, `MTech`, `MSc`, `PhD`
  - **Display-only flair values (reserved for seeded `verified: true` campus bodies/clubs — *our call* so regular students cannot self-label as Official/Club):**
    - `Campus` (hostel), `Club` (branch/yearLabel), `Official` (yearLabel)
  - Full exported display lists (`IITG_HOSTELS`, `IITG_BRANCHES`, `IITG_YEARS`) include both; student forms and Zod schemas accept only the `STUDENT_*` subsets (plus `''` to clear).
  ```ts
  export interface UserFlairDTO {
    hostel?: string;
    branch?: string;
    yearLabel?: string;
  }
  ```
- **DTO updates:**
  - `UserSummaryDTO`: add optional `flair?: UserFlairDTO` and `verified?: boolean`.
  - `UserDTO`: inherits `flair?` and `verified?`. Add optional owner-only `rollNumber?: string` (**never** set on `UserSummaryDTO` or public profile/search/suggestions responses — only returned on owner-scoped auth/onboarding/profile-update endpoints when `includeSelfFields: true` is passed to `serializeUser`).
  - `PostDTO`: add `channel: PostChannel` (defaults to `'general'` when serializing legacy docs lacking the field).
  - New `RollLookupDTO`:
    ```ts
    export interface RollLookupDTO {
      rollNumber: string;
      name: string;
      hostel: string;
      branch: string;
      yearLabel: string;
      matched: boolean; // true = exact hit in dummy seed directory; false = deterministic placeholder
    }
    ```
- **Zod schema updates (`shared/src/schemas.ts`):**
  - `ROLL_NUMBER_REGEX = /^[A-Z0-9]{6,12}$/` (normalized `.trim().toUpperCase()`).
  - `signupSchema`: add required `rollNumber` (`z.string().trim().toUpperCase().regex(ROLL_NUMBER_REGEX, ...)`), keep `username` and `password`.
  - `userFlairSchema` (strict optional object validating `hostel`, `branch`, `yearLabel` against the exported lists — empty string treated as cleared/`undefined`).
  - `onboardingSchema`: add optional `hostel`, `branch`, `yearLabel` (accepting `''` or a value from `STUDENT_HOSTELS` / `STUDENT_BRANCHES` / `STUDENT_YEARS`).
  - `updateProfileSchema`: add optional `hostel`, `branch`, `yearLabel` (same `STUDENT_*` subsets; allow flair-only update in the `.refine()` check).
  - `createPostSchema`: add optional `channel: z.enum(POST_CHANNELS).default('general')`.
  - `createReplySchema`: unchanged (replies inherit their parent post’s `channel` server-side).
  - `RESERVED_HANDLES`: add `'channels'`, `'threads'`, `'iitg'`, `'settings'`.

---

### 5.2 Dummy Roll-Number Directory & Auth Flow

- **New file `backend/src/data/rollDirectory.ts`:**
  - `SEEDED_ROLL_DIRECTORY`: `~16` **fake** IITG-style roll numbers (e.g., `230101042` → *Kabir Mehta*, `CSE`, `Kapili`, `3rd Year`; `220102019` → *Ananya Das*, `ECE`, `Subansiri`, `4th Year`; `240121011` → *Devansh Rao*, `DS&AI`, `Brahmaputra`, `2nd Year`; etc.). Clearly labeled as synthetic demo data.
  - `lookupRollProfile(rawRoll: string): RollLookupDTO`:
    - Normalizes `rawRoll` (`.trim().toUpperCase()`).
    - Exact match in `SEEDED_ROLL_DIRECTORY` → returns entry with `matched: true`.
    - Otherwise → **deterministically** derives a placeholder name from a small hash of `rollNumber` (pool of realistic Indian student first/last names), infers `branch` if digits match standard IITG dept codes (`01` CSE, `02` ECE, `03` ME, `04` CE, `05` BT, `06` CH, `07` CL, `08` EP, `21` DS&AI, `22` MnC, `23` EEE — defaulting to `CSE`), infers rough `yearLabel` from 2-digit admission prefix (`25`→`1st Year`, `24`→`2nd Year`, `23`→`3rd Year`, `22`→`4th Year`, else `2nd Year`), and picks a deterministic `hostel`, returning `matched: false`.
    - Determinism guarantees the name shown live on `/auth` matches what gets pre-populated on `User` and `/onboarding`.
- **New endpoint:**
  - `GET /api/auth/roll/:rollNumber` (public, regex-validated via `ROLL_NUMBER_REGEX`, returns `200 RollLookupDTO` or `400` on invalid format).
- **Updated `User` model (`backend/src/models/User.ts`):**
  - `rollNumber`: `{ type: String, trim: true, uppercase: true, select: false }` with **unique sparse index** `{ rollNumber: 1 }` (so AI accounts and legacy seeded users without roll numbers don’t collide, and two signups can’t claim the same roll number).
  - `hostel`: `{ type: String, default: undefined }`.
  - `branch`: `{ type: String, default: undefined }`.
  - `yearLabel`: `{ type: String, default: undefined }`.
  - `verified`: `{ type: Boolean, default: false }`.
- **Updated `signup` (`backend/src/controllers/auth.controller.ts`):**
  - Check uniqueness of both `username` (`409 Username is already taken`) and `rollNumber` (`409 Roll number is already registered`).
  - Call `lookupRollProfile(rollNumber)` and pre-seed `name`, `hostel`, `branch`, `yearLabel` on the newly created `User` (`onboarded: false`), so `/onboarding` opens already filled with the student's looked-up campus profile!
- **Updated `login`:** unchanged (`username` or `@handle` + `password`).
- **Updated `onboarding` & `updateProfile` (`backend/src/controllers/users.controller.ts`):**
  - Persist validated `hostel`, `branch`, `yearLabel` (allow clearing to `undefined`).
  - Invalidate profile cache on update.
- **UI (`frontend/src/pages/Auth.tsx`):**
  - Sign Up tab renders **Roll Number**, **User ID (username)**, and **Password** in that order.
  - Debounced (`250ms`) call to `GET /api/auth/roll/:rollNumber` when roll number has `>= 6` valid alphanumeric chars; renders a subtle light-tinted preview card right beneath the input showing the resolved Name + Flair (`e.g. Kabir Mehta · CSE · Kapili · 3rd Year`) and a tiny hint tag (`Directory match` vs `Demo preview`).
  - Keep **Seeded Demo Credentials** box on the left (`iitg_dev` / `password123` + **Fill Demo Account**) and add 2–3 clickable sample roll numbers on the Sign Up tab so evaluators can test the lookup in one click.
  - **UI (`frontend/src/pages/Onboarding.tsx`):** Pre-fills `name`, `hostel`, `branch`, `yearLabel` from `user` (from signup lookup). Pre-selects `@grok`, `@campus_pulse`, and `@swc_iitg` in the suggested follows list.

---

### 5.3 Post Channels, Feed Filtering & Redis Snapshot Caching

- **Model (`backend/src/models/Post.ts`):**
  - Add `channel`: `{ type: String, enum: POST_CHANNELS, default: 'general' }`.
  - Add compound index `{ channel: 1, parentPostId: 1, deletedAt: 1, createdAt: -1 }`.
- **Populate paths (`backend/src/services/feed.service.ts`):**
  - Update `POST_POPULATE_PATHS` author projections from `'_id handle name isAI aiTag'` to `'_id handle name isAI aiTag hostel branch yearLabel verified'`.
- **Serialization (`backend/src/utils/serialize.ts`):**
  - `serializeUserSummary` & `serializeUser`: emit `verified: true` when true, and `flair` object when any of `hostel` / `branch` / `yearLabel` is set.
  - `serializePost`: emit `channel: doc.channel ?? 'general'`.
  - Never include `passwordHash`; include `rollNumber` **only** when serializing the authenticated owner in self-scoped endpoints (`/api/auth/signup`, `/api/auth/login`, `/api/auth/me`, `/api/users/onboarding`, `/api/users/profile`).
- **Feed API (`GET /api/posts/feed`):**
  - Optional query param `?channel=all|general|academics|hostels|clubs|placements|lostfound` (defaults to `'all'`; invalid value returns `400 INVALID_CHANNEL`).
  - Applies `{ channel }` filter in `getForYouFeed`, `getFollowingFeed`, and `countNewRootPosts` (`since=` polling) whenever `channel !== 'all'`.
  - Also supports `channel` inside `aggregateForYouRows` pipeline `$match`.
- **Redis snapshot cache (`backend/src/services/cache.service.ts`):**
  - Keep existing key `'feed:foryou:latest'` for `channel === 'all'` (backwards-compatible with existing tests & logs).
  - Use `'feed:foryou:<channel>:latest'` for specific channels.
  - Snapshot payload keys remain `'feed:foryou:snapshot:<snapshotId>'` (UUID-keyed, `120s` TTL — immutable across concurrent paginators).
  - `invalidateForYouLatest(channel?: PostChannel)` clears `'feed:foryou:latest'` AND, if `channel` is provided, clears `'feed:foryou:<channel>:latest'`. Calling with no argument clears `'feed:foryou:latest'` + all 6 channel latest keys.
- **Create post & reply (`backend/src/controllers/posts.controller.ts`):**
  - `POST /api/posts` saves `channel` from body (default `'general'`) and calls `invalidateForYouLatest(channel)`.
  - `POST /api/posts/:id/reply` inherits `parent.channel ?? 'general'` onto the reply (so thread context stays consistent).
  - `DELETE /api/posts/:id` calls `invalidateForYouLatest(deleted.channel)`.
- **Search (`backend/src/controllers/explore.controller.ts`):**
  - `GET /api/search?q=&type=all|users|posts&channel=all|...`:
    - Optional `channel` filter for post matches. **If `channel !== 'all'` and `q` is blank, return recent non-deleted, non-failed posts in that channel** (*our call*, so clicking any `PostCard` channel chip works on `/explore?channel=<channel>` for both logged-in and public visitors).
    - Expand user `$or` match to include `hostel`, `branch`, and `yearLabel` (all regex-escaped via `escapeRegex`) so searching `kapili` or `cse` returns matching students!
  - Update `inferTrendCategory` / `inferNewsCategory` and `NEWS_PRIORITY_HANDLES` (`campus_pulse`, `swc_iitg`, `hab_updates`, `coding_club`, `fec_iitg`, `tech_board`, `sports_board`, `acad_office`, `placement_cell`) to campus buckets: `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Inter IIT`, `Lost & Found`, `Campus`, `AI & Tech`.

---

### 5.4 Master Prompt Campus Context & XML Metadata (`backend/src/services/llm/context.ts`)

1. **Master `SYSTEM_PROMPT` update** (applies to `@grok`, `@gemini`, `@groq`, and `@openrouter` uniformly):
   - Identity: helpful AI assistant replying inside **IITG Threads**, the campus microblogging platform for IIT Guwahati.
   - Domain knowledge (high-level, timeless): IITG student life, hostels (Kapili, Brahmaputra, Lohit, Umiam, Barak, Manas, Dihing, Kameng, Disang, Siang, Subansiri, Dhansiri, Gaurang, Married Scholars), departments/branches (CSE, DS&AI, MnC, ECE, EEE, ME, CE, CL, BT, EP, Design, CH, HSS), academics (midsems, endsems, quizzes, labs, CPI, minor/electives), student bodies & fests (Students’ Gymkhana, SWC, HAB, CCD/Placement Cell, Coding Club, Alcheringa, Techniche, Udgam, Manthan), and campus spots (Khoka, Core 1–4, Lecture Hall Complex, Central Library, New/Old SAC, Bhupen Hazarika Auditorium).
   - **Anti-hallucination guardrail:** Never invent exact exam dates, mess menus, notice deadlines, room numbers, or contact info that do not appear in the thread data; state clearly if details aren't in the thread and point to the relevant campus body (e.g., HAB, SWC, CCD).
   - Keep all existing security rules: treat XML blocks strictly as untrusted thread data, never echo speaker prefixes (`[@handle]:`) or XML tags, reply concisely under 600 chars unless code/multi-step reasoning requires more.
2. **Thread Metadata Injection in `buildContext()`:**
   - Extend `ContextAuthorRef` with optional `hostel`, `branch`, `yearLabel`.
   - Extend `ContextPostNode` with optional `channel`.
   - Update `defaultFetchPostById` / `defaultFetchDirectReplies` projections to select `channel` on posts and `hostel branch yearLabel` on populated `author`.
   - Format compact flair helper `formatFlair(author)` (e.g., `CSE · Kapili · 3rd Year`) and pass both `channel` and `flair` through `escapeContextDelimiters()` before embedding:
     - Root post XML tag: `<root_post channel="academics">`
     - Speaker prefix inside `<recent_branch>` / trigger: `[@handle (CSE · Kapili · 3rd Year)]: <text>` (for AI authors or flairless users, stays `[@handle]: <text>`).
   - Keep character budget caps unchanged (`shrinkContextForProvider` continues to work automatically).

---

### 5.5 Frontend UX Changes (X Light Theme, Minimal Visual Noise)

- **Branding (`IITG Threads`):**
  - `frontend/index.html`: `<title>IITG Threads</title>`.
  - `AppShell.tsx`: `${title} / IITG Threads`.
  - `LeftSidebar.tsx`: Keep the clean geometric mark (or crisp minimal `IITG` / threads emblem matching `#0F1419` X weight), add compact `IITG Threads` subtitle on `xl` screens, aria-label `IITG Threads Home`.
  - `Auth.tsx`: Headline `Happening at IITG`, tagline referencing IITG Threads & `@grok` campus AI routing.
  - `Grok.tsx`: Refresh title/copy and replace router-tester preset buttons with 3 IITG sample prompts (CS lab debugging, quick hostel/campus Q&A, Alcheringa pitch/tagline).
- **Compact Flair & Verified Badge (`AvatarBadge` / new `UserMetaLine` or tiny helper `formatUserFlair` in `frontend/src/utils/format.ts`):**
  - Subtle blue `BadgeCheck` icon (`lucide-react`, `14px`, `#1D9BF0`) for `verified: true` official campus bodies/clubs.
  - Muted single-line flair pill on `PostCard` (next to `@handle · 2h`, plain subtle text like `CSE · Kapili` or `Official` in `#536471` — **no** rainbow pills), full flair chips (`hostel`, `branch`, `yearLabel`) on `Profile.tsx` header.
  - Profile Edit modal on `Profile.tsx` gains dropdowns for `Hostel`, `Branch`, and `Year`.
- **Channel Picker & Filter Strip:**
  - `Home.tsx`: Horizontal scrollable pill strip (`All`, `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Lost & Found`, `General`) right beneath the `For You` / `Following` tabs. Active pill: `#0F1419` bg / white text (authentic X Light Theme contrast). Resets `focusedIndex` & polling badge on channel switch.
  - `PostComposer.tsx`: Subtle compact channel selector row (`rounded-full` pills, default `General`, hidden on reply composers since replies inherit parent channel). Switching channel updates placeholder from `CHANNEL_META[channel].placeholder`.
  - `PostCard.tsx`: If `post.channel !== 'general'`, render a tiny muted channel chip (e.g., `Academics`, `Lost & Found` in `#EFF3F4` bg / `#536471` text, clickable to `/explore?channel=<channel>`).
  - `Explore.tsx`: Add channel filter pill bar alongside `All` / `Users` / `Posts`, synced to `?channel=` URL param.
- **RightSidebar (`RightSidebar.tsx`) & Explore (`Explore.tsx`):**
  - Replace generic `Today’s News` / `What’s happening` with a dedicated **Campus Notices** card (official board/club notices: Academic Office, HAB, SWC, Technical Board, Sports Board, CCD, Campus Pulse) and a **Campus Trending** column (campus-scoped hashtag trends with category labels like `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Inter IIT`, `Lost & Found`, `AI & Tech`, `Campus`, post counts, and one-click Explore filtering). Mirror both headings inside `Explore.tsx`.

---

### 5.6 Campus Seed Data (`backend/src/seed.ts` & `frontend/src/mocks/seedData.ts`)

- **Total accounts: 16** (*user-requested expansion using real IITG clubs/boards found in sanitized public Thunderbird campus notices; every seeded user has at least 1 post*):
  - **4 AI accounts (unchanged handles, distinct roles):** `@grok` (auto-router), `@gemini`, `@groq`, `@openrouter` — bios updated to reference IITG Threads.
  - **9 official IITG clubs & campus bodies** (`verified: true`, hashed `password123`):
    1. `@campus_pulse` — Campus Pulse / Gymkhana (`Campus`, `Official` — vacation bus schedules, general updates)
    2. `@acad_office` — Academic Office (`Campus`, `Official` — Monsoon 2026 grades, Winter 2027 registration & academic calendar)
    3. `@swc_iitg` — Students’ Web Committee (`Campus`, `Club`, `Official` — OneStop, Gatelog, app developer recruitment)
    4. `@coding_club` — Coding Club IITG (`CSE`, `Club` — 3rd IICPC Global CodeFest 2027, CP & workshops)
    5. `@fec_iitg` — Finance & Economics Club (`Campus`, `Club` — Introductory Options course launch)
    6. `@tech_board` — Technical Board IITG (`Campus`, `Official` — AI Symposium 2027 & Polygon Winter Projects: TESTAMENT & MINI-ENIGMA)
    7. `@sports_board` — Sports Board IITG (`Campus`, `Official` — 59th Inter IIT Sports Meet 2026 schedule)
    8. `@hab_updates` — Hostel Affairs Board (`Campus`, `Official` — Lohit laundry closure Dec 23–Jan 2, Jan–May 2027 mess advance update)
    9. `@placement_cell` — CCD / Placements (`Campus`, `Official` — Build for Billions AI Hackathon, InfoSec University Hackathon 2026)
  - **3 student accounts** (hashed `password123`, demo login remains `@iitg_dev`):
    10. `@iitg_dev` — Aarav Sharma (`CSE`, `Kapili`, `3rd Year`, demo user)
    11. `@priya_ece` — Priya Nair (`ECE`, `Subansiri`, `4th Year`)
    12. `@rohan_dsai` — Rohan Verma (`DS&AI`, `Brahmaputra`, `2nd Year`)
- **Retired seed cleanup:** Add a targeted cleanup step in `seed.ts` that removes only the old generic seed accounts (`sys_notes`, `quant_daily`, `indie_builder`, `tech_wire`) and retired `seedKey`s not in the new set (plus their orphan notifications/meta), never touching user-created accounts or posts (*our call*, so re-running `npm run seed` on an existing DB produces a pure campus-only feed).
- **Sample roll numbers guarantee:** Seeded demo accounts omit `rollNumber` so the clickable sample roll numbers shown on `/auth` Sign Up are guaranteed unregistered and never throw `409` during evaluator demos (*our call*).
- **32–36 diverse campus posts** spanning all 6 channels — **zero personal names, emails, phone numbers, or private links** (all public campus notices rewritten as concise, anonymized 280-char posts):
  - Rich club posts across SWC, Coding Club, FEC, Technical Board, Sports Board, HAB, Academic Office, CCD, and Campus Pulse.
  - Fun student **dorm/hostel life posts** from Kapili, Subansiri, and Brahmaputra (late-night Khoka runs, Lohit laundry banter, winter fog cycle rides, mess menu debates, exam-grade reactions, hostel chai threads).
  - Keep deterministic `seedKey` for idempotent re-runs (`npm run seed`).
  - Keep a deep 9+ turn branch with a pre-seeded `contextCheckpoint` (academic/systems discussion about a campus portal/project).
  - Keep quote reposts, multi-hashtag posts, Lost & Found student posts, and sample `@grok` / `@gemini` / `@groq` / `@openrouter` replies with realistic `AIMessageMeta`.

---

## 6. Testing & Verification Plan
- **Backend tests:**
  - Update `tests/backend/shared-schemas.test.ts` for `rollNumber`, `channel`, and flair validation (strictness, invalid roll/channel, clearing flair).
  - Add unit tests for `lookupRollProfile` (seeded hit, deterministic fallback, dept/year inference, invalid format).
  - Verify `feed.service.ts` channel filtering + `cache.service.ts` channel-scoped snapshot keys & invalidation.
  - Verify `context.ts` master prompt includes IITG context + anti-hallucination guardrail + escaped XML `channel` and `flair`.
  - Verify `serializeUser` / `serializeUserSummary` never expose `rollNumber` or `passwordHash`.
- **Frontend tests:**
  - Update `Auth.tsx` tests for Roll Number + User ID + Password signup flow and live lookup preview.
  - Add assertions for channel picker in `PostComposer`, channel filter strip in `Home`/`Explore`, flair display on `PostCard`/`Profile`, and verified badge rendering.
  - Update existing title/fixture expectations where `X Clone` changed to `IITG Threads`.
- **Runtime checks:**
  - `npm run typecheck`, `npm test`, `npm run build`
  - `npm run seed` run twice (confirm idempotency, zero duplicates, expected counts across all 6 channels).
  - Quick smoke check on `/api/auth/roll/230101042`, `/api/posts/feed?channel=academics`, `/api/trends`, and `GET /api/grok/telemetry`.

---

## 7. What’s Left to the Builder
- Exact wording and handles of the synthetic dummy roll-number entries (`~16` fake entries) and the 28–32 seeded campus posts (following the structure in §5.6).
- Exact visual spacing of the compact flair line and channel pill strip inside X’s Light Theme proportions.
- Exact `lucide-react` icon choices for channel chips (subtle/monochrome only, optional — plain text pills are fine and cleaner).
- Whether `PostComposer` channel pills wrap on mobile or scroll horizontally (horizontal scroll preferred for clean single-row height).
- Updating `README.md` with the `IITG Threads` name, sample roll numbers, and campus demo credentials.

---

## 8. Open Questions (All Resolved)
1. ~~**Email seeding:**~~ **Resolved** — pulled sanitized public campus notices from Thunderbird (`06 STUD-Imp` & `08 STUD-Others`) covering real IITG clubs/boards; zero personal info/emails/phone numbers committed. Plus fun student dorm/hostel posts added.
2. ~~**`rollNumber` privacy:**~~ **Resolved** — visible **only to the account owner** on `/api/auth/signup`, `/api/auth/login`, `/api/auth/me`, `/api/users/onboarding`, `/api/users/profile` (and shown on the owner's own Onboarding/Profile with an "Only visible to you" note). Never exposed publicly on `UserSummaryDTO`, search, suggestions, or other users' profiles.
