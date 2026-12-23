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

## Scripts

```bash
npm run typecheck
npm test
npm run build
npm run seed
```
