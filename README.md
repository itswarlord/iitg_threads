# IITG Threads (`@grok`)

Campus-only text-only microblogging platform for IIT Guwahati (Web Track — Task A), built with React, Express, TypeScript, MongoDB, Redis (fail-open), and `@grok` multi-LLM routing (Gemini / Groq / OpenRouter).

Includes **topic channels** (`General`, `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Lost & Found`), structured **student & club flairs** (branch, hostel, year, verified campus badges), **roll-number lookup** during sign up, **Campus Notices**, and **Campus Trending**.

## One-Command Local Startup (macOS / Linux / Windows)

Automatically copies `.env.example` → `.env` (if missing), runs `npm install` (if needed), starts MongoDB and Redis (native OS service first, direct binary second, Docker Compose fallback; Redis is fail-open), runs the idempotent `npm run seed`, and starts both backend (`:5000`) and frontend (`:5173`).

```bash
npm run start:all   # works on Linux, macOS, and Windows (Node.js 20+)
./start.sh          # Linux / macOS / Git Bash wrapper
start.bat           # Windows wrapper (double-click or CMD)
```

## Setup (Manual Local)

Requires Node.js 20+, MongoDB on `localhost:27017`, and optionally Redis on `localhost:6379`.

```bash
npm install
cp .env.example .env   # add any LLM keys + model IDs you want to enable
npm run seed           # idempotent (also works via: node backend/seed.js)
npm run dev            # frontend :5173, backend :5000
```

Demo login: `@iitg_dev` / `password123` (or click **Fill Demo Account** on `/auth`).  
Sign Up sample roll numbers (unregistered synthetic directory entries): `230101042`, `240121011`, `220102019`.  
Seeded accounts (16 total): 4 AI (`@grok` auto-router, `@gemini`, `@groq` direct Groq API, `@openrouter`), 9 verified IITG clubs/boards (`@campus_pulse`, `@acad_office`, `@swc_iitg`, `@coding_club`, `@fec_iitg`, `@tech_board`, `@sports_board`, `@hab_updates`, `@placement_cell`), and 3 students (`@iitg_dev`, `@priya_ece`, `@rohan_dsai`).

## Docker (Single Command)

Starts MongoDB, Redis, auto-seeds the database (idempotent), waits for backend `/api/health`, then starts the frontend:

```bash
npm run start:docker          # prompts locally for optional LLM keys if .env is missing, then runs docker compose up --build
docker compose up --build     # direct non-interactive command (.env is optional; defaults work without it)
```

Pass extra Compose flags through `npm run start:docker` (e.g. `npm run start:docker -- -d`). API keys entered in the prompt are hidden while typing and written only to your gitignored `.env`.

Stop Redis to test fail-open fallback:
```bash
docker compose stop redis
curl http://localhost:5000/api/health   # { "status": "ok", "mongo": true, "redis": false }
docker compose start redis
```

## Key Features

- **IITG Threads Campus Experience (X Light Theme, 3-column responsive layout):**
  - 9 wired screens: `Auth`, `Onboarding`, `Home`, `PostDetail`, `Explore`, `Notifications`, `Bookmarks`, `Profile`, and `Grok` Command Center.
  - **Topic channels** (`General`, `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Lost & Found`) with composer picker, clickable `PostCard` chips, `Home`/`Explore` filter strips, and channel-scoped Redis snapshot caches.
  - **Structured flairs & verified campus accounts:** student-editable `hostel`, `branch`, and `yearLabel` (pre-filled from roll-number lookup), display-only verified badges for official clubs/boards, and owner-only `rollNumber` privacy.
  - **Campus Notices & Campus Trending:** right sidebar and `Explore` highlight official board/club updates and campus-scoped `#hashtag` trends.
  - **Polish & accessibility:** optimistic UI with rollback, `@`/`#` autocomplete, keyboard shortcuts (`N`, `/`, `J`/`K`, `L`, `Esc`), `useModalFocusTrap` for modals, 25s `"Show N new posts"` polling, and AI profiles defaulting to the `Replies` tab.
- **`@grok` Multi-LLM Engine (distinct from direct `@groq`):**
  - Parallel multi-tagging (up to 2 unique AI tags per post; fenced code blocks ignored).
  - Deterministic `<1ms` auto-router (`@grok`) with soft `+3` branch stickiness, Groq `fast`/`reason` tiering, and transparent `GrokXRayPill` inspection.
  - 2-tier tree-safe context window with branch-local `B2` checkpoints (LLM + heuristic fallback), always-peek top siblings, IITG campus prompt grounding with anti-hallucination guardrail, and escaped XML framing (`channel` + author `flair`).
  - Decoupled SSE streaming (`aiStreamBus`) with 60s replay buffer, trigger-author-only persisted failed replies, and race-safe `retry-ai`.
- **Redis Resilience & Security:**
  - Fail-open Redis wrapper (`feed:foryou:snapshot:<id>`, channel-scoped `latest` pointers, trends/profile/telemetry caches, quote-aware prompt cache, 3-state circuit breaker with `NX` single-probe lock, and atomic Lua `ZSET` sliding-window limiters).
  - Self-pruning soft-delete tombstones, `bcryptjs` hashing (`select: false`), Zod `.strict()`, regex escaping, `64kb` body cap, locked CORS, and safe React text/link rendering (no raw HTML).

## Project Layout

```text
shared/    # @shared DTOs, channel/flair constants, and Zod .strict() schemas
backend/   # Express + Mongoose + Redis + @grok multi-LLM orchestrator (seed.js -> src/seed.ts)
frontend/  # React + Vite + Tailwind CSS Light Theme UI (9 screens + hooks/context)
tests/     # Vitest unit/component suites (20 files, 140 tests)
scripts/   # Cross-OS local launcher (start.mjs) and Docker launcher (docker-start.mjs)
docs/      # DESIGN.md, IITG Threads spec/plans, PS.pdf, archived review report
```

## Scripts

```bash
npm run start:all     # Cross-OS one-command local startup
npm run start:docker  # Interactive Docker Compose launcher
npm run dev           # Frontend :5173 + backend :5000 (requires MongoDB; Redis optional)
npm run typecheck     # Typecheck shared, backend, and frontend
npm test              # Vitest suite (20 test files, 140 tests)
npm run build         # Build shared, backend, and frontend
npm run seed          # Idempotent seed (16 accounts, 36 campus posts)
```

## Documentation

- [docs/DESIGN.md](docs/DESIGN.md) — master architecture, schemas, API contracts, `@grok` engine, Redis keys, and UI spec.
- [docs/superpowers/specs/2026-12-23-iitg-threads-design.md](docs/superpowers/specs/2026-12-23-iitg-threads-design.md) — IITG Threads campus pivot spec.
