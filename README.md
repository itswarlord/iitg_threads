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
[How it works](#how-it-works-simple-architecture) ·
[Context & MRI](#context-window--mri-scans) ·
[Math & budgets](#math--budgets) ·
[Try it out](#try-it-out) ·
[Architecture PDF](docs/architecture-note.pdf) ·
[Roadmap](#future-plans--campus-ecosystem)

</div>

---

## Overview

**IITG Threads** gives IIT Guwahati students, clubs, and campus boards a fast, text-only microblogging platform in X's familiar Light Theme.

Tag **`@grok`** in any post or reply and it picks a free-tier AI model (**Gemini**, **Groq**, or **OpenRouter**) using deterministic scoring rules, streams the reply live via **SSE (Server-Sent Events)**, and explains why it chose that model.

## Quick start (one-click setup)

Pick whichever option matches your computer. **Recommended:** local one-click startup (`start.bat` on Windows, `./start.sh` on macOS/Linux, or `npm run start:all` on any OS).

| Option | How to run | Prerequisites | What happens automatically |
| :--- | :--- | :--- | :--- |
| **Windows (recommended)** | Double-click **`start.bat`** | Node.js 20+ (+ local MongoDB & Redis, or Docker) | Creates `.env`, installs packages, starts DBs, seeds campus data, launches both apps |
| **macOS / Linux (recommended)** | **`./start.sh`** | Node.js 20+ (+ local MongoDB & Redis, or Docker) | Same automatic setup and launch |
| **Any OS (recommended)** | **`npm run start:all`** | Node.js 20+ (+ local MongoDB & Redis, or Docker) | Same cross-OS launcher from your terminal |
| **Docker (interactive)** | **`npm run start:docker`** | Docker + Compose v2, Node.js 20+ | Optional hidden API-key prompt → builds containers, seeds DB, starts everything |
| **Docker (no prompts)** | **`docker compose up --build`** | Docker + Compose v2 | Starts MongoDB, Redis, backend (auto-seeded), and frontend immediately |

Open **`http://localhost:5173`** once it's running.

- **Demo login:** `@iitg_dev` / `password123` (or click **Fill Demo Account** on `/auth`).
- **Sample Sign Up roll numbers:** `230101042`, `240121011`, `220102019` (synthetic, unregistered).
- **Without API keys:** the entire campus app, dry-run **Test Router**, seeded AI threads, and deterministic `.md` fallback dossiers all work. Live `@grok`/`@gemini`/`@groq`/`@openrouter` tags return a clean *"unconfigured"* card instead of crashing.
- **To enable live AI replies:** set **both** `*_API_KEY` and model env var(s) for any provider in `.env` (`GEMINI_API_KEY` + `GEMINI_MODEL`, `OPENROUTER_API_KEY` + `OPENROUTER_MODEL`, or `GROQ_API_KEY` + `GROQ_MODEL_FAST` / `GROQ_MODEL_REASON`).

> **Test Redis fail-open (Docker setup):** run `docker compose stop redis`, then open `http://localhost:5000/api/health` — it returns `{ "status": "ok", "mongo": true, "redis": false }` and the app keeps running via MongoDB.

<details>
<summary>Manual setup (if you prefer doing each step yourself)</summary>

Needs Node.js 20+, MongoDB on `localhost:27017`, and optionally Redis on `localhost:6379`.

```bash
npm install
cp .env.example .env   # set *_API_KEY + model var(s) for any AI provider you enable
npm run seed           # adds sample campus accounts & posts (safe to re-run)
npm run dev            # starts frontend (:5173) and backend (:5000)
```

</details>

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/home-desktop.png" alt="IITG Threads Home feed" width="100%" /><br />
      <sub><strong>Home feed</strong> — personalized reasons, topic channels, Campus Notices &amp; Trending</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/thread-mri.png" alt="Thread Context MRI Scan" width="100%" /><br />
      <sub><strong>Thread Context MRI</strong> — live budget bar, provider switcher &amp; color-coded posts</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/profile-mri.png" alt="Profile My Algorithm controls and ranking shifts" width="100%" /><br />
      <sub><strong>Profile MRI (Controls)</strong> — toggles, Refresh Dossier, Reset Graph &amp; Ranking Shifts</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/profile-mri-graph.png" alt="Interest Graph and Groq AI Context Dossier" width="100%" /><br />
      <sub><strong>Profile MRI (Graph &amp; Dossier)</strong> — SVG interest graph, Groq <code>.md</code> dossier &amp; Redis stream</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/post-detail-xray.png" alt="Thread with Grok X-Ray pill" width="100%" /><br />
      <sub><strong>Thread &amp; Grok X-Ray</strong> — see which model answered, why, and how fast</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/grok-command-center.png" alt="Grok Command Center" width="100%" /><br />
      <sub><strong>Grok Command Center</strong> — provider health, usage stats &amp; live route tester</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/explore.png" alt="Explore page" width="100%" /><br />
      <sub><strong>Explore</strong> — search posts, people, channels &amp; campus trends</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/auth-signup.png" alt="Sign Up with roll-number lookup" width="100%" /><br />
      <sub><strong>Roll-number Sign Up</strong> — instant preview from roll number (<code>230101042</code>)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/profile.png" alt="Student profile" width="100%" /><br />
      <sub><strong>Profile</strong> — branch, hostel &amp; year flairs + <code>My Algorithm</code> tab</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/home-mobile.png" alt="Mobile Home feed" width="220" /><br />
      <sub><strong>Mobile view (430×932)</strong> — scrollable channels, bottom nav &amp; floating post button</sub>
    </td>
  </tr>
</table>

## Why it stands out

| Typical clone | IITG Threads |
| :--- | :--- |
| Generic social feed | **Built for IIT Guwahati** — 6 topic channels, student flairs (`branch · hostel · year`), verified club badges, Campus Notices &amp; Trending |
| One AI bot | **Up to 2 AI models reply in parallel** — `@grok` picks the best model automatically; `@groq` always calls Groq directly |
| Mystery AI choices | **X-Ray &amp; MRI transparency** — *X-Ray* shows per-reply routing stats; *MRI* inspects full thread/profile context |
| Breaks when Wi-Fi drops | **Keep-alive SSE streaming** — replies finish saving on disconnect and catch up from a 60-second replay buffer |
| Generic feed for everyone | **3-tier user context** — interest graph, auto-updated `.md` dossier, personalized *For You* &amp; 20% serendipity |
| Drifting pagination | **Immutable Redis feed snapshots** + **self-pruning tombstones** (deleted posts inside threads leave placeholders until replies clear) |
| Crashes if cache goes down | **Fail-open Redis** — falls back to MongoDB, with 3-state circuit breakers &amp; atomic rate limits |
| Tricky to run locally | **One-click launchers** for Windows, macOS, Linux &amp; Docker + **180 automated tests (23 files)** |

## Novel features

1. **Grok X-Ray (per-reply routing stats)** — Click the pill on any AI reply to see which model answered, why the router chose it, how many thread turns it read, whether a backup model stepped in, latency, and token counts.
2. **Parallel dual-AI replies (`@gemini @groq`)** — Tag up to 2 AI bots in one post and watch both stream live side-by-side from the same thread snapshot. `@grok` (auto-router) and `@groq` (direct Groq API) stay strictly separate.
3. **Wi-Fi-proof live streaming (60s replay buffer)** — Replies are generated independently of your browser socket. Reconnecting within 60s replays missed chunks without duplicating tokens; total failures persist an author-only **Retry** card.
4. **Branch-safe thread summaries + sibling peek** — Long threads (8+ turns) get a compact summary attached *only* to that reply branch so sibling discussions never bleed together. Top sibling replies are peeked for context.
5. **User-scoped quote-aware AI cache** — Repeated standalone questions (including quoted posts) serve from cache under a higher spam cap, sparing live LLM quota. Personalized calls use a hashed per-user cache key (`computeScopeHash`) so one user's answer never leaks to another.
6. **Honest campus grounding & roll-number privacy** — Sign-up previews branch/hostel/year from a synthetic roll number, then keeps `rollNumber` private (owner-only, never sent to AI or public APIs). AI bots know general IITG life and are instructed not to invent missing dates, mess menus, or deadlines.
7. **Everyday polish & safety** — Optimistic likes/reposts/bookmarks with rollback, `@`/`#` autocomplete, 25s `"Show N new posts"` polling, keyboard shortcuts (`N`, `/`, `J`/`K`, `L`, `Esc`), modal focus trapping, `bcryptjs` passwords, Zod `.strict()` validation, regex escaping, `64kb` body cap, locked CORS, and safe React link rendering (no raw HTML).

## How it works (simple architecture)

The app is **4 pieces** working together:

1. **Web app (React + Vite)** — feeds, channels, threads, profiles, MRI views, and the Grok Command Center.
2. **Backend server (Express + TypeScript)** — validates requests, saves posts, ranks feeds, and orchestrates AI replies.
3. **Storage (MongoDB + Redis)** — **MongoDB** stores users, posts, notifications, signal history, and the interest graph permanently. **Redis** speeds up snapshots, tracks the last 30 user events, enforces rate limits, and trips circuit breakers when an AI provider fails (if Redis stops, the app keeps running).
4. **AI router & providers** — reads your post, picks a healthy free-tier AI provider, streams the reply live via **Server-Sent Events (SSE)**, and falls back to another provider if an auto-routed call fails.

```mermaid
flowchart LR
  UI["Web App<br/>(React, :5173)"] -->|"REST + SSE"| API["Backend Server<br/>(Express, :5000)"]
  API --> DB[("MongoDB<br/>Permanent data")]
  API --> CACHE[("Redis<br/>Cache &amp; safety helper<br/>(fail-open)")]
  API --> AI["AI Providers<br/>Gemini · Groq · OpenRouter"]
```

### What happens when you tag `@grok`?

```mermaid
flowchart LR
  A["Post with @grok"] --> B["Find AI tags<br/>(max 2 per post)"]
  B --> C["Score question<br/>coding · reasoning ·<br/>quick Q&amp;A · creative"]
  C --> D["Check cache &amp;<br/>rate limits"]
  D -->|"cache hit"| E["Stream saved answer"]
  D -->|"cache miss"| F["Build thread +<br/>user context"]
  F --> G["Stream reply from<br/>best healthy model"]
  G -->|"fails or circuit OPEN"| H["Failover to backup model"]
  G -->|"succeeds"| I["Save reply + stats<br/>&amp; update summary"]
```

- **Coding / deep reasoning** → **Gemini**
- **Short factual Q&A** → **Groq** (`GROQ_MODEL_FAST`)
- **Creative / writing** → **OpenRouter**
- **Follow-up replies** → gently sticks with the same model unless the topic clearly shifts
- **Direct tags** (`@gemini`, `@groq`, `@openrouter`) → pin that provider directly (if unconfigured, return a graceful failed card instead of silently swapping)

<details>
<summary>More diagrams: live streaming sequence &amp; Docker topology</summary>

```mermaid
sequenceDiagram
  participant You as Browser (useSSE)
  participant API as Express Server
  participant Buf as Replay Buffer (60s)
  participant AI as AI Provider
  participant DB as MongoDB

  You->>API: POST /api/posts (@grok)
  API->>DB: Save post
  API-->>You: 201 { post, aiPending[] }
  You->>API: GET /api/posts/:id/stream
  AI-->>Buf: Stream chunks
  Buf-->>You: SSE delta events
  API->>DB: Save AI reply + stats
  Buf-->>You: SSE done
```

```mermaid
flowchart LR
  FE["frontend :5173"] --> BE["backend :5000<br/>(auto-seeds DB)"]
  BE --> MG[("mongo :27017")]
  BE --> RD[("redis :6379")]
```

</details>

## Context window & MRI scans

**Use case:** Give every AI reply the right thread history *and* each student's actual campus interests—and let users inspect, mute, or reset exactly what the system uses. *(In this app, **X-Ray** inspects a single AI reply's routing stats; **MRI** inspects the full thread budget or profile algorithm.)*

### 1. How the context window works

- **Thread context (what the conversation is about):** Walks the exact reply branch up to 30 turns, pins the root post + direct quoted post (`depth-1`, never recursing into nested quotes), peeks at the top 2–3 sibling replies, and summarizes older replies (8+ turns) into a branch-local summary (`GROQ_MODEL_FAST`, with a deterministic heuristic fallback).
  - *Anti-hog trimming & native turns:* Any single long turn is head+tail trimmed (`60%` of the recent-turn budget for older turns, `75%` for the immediate parent so follow-ups like *"fix line 12"* stay intact). Trailing pairs from the same AI provider are sent as native `user`/`assistant` turns for smoother continuation.
- **User context (who is asking) — 3 tiers:**
  - **Tier 1 (Hot window):** Last **30** user events in a Redis `LIST` (`7d` TTL, 30-min view dedupe), backed by MongoDB `UserSignalEvent` (`30d` TTL — storing all 14 event types listed in [Math & budgets](#1-signal-time-decay-7-day-half-life)).
  - **Tier 2 (Affinity + `.md` dossier):** Time-decayed scores per channel, hashtag, author, and AI category (computed from up to the latest **100** `UserSignalEvent` docs in MongoDB), plus an auto-updated Markdown dossier (`profileMarkdown`) written by `GROQ_MODEL_FAST` and stored in MongoDB (`UserContextProfile`, falling back cleanly to a template summary if Groq is unavailable).
  - **Tier 3 (Interest graph):** Weighted edges in MongoDB `UserGraphEdge` (`engages_channel`, `engages_tag`, `engages_author`, and `co_occurs_tag` — pairs of hashtags that appear together on posts), strictly scoped per user.

```mermaid
flowchart LR
  ACT["User events<br/>(14 signed types)"] --> T1["Tier 1: Redis LIST<br/>(hot 30, 7d TTL)"]
  ACT --> MLOG[("MongoDB<br/>UserSignalEvent (30d)")]
  MLOG -->|"latest 100 events"| T2["Tier 2: Decayed scores<br/>+ Groq .md dossier"]
  T2 --> T3["Tier 3: UserGraphEdge<br/>(MongoDB graph)"]
  T2 --> FEED["For You feed<br/>ranking + mute + serendipity"]
  T3 --> FEED
  T2 --> LLM["All 4 AI agents<br/>&lt;user_context&gt; XML block"]
```

**Tech & privacy rules:**
- All six XML framing tags (`recent_branch`, `thread_summary`, `root_post`, `quoted_post`, `sibling_replies`, `user_context`), `channel`, author `flair`, checkpoint turns, and dossier `name`/`bio` pass through `escapeContextDelimiters()` so injected tags cannot break out of their section.
- `rollNumber` is marked `select: false` in MongoDB and never enters signals, graph edges, `.md` dossiers, or AI prompts.
- Personalized AI calls hash `(userId | userContextText)` into a user-scoped cache key (`computeScopeHash`) so one user's answer never serves to another.
- If a prompt exceeds a provider's budget, `<user_context>` is shrunk and dropped **first** before trimming thread history.

### 2. Dual MRI scans (see inside the system)

| Scan | Where | What it does? | Technical details |
| :--- | :--- | :--- | :--- |
| **Profile MRI** | `/profile/:handle` → **`My Algorithm`** (owner-only) | Shows everything the app knows about your interests, why your feed changed, and lets you mute, download, pause, or wipe it. | Calls `GET /api/users/me/context`: Tier 1 event list (`redis` / `mongo_fallback`), Tier 2 bars (click-to-mute), inline SVG radial graph (Tier 3), `profileMarkdown` with `Copy`/`Download .md`, top-5 ranking shifts (evaluated over top-30 gravity candidates), toggles & `DELETE` reset. |
| **Thread MRI** | `/post/:id` → **`Inspect Context`** | Highlights which posts in a thread the AI actually reads and which ones get cut off. | Calls `GET /api/posts/:id/context-scan` (**0 LLM API calls**). Color-codes posts: **Blue** (root/quote), **Amber** (summary checkpoint), **Green** (recent turns), **Slate dashed** (siblings), **Dimmed** (outside budget). Includes a live budget switcher (`Groq 2.8k` / `Gemini 6k` / `OpenRouter 6.4k`) and viewer-only `<user_context>` preview. |

## Math & budgets

Every formula below matches `backend/src/services/`.

### 1. Signal time decay (7-day half-life)

$$w_{\text{decayed}}(e) = w(e) \cdot \exp\!\left(-\frac{\ln 2}{7} \cdot \max(0,\; \Delta t_{\text{days}})\right)$$

| Term | Definition |
| :--- | :--- |
| $e$ | One `UserSignalEvent` from the last 30 days (latest 100 processed per user). |
| $w(e)$ | Signed base weight by event type: `view = +1`, `search = +2`, `like = +3`, `repost = +4`, `ai_prompt = +4`, `bookmark = +5`, `create_post = +5`, `reply = +6`, `follow = +7`; reversals `unlike = -3`, `unrepost = -4`, `unbookmark = -5`, `unfollow = -7`, `mute_topic = -8`. |
| $\Delta t_{\text{days}}$ | Event age in days: $(\text{now} - e.\text{createdAt}) / 86{,}400{,}000$. Clamped to $\ge 0$ to ignore clock skew. |
| $\frac{\ln 2}{7} \approx 0.099$ | Decay constant. At $\Delta t_{\text{days}} = 7$, the event retains exactly $50\%$ of its original weight. |

For each key $k$ (channel, hashtag, author, or AI category), raw affinity is the sum of matching decayed weights:

$$S(k) = \sum_{e \text{ matching } k} w_{\text{decayed}}(e)$$

Keys that are muted or satisfy $S(k) \le 0$ are dropped from ranked lists. If a user has fewer than `3` recorded events, cold-start priors are seeded when `user.branch` is set (`academics: 1.5`, `placements: 1.0`, branch tag `1.2` for `CSE/DS&AI/MnC/ECE/EEE/EP`; otherwise `academics: 1.2`, `general: 1.0`), from `yearLabel` (`clubs: 1.1` for 1st–2nd Year; `placements: 1.2` for 3rd–4th Year/MTech), and from up to `5` followed non-AI users (`1.5` each). Channel/hashtag priors carry `prior: true`; `rollNumber` is never used.

### 2. Global gravity score (*For You* baseline)

$$G(p) = \frac{2L + 3R + 4C + 1}{(\max(0,\; h) + 2)^{1.5}}$$

| Term | Definition |
| :--- | :--- |
| $p$ | Candidate root post (`parentPostId === null`, not deleted, not `aiStatus === 'failed'`). |
| $L, R, C$ | Likes count ($L$), reposts count ($R$), and direct non-pruned reply count ($C$), each non-negative (clamped $\ge 0$ in `computeGravityScore`). Replies carry the highest weight (`4`). |
| $+1$ | Baseline numerator so zero-engagement new posts keep a positive score. |
| $h$ | Post age in hours: $(\text{refTimeMs} - p.\text{createdAt}) / 3{,}600{,}000$. |
| $+2$ | Smoothing offset preventing division by near-zero right after posting. |
| $1.5$ | Decay exponent governing how quickly older posts lose rank relative to engagement. |

### 3. Personalized *For You* score & 20% serendipity reserve

Each signal dimension is normalized against the user's highest score in that dimension (with a minimum denominator of `1`, preventing tiny noisy values from scaling up to `1.0`):

$$\hat{s}_{\text{ch}}(p) = \text{clamp}\!\left(\frac{S_{\text{ch}}(p.\text{channel})}{\max(1,\; \max_c S_{\text{ch}}(c))},\; 0,\; 1\right)$$

$$\hat{s}_{\text{tag}}(p) = \max_{t \in p.\text{hashtags}}\; \text{clamp}\!\left(\frac{S_{\text{tag}}(t)}{\max(1,\; \max_u S_{\text{tag}}(u))},\; 0,\; 1\right)$$

$$\hat{s}_{\text{author}}(p) = \text{clamp}\!\left(\frac{S_{\text{author}}(p.\text{author})}{\max(1,\; \max_a S_{\text{author}}(a))},\; 0,\; 1\right)$$

Each normalized affinity maps to a bounded boost (or a mute penalty $m = -0.70$):

$$b_{\text{ch}} = 0.45\,\hat{s}_{\text{ch}}(p), \quad b_{\text{tag}} = 0.40\,\hat{s}_{\text{tag}}(p), \quad b_{\text{author}} = 0.35\,\hat{s}_{\text{author}}(p)$$

$$\text{finalScore}(p) = \begin{cases} G(p) \cdot \max(0.2,\; 1 - 0.70) = 0.30\,G(p) & \text{if channel, any tag, or author is muted} \\ G(p) \cdot \max(0.2,\; 1 + b_{\text{ch}} + b_{\text{tag}} + b_{\text{author}}) & \text{otherwise} \end{cases}$$

- **Boost cap:** Max multiplier is $1 + 0.45 + 0.40 + 0.35 = 2.20\times$ gravity, so personalization cannot bury much stronger campus posts.
- **Mute suppression:** Any muted channel, hashtag, or author applies the single `-0.70` penalty (`0.30×` gravity) without deleting underlying signal history.
- **Serendipity slot:** When the user has a positive top unmuted channel, every 5th slot ($i \bmod 5 = 4$: indices `4, 9, 14, ...`, **20%** of the feed) picks the highest $G(p)$ unused post outside that top channel (preferring non-muted posts) and labels it `Fresh on campus`.

### 4. Deterministic `@grok` router scoring (`<1ms`, zero LLM calls)

First strip `@grok`, `@gemini`, `@groq`, and `@openrouter` mentions to produce `cleaned`, then score four buckets:

| Bucket | Formula | Signal definition | Target provider |
| :--- | :--- | :--- | :--- |
| **Coding** | $s_{\text{coding}} = \min(9, 3 h_{\text{code}})$ | $h_{\text{code}}$ = `1` if a fenced/inline code block exists + count of unique stack-trace names (`TypeError`, `ReferenceError`, `SyntaxError`, `RangeError`, `Exception`, `Traceback`) + unique syntax keywords (`function`, `const`, `async`, `import`, `regex`, `docker`, `sql`, `api`, `git`) + `1` if `SELECT ` appears. | `gemini` |
| **Reasoning** | $s_{\text{reasoning}} = \min(8, 2 h_{\text{reason}})$ | $h_{\text{reason}}$ = `1` if `cleaned.length > 140` + `1` if `threadTurns >= 3` + count of matched cues (`why`, `explain`, `compare`, `trade-off`, `architecture`, `prove`, `derive`, `algorithm`, `complexity`, `step by step`, `pros and cons`). | `gemini` |
| **Quick Q&A** | $s_{\text{qa}} = \min(6, 3 h_{\text{qa}})$ | $h_{\text{qa}}$ = `1` if `cleaned.length <= 90` with exactly one `?` + count of matched cues (`what is`, `who is`, `when`, `define`, `convert`, `tl;dr`, `short`, `capital of`). | `groq` (`fast`) |
| **Creative** | $s_{\text{creative}} = 3 \cdot \mathbb{I}[\text{cue}]$ | `3` if any cue matches (`write`, `poem`, `tweet`, `roast`, `joke`, `pitch`, `rewrite`, `tagline`, `thread idea`, `story`), else `0`. | `openrouter` |

- **Stickiness (`+3`):** If a previous `@grok` reply exists in the ancestors on a configured provider whose circuit breaker is not `OPEN` (temporarily paused after repeated failures), and either `cleaned.length <= 120` or a referential cue matches (`that`, `it`, `this`, `fix line`, `shorter`, `elaborate`, `why did`, `what about`), add `+3` to that provider's bucket—unless another bucket already scores `>= 5`.
- **Tie-breaker:** If all buckets score `0`, category is `general`. Ties prefer the sticky bucket if tied; otherwise `groq` when `cleaned.length <= 100` and `gemini` when `cleaned.length > 100`.
- **Groq tiering:** Uses `GROQ_MODEL_REASON` when `coding > 0`, `reasoning > 0`, `cleaned.length > 100`, or when Groq is invoked as a fallback provider; otherwise `GROQ_MODEL_FAST`.
- **Direct tags:** `@gemini`, `@groq`, and `@openrouter` skip scoring and pin that provider directly (never silently swapping if unconfigured).

### 5. Per-provider context budgets (characters, ~4 chars/token)

| Provider | Total | `<user_context>` | Root + Quote | Siblings (cap) | Summary | Recent Turns (cap) | Trigger Post |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Groq** | `2,800` | `200` | `450` | `300` (2) | `550` | `1,150` (4) | `350` |
| **Gemini** | `6,000` | `360` | `800` | `500` (3) | `1,200` | `2,900` (8) | `600` |
| **OpenRouter** | `6,400` | `380` | `800` | `500` (3) | `1,200` | `3,300` (6) | `600` |

*`Trigger Post`* is the final message containing the AI tag that kicked off the reply. Unused characters from `Root + Quote`, `Siblings`, `Summary`, and `Trigger Post` spill into `Recent Turns` (after subtracting `<user_context>` used, keeping turn caps fixed). On overflow or `@grok` runtime failover (e.g., Gemini → Groq), `<user_context>` is shrunk and dropped **first** before trimming thread history, summaries, siblings, or root/quote posts.

## Try it out

- **Seeded community:** **16 accounts** (4 AI: `@grok`, `@gemini`, `@groq`, `@openrouter` · 9 verified IITG clubs/boards · 3 students) and **36 campus posts** across all 6 channels.
- **Demo login:** `@iitg_dev` / `password123` · **Sample Sign Up rolls:** `230101042`, `240121011`, `220102019`.

| Page | What to try |
| :--- | :--- |
| **`/auth`** | Switch to **Sign Up** and click a sample roll number to see the instant student preview |
| **`/home`** | Filter by channel pills, or post something tagging `@grok` or `@gemini @groq` |
| **`/post/:id`** | Open an AI thread, click the **Grok X-Ray pill**, or toggle **`Inspect Context`** for Thread MRI Mode |
| **`/explore`** | Check **Campus Notices**, click a trending `#hashtag`, or search by hostel/branch |
| **`/grok`** | See live AI provider health and try the **Test Router** with zero API cost |
| **`/profile/:handle`** | View flairs/badges, `@grok` (**Replies** tab), or your own **`My Algorithm`** Profile MRI tab |

## Future plans & campus ecosystem

Planned integrations with existing IITG student systems:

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
npm test            # runs 180 automated tests (23 files)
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
tests/     14 backend · 7 frontend · 2 launcher test files (180 tests total)
scripts/   One-click launchers: start.mjs (local) & docker-start.mjs (Docker)
docs/      2-page architecture-note.pdf, DESIGN.md, specs/plans, PS.pdf & screenshots
```

</details>

<details>
<summary>Environment variables (<code>.env.example</code>)</summary>

Leaving any API key or model env var empty turns that AI provider off cleanly—the rest of the app still works. To enable live replies, set the key **and** model variable (`GROQ_MODEL_FAST` and/or `GROQ_MODEL_REASON` for Groq).

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` / `HOST` | `5000` / `0.0.0.0` | Backend port and host |
| `NODE_ENV` | `development` | Runtime environment |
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
| `USER_DOSSIER_MAX_PER_MIN` | `6` | Global limit for Groq `.md` user dossier refreshes |
| `VITE_API_TARGET` | `http://localhost:5000` | Frontend proxy target |

</details>

<details>
<summary>API endpoints (REST &amp; SSE streaming)</summary>

Logged-in requests pass `x-user-id: <user.id>` (`x-user-handle` also works for curl). `Opt` = works signed out; returns personalized/owner-scoped extras when signed in.

| Method | Path | Auth | What it does |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | No | Checks MongoDB and Redis status |
| `GET` | `/api/auth/roll/:rollNumber` | No | Looks up a synthetic roll number |
| `POST` | `/api/auth/signup` · `/login` | No | Create account / sign in |
| `GET` | `/api/auth/me` | Yes | Gets the signed-in user |
| `PUT` | `/api/users/onboarding` · `/profile` | Yes | Updates handle, bio, and student flair |
| `GET` | `/api/users/suggestions` | Yes | Suggested accounts to follow |
| `GET` | `/api/users/:handle` | Opt | Profile + posts/replies/likes (AI opens on `replies`) |
| `GET` | `/api/users/me/context` | Yes | Owner-only Profile MRI payload |
| `PUT` | `/api/users/me/context/settings` | Yes | Updates personalization toggles & muted keys |
| `POST` | `/api/users/me/context/refresh` | Yes | Recomputes Tier 2/3 & refreshes Groq `.md` dossier |
| `DELETE` | `/api/users/me/context` | Yes | Resets user signals, dossier & interest graph |
| `POST` | `/api/users/:id/follow` | Yes | Follow or unfollow |
| `GET` | `/api/posts/feed` | Yes | *For You* or *Following* feed (with channel filter) |
| `POST` | `/api/posts` · `/:id/reply` | Yes | Create post or reply (starts AI replies if tagged) |
| `GET` | `/api/posts/:id` · `/:id/context-scan` | Opt | Full thread / Thread MRI budget scan (0 API calls) |
| `DELETE` | `/api/posts/:id` | Yes | Deletes post (or leaves a tombstone placeholder if it has replies) |
| `POST` | `/api/posts/:id/like` · `/repost` · `/bookmark` | Yes | Toggle like, repost, or bookmark |
| `POST` | `/api/posts/:id/retry-ai` | Yes | Retries a failed AI reply (author only) |
| `GET` | `/api/posts/:id/stream` | Yes | Live SSE stream for an AI reply (`id` = `pendingId`) |
| `GET` | `/api/bookmarks` | Yes | Saved posts |
| `GET` | `/api/trends` | Opt | Campus Trending & Notices (personalized when signed in) |
| `GET` | `/api/search` | Opt | Search posts, hashtags, channels, or users |
| `GET` / `POST` | `/api/notifications` · `/read` | Yes | View / mark notifications read |
| `GET` / `POST` | `/api/grok/telemetry` · `/test-route` | Opt | Provider health stats / dry-run router test |

</details>

<details>
<summary>Where data is stored</summary>

| Data | Location | Persisted? |
| :--- | :--- | :--- |
| API keys & local config | `.env` (gitignored; template in `.env.example`) | Local only |
| Users, posts, notifications, AI stats, context profiles & graph edges | MongoDB (`mongo_data` volume in Docker) | Yes |
| Feed snapshots, Tier 1 user signal window (30 events), cache, circuits, rate limits | Redis (`redis_data` volume; optional) | Temporary |
| Synthetic roll-number list | `backend/src/data/rollDirectory.ts` | Static demo data |
| UI screenshots | `docs/screenshots/` | Static files |

</details>

## License

This project is licensed under the **MIT + NO CLAUDE License (`MITNC-1.0`)** — see [LICENSE](LICENSE) for full terms (based on [the-shop/mitnc](https://github.com/the-shop/mitnc)).  
*Note: `MITNC-1.0` is a custom source-available license, not an OSI-approved MIT license.*
