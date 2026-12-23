<div align="center">

# IITG Threads (`@grok`)

**A campus microblogging app for IIT Guwahati—with a smart `@grok` AI assistant that picks the right model for every question.**

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-7-47A248?logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7%20fail--open-DC382D?logo=redis&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-3-6E9F18?logo=vitest&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MITNC--1.0-orange)

[One-click setup](#quick-start-one-click-setup) ·
[Screenshots](#screenshots) ·
[Why it stands out](#why-it-stands-out) ·
[Novel features](#novel-features) ·
[How it works](#how-it-works-simple-architecture) ·
[Try it out](#try-it-out) ·
[Roadmap](#future-plans--campus-ecosystem)

</div>

---

## Overview

**IITG Threads** gives IIT Guwahati students, clubs, and campus boards a fast, clean place to post updates, ask doubts, and discuss campus life—built in X's familiar Light Theme.

Tag **`@grok`** in any post or reply and it automatically picks the best free-tier AI model (**Gemini**, **Groq**, or **OpenRouter**) for that question, streams the reply live, and explains *why* it picked that model.

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/home-desktop.png" alt="IITG Threads Home feed" width="100%" /><br />
      <sub><strong>Home feed</strong> — topic channels, verified clubs, Campus Notices &amp; Trending</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/post-detail-xray.png" alt="Thread with Grok X-Ray pill" width="100%" /><br />
      <sub><strong>Thread &amp; Grok X-Ray</strong> — see which model answered, why, and how fast</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/grok-command-center.png" alt="Grok Command Center" width="100%" /><br />
      <sub><strong>Grok Command Center</strong> — provider health, usage stats &amp; live route tester</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/explore.png" alt="Explore page" width="100%" /><br />
      <sub><strong>Explore</strong> — search posts, people, channels &amp; campus trends</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/auth-signup.png" alt="Sign Up with roll-number lookup" width="100%" /><br />
      <sub><strong>Roll-number Sign Up</strong> — instant preview from roll number (<code>230101042</code>)</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/profile.png" alt="Student profile" width="100%" /><br />
      <sub><strong>Profile</strong> — branch, hostel &amp; year flairs + private roll number</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/home-mobile.png" alt="Mobile Home feed" width="260" /><br />
  <sub><strong>Mobile view (430×932)</strong> — scrollable channels, bottom nav &amp; floating post button</sub>
</p>

## Quick start (one-click setup)

You don't need to manually configure databases, run seed scripts, or open three terminals. Pick whichever option matches your computer:

| Option | How to run | What happens automatically |
| :--- | :--- | :--- |
| **Windows (one click)** | Double-click **`start.bat`** | Sets up `.env`, installs packages, starts MongoDB & Redis, loads sample campus posts, opens backend + frontend |
| **macOS / Linux** | Run **`./start.sh`** | Same automatic setup and launch |
| **Any OS (Node.js 20+)** | Run **`npm run start:all`** | Same cross-OS launcher from your terminal |
| **Docker (one command)** | Run **`npm run start:docker`** | Asks for optional API keys (hidden as you type), builds containers, seeds DB, and starts everything |
| **Docker (no prompts)** | Run **`docker compose up --build`** | Starts MongoDB, Redis, backend (auto-seeded), and frontend right away |

Once started, open **`http://localhost:5173`** in your browser.  
API keys are **optional**—without them, the whole campus social app, router tester, and seeded AI threads still work smoothly.

> **Want to see it survive a Redis outage?** Stop Redis (`docker compose stop redis`) and visit `http://localhost:5000/api/health`—you'll see `{ "status": "ok", "mongo": true, "redis": false }` and the app keeps running without crashing.

<details>
<summary>Manual setup (if you prefer doing each step yourself)</summary>

Needs Node.js 20+, MongoDB on `localhost:27017`, and optionally Redis on `localhost:6379`.

```bash
npm install
cp .env.example .env   # add any free-tier LLM keys you want to enable
npm run seed           # adds sample campus accounts & posts (safe to re-run)
npm run dev            # starts frontend (:5173) and backend (:5000)
```

</details>

## Why it stands out

Most microblogging projects stop at basic posting and one chatbot call. **IITG Threads** is built for a real campus—and handles messy real-world problems like slow hostel Wi-Fi and flaky free-tier AI APIs.

| Typical clone | IITG Threads |
| :--- | :--- |
| Generic social feed | **Built for IIT Guwahati** — 6 topic channels, student flairs (`branch · hostel · year`), verified club badges, Campus Notices |
| One AI bot | **Up to 2 AI models reply in parallel** — `@grok` picks the best model automatically, while `@groq` always calls Groq directly |
| Mystery AI choices | **Transparent routing** — click the X-Ray pill on any AI reply to see *why* it picked that model, how fast it was, and token usage |
| Breaks when Wi-Fi drops | **Keep-alive streaming** — replies finish saving even if you disconnect, and catch up from a 60-second replay buffer |
| Forgets or bloats long threads | **Smart thread memory** — older replies are summarized into short notes so long threads stay accurate without wasting tokens |
| Slow or broken pagination | **Stable feed snapshots** — scrolling through *For You* never skips or duplicates posts when new posts arrive |
| Crashes if cache goes down | **Fail-open Redis** — automatic fallback to MongoDB, plus safety switches that skip failing AI providers |
| Tricky to run locally | **One-click launchers** for Windows, macOS, Linux & Docker + **140 automated tests** |

## Novel features

A few ideas that make **IITG Threads** more than a standard social app with a chatbot bolted on:

1. **Grok X-Ray (explainable AI routing)**  
   Every AI reply includes a clickable pill showing *which* model answered, *why* the router picked it, how many past messages it read, whether it used a backup model, and exact speed & token counts. No black boxes.
2. **Two AI models replying at once (`@gemini @groq`)**  
   Tag up to 2 AI bots in one post and both stream live replies in parallel from the exact same thread snapshot—so you can compare answers side-by-side. **`@grok`** (smart auto-router) and **`@groq`** (direct Groq API) always stay separate.
3. **Wi-Fi-proof live streaming (60-second replay buffer)**  
   Replies are generated independently of your browser connection. If hostel Wi-Fi drops mid-answer, the server finishes the reply, saves it, and replays missed chunks when you reconnect.
4. **Branch-safe thread memory + sibling peek**  
   Long threads (8+ turns) get a compact summary attached *only* to that exact reply branch—so sibling discussions never mix together. The AI also peeks at the top few sibling replies so it understands what others are already saying.
5. **Quote-aware AI cache (saves free-tier quota)**  
   Repeated standalone questions (paired with the same quoted post, if any) serve straight from cache under their own higher rate limit—sparing your real LLM quota for new questions.
6. **Stable scrolling & self-cleaning deleted posts**  
   *For You* locks your page list in a short snapshot while keeping like/reply counts fresh—no jumping or duplicate posts mid-scroll. Deleting a post with replies leaves a *"This post was deleted"* placeholder that cleans itself up automatically once no replies or quotes remain.
7. **Roll-number privacy + honest campus AI**  
   Sign-up previews your branch, hostel, and year from a roll number, then keeps that roll number private (visible *only* to you). AI bots understand IITG campus context (hostels, clubs, fests, spots) and are instructed not to invent dates, mess menus, or deadlines missing from the thread.

## How it works (simple architecture)

Think of the app as **4 simple pieces** working together:

1. **Web app (React)** — what you see and click: feeds, channels, threads, profiles, and the Grok Command Center.
2. **Backend server (Express + TypeScript)** — checks requests, saves posts, ranks feeds, and coordinates AI replies.
3. **Storage (MongoDB + Redis)** — **MongoDB** permanently stores users, posts, and notifications. **Redis** is a fast helper for caching, rate limits, and skipping unhealthy AI providers (if Redis stops, the app still works).
4. **AI router & providers** — reads your post, decides which free-tier AI fits best, streams the reply live, and falls back to another provider if one fails.

```mermaid
flowchart LR
  UI["Web App<br/>(React, :5173)"] -->|"posts, feeds &amp; live replies"| API["Backend Server<br/>(Express, :5000)"]
  API --> DB[("MongoDB<br/>Permanent data")]
  API --> CACHE[("Redis<br/>Speed &amp; safety helper<br/>(optional)")]
  API --> AI["AI Providers<br/>Gemini · Groq · OpenRouter"]
```

### What happens when you tag `@grok`?

```mermaid
flowchart LR
  A["You post with @grok"] --> B["Find AI tags<br/>(max 2 per post)"]
  B --> C["Score the question<br/>coding · reasoning ·<br/>quick Q&amp;A · creative"]
  C --> D["Check cache &amp;<br/>rate limits"]
  D -->|"already answered"| E["Stream saved answer"]
  D -->|"new question"| F["Gather thread context<br/>(recent + short summary)"]
  F --> G["Stream reply live<br/>from best healthy model"]
  G -->|"provider fails"| H["Switch to backup model<br/>automatically"]
  G -->|"succeeds"| I["Save reply + stats<br/>&amp; update thread summary"]
```

- **Coding / deep reasoning** questions → **Gemini**
- **Short factual Q&A** → **Groq** (fast model)
- **Creative / writing** prompts → **OpenRouter**
- **Follow-up replies** → gently sticks with the same model unless the topic clearly changes
- **Direct tags** (`@gemini`, `@groq`, `@openrouter`) → always call the model you asked for

<details>
<summary>More diagrams: live streaming flow &amp; Docker setup</summary>

Even if your internet flickers mid-reply, the server keeps generating and saves the answer so you can pick up right where it left off.

```mermaid
sequenceDiagram
  participant You as Your Browser
  participant API as Backend Server
  participant Buf as Replay Buffer (60s)
  participant AI as AI Provider
  participant DB as MongoDB

  You->>API: Send post with @grok
  API->>DB: Save your post
  API-->>You: Post saved! Starting AI reply
  You->>API: Open live reply stream
  AI-->>Buf: Send text chunk by chunk
  Buf-->>You: Show words as they arrive
  API->>DB: Save final AI reply + stats
  Buf-->>You: Done!
```

When you run Docker, these 4 containers start together automatically:

```mermaid
flowchart LR
  FE["frontend :5173"] --> BE["backend :5000<br/>(auto-seeds DB)"]
  BE --> MG[("mongo :27017")]
  BE --> RD[("redis :6379")]
```

</details>

## Key features

- **Made for IITG:** 6 channels (`General`, `Academics`, `Hostels`, `Clubs & Fests`, `Placements`, `Lost & Found`), student flairs (`branch · hostel · year`), verified club badges, **Campus Notices**, and **Campus Trending**.
- **Privacy by design:** Roll number is used to preview/fill your campus profile at sign-up, but only *you* can see it—never shown publicly on posts or other people's profiles.
- **Helpful, grounded AI:** AI replies know general IITG context (hostels, departments, fests, campus spots) and are instructed not to invent dates, mess menus, or deadlines missing from the thread.
- **Safe deletion:** Deleting a post with no replies removes it completely. Deleting a post inside an active thread leaves a *"This post was deleted"* placeholder so the conversation stays intact—and cleans itself up once all replies are gone.
- **Smooth everyday UX:** Instant optimistic likes/reposts/bookmarks, `@`/`#` autocomplete, 25s `"Show N new posts"` banner, keyboard shortcuts (`N`, `/`, `J`/`K`, `L`, `Esc`), and accessible modals.
- **Built-in safety checks:** Hashed passwords, strict input validation, protection against search injection & fake XML tags inside prompts, safe clickable links (no raw HTML), and request size limits.

## Try it out

- **Demo login:** `@iitg_dev` / `password123` (or click **Fill Demo Account** on `/auth`).
- **Sample Sign Up roll numbers:** `230101042`, `240121011`, `220102019` (synthetic demo entries).
- **Seeded community:** **16 accounts** (4 AI: `@grok`, `@gemini`, `@groq`, `@openrouter` · 9 verified IITG clubs/boards · 3 students) and **36 campus posts** across all 6 channels.

| Page | Cool thing to try |
| :--- | :--- |
| **`/auth`** | Switch to **Sign Up** and click a sample roll number to see the instant student preview |
| **`/home`** | Filter by channel pills, or post something tagging `@grok` or `@gemini @groq` |
| **`/post/:id`** | Open an AI thread and click the **Grok X-Ray pill** to inspect routing & speed |
| **`/explore`** | Check **Campus Notices**, click a trending `#hashtag`, or search by hostel/branch |
| **`/grok`** | See live AI provider health and try the **Test Router** with zero API cost |
| **`/profile/:handle`** | View student flairs, verified badges, or `@grok` (opens straight to its **Replies**) |

## Future plans & campus ecosystem

IITG Threads is built cleanly so it can plug right into IIT Guwahati's daily student ecosystem:

```mermaid
flowchart LR
  SSO["IITG Outlook SSO &amp;<br/>OneStop Profile"] --> CORE["IITG Threads"]
  ERP["Academic ERP &amp;<br/>Timetable Alerts"] --> CORE
  HAB["HAB Mess Menus &amp;<br/>Maintenance"] --> CORE
  FESTS["Clubs &amp; Fests<br/>(Alcheringa · Techniche · Udgam)"] --> CORE
  RAG["Campus Handbook<br/>&amp; Notice Search"] --> CORE
  CORE --> PWA["Mobile App (PWA)<br/>for low bandwidth"]
  CORE --> GATE["Lost &amp; Found +<br/>Gatelog Claims"]
```

- **Real campus login:** Connect IITG Outlook / OneStop SSO to auto-verify students, alumni, and official clubs while keeping roll numbers private.
- **Official live alerts:** Pipe **Academic ERP** deadlines, **HAB** mess menus/maintenance notices, and Gymkhana bus schedules straight into their channels.
- **Cited campus answers:** Let `@grok` search public academic ordinances, course catalogues, and handbooks—and link directly to the source PDF/page.
- **Club & fest hubs:** Event RSVPs and updates for **Alcheringa**, **Techniche**, **Udgam**, and **Manthan**, plus **Gatelog**-backed Lost & Found verification.
- **Ready for real scale:** Moderator reporting queues, secure cookie sessions (beyond demo auth), monitoring dashboards, and an installable offline-friendly PWA.

## Tests & commands

```bash
npm run typecheck   # checks TypeScript across frontend, backend, and shared
npm test            # runs 140 automated tests (20 files)
npm run build       # builds all 3 packages for production
npm run seed        # safely re-adds sample campus accounts & posts
```

## Technical reference

<details>
<summary>Tech stack &amp; folder layout</summary>

| Layer | Technology |
| :--- | :--- |
| Shared types | TypeScript 5.7, Zod validation (`@shared`) |
| Backend | Node.js 20+, Express 4, Mongoose 8, `bcryptjs`, `redis` 4, `tsx` |
| AI adapters | Direct `fetch()` streaming for Gemini, Groq, and OpenRouter |
| Frontend | React 19, Vite 6, React Router 7, Tailwind CSS 4, `lucide-react` |
| Data & tests | MongoDB 7, Redis 7, Vitest 3, Testing Library, Docker Compose |

```text
shared/    Shared data types, channels, flairs & validation rules
backend/   Express server, Mongo models, Redis helper, @grok AI engine, seed.js
frontend/  9 screens, Light Theme UI, streaming & accessibility hooks
tests/     12 backend · 6 frontend · 2 launcher test files (140 tests total)
scripts/   One-click launchers: start.mjs (local) & docker-start.mjs (Docker)
docs/      Design docs, specs/plans, PS.pdf & README screenshots
```

</details>

<details>
<summary>Environment variables (<code>.env.example</code>)</summary>

Leaving any API key or model empty simply turns that AI provider off cleanly—the rest of the app still works.

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` / `HOST` | `5000` / `0.0.0.0` | Backend port and host |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed frontend origin |
| `TRUST_PROXY` | `false` | Needed behind a reverse proxy for IP limits |
| `MONGODB_URI` | `mongodb://localhost:27017/x_clone` | MongoDB address |
| `REDIS_URL` | `redis://localhost:6379` | Redis address (optional / fail-open) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | placeholder / empty | Gemini API key & model |
| `GEMINI_THINKING_LEVEL` | `low` | Thinking setting for Gemini models |
| `GROQ_API_KEY` | placeholder | Groq API key |
| `GROQ_MODEL_FAST` / `GROQ_MODEL_REASON` | empty / empty | Fast (Q&A + summaries) vs reasoning model |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | placeholder / empty | OpenRouter API key & model |
| `AI_TIMEOUT_MS` | `12000` | Max wait per AI provider call (ms) |
| `AI_MAX_TAGS_PER_POST` | `2` | Max AI bots that reply to one post |
| `AI_RATE_LIMIT_PER_MIN` | `10` | Per-user live AI calls per minute |
| `AI_RATE_LIMIT_CACHE_PER_MIN` | `20` | Per-user cached AI replies per minute |
| `AI_RATE_LIMIT_IP_PER_MIN` | `30` | Per-IP safety limit per minute |
| `AI_SUMMARIZER_MAX_PER_MIN` | `6` | Global limit for background thread summaries |
| `VITE_API_TARGET` | `http://localhost:5000` | Frontend proxy target |

</details>

<details>
<summary>API endpoints (REST &amp; live streaming)</summary>

Logged-in requests pass `x-user-id: <user.id>` (`x-user-handle` also works for curl).

| Method | Path | Auth | What it does |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | No | Checks MongoDB and Redis status |
| `GET` | `/api/auth/roll/:rollNumber` | No | Looks up a synthetic roll number |
| `POST` | `/api/auth/signup` · `/login` | No | Create account / sign in |
| `GET` | `/api/auth/me` | Yes | Gets the signed-in user |
| `PUT` | `/api/users/onboarding` · `/profile` | Yes | Updates handle, bio, and student flair |
| `GET` | `/api/users/suggestions` | Yes | Suggested accounts to follow |
| `GET` | `/api/users/:handle` | Opt | Profile + posts/replies/likes (AI opens on `replies`) |
| `POST` | `/api/users/:id/follow` | Yes | Follow or unfollow |
| `GET` | `/api/posts/feed` | Yes | *For You* or *Following* feed (with channel filter) |
| `POST` | `/api/posts` · `/:id/reply` | Yes | Create post or reply (starts AI replies if tagged) |
| `GET` | `/api/posts/:id` | Opt | Full thread with parent posts and replies |
| `DELETE` | `/api/posts/:id` | Yes | Deletes post (or leaves a tombstone if it has replies) |
| `POST` | `/api/posts/:id/like` · `/repost` · `/bookmark` | Yes | Toggle like, repost, or bookmark |
| `POST` | `/api/posts/:id/retry-ai` | Yes | Retries a failed AI reply (author only) |
| `GET` | `/api/posts/:pendingId/stream` | Yes | Live SSE stream for an AI reply |
| `GET` | `/api/bookmarks` · `/api/trends` | Yes / No | Saved posts / Campus Trending & Notices |
| `GET` | `/api/search` | Opt | Search posts, hashtags, channels, or users |
| `GET` / `POST` | `/api/notifications` · `/read` | Yes | View / mark notifications read |
| `GET` / `POST` | `/api/grok/telemetry` · `/test-route` | Opt | Provider health stats / dry-run router test |

</details>

<details>
<summary>Where data is stored</summary>

| Data | Location | Persisted? |
| :--- | :--- | :--- |
| API keys & local config | `.env` (gitignored; template in `.env.example`) | Local only |
| Users, posts, notifications, AI stats | MongoDB (`mongo_data` volume in Docker) | Yes |
| Feed snapshots, cache, rate limits | Redis (`redis_data` volume; optional) | Temporary |
| Synthetic roll-number list | `backend/src/data/rollDirectory.ts` | Static demo data |
| UI screenshots | `docs/screenshots/` | Static files |
| Local code graph | `graphify-out/` (`graphify update .`) | Local only |

</details>

## License

This project is licensed under the **MIT + NO CLAUDE License (`MITNC-1.0`)** — see [LICENSE](LICENSE) for full terms (based on [the-shop/mitnc](https://github.com/the-shop/mitnc)).  
*Note: `MITNC-1.0` is a custom source-available license, not an OSI-approved MIT license.*
