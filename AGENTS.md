# AGENTS.md

Read `docs/DESIGN.md` for architecture, schemas, API contracts, and technical details. This file defines hard constraints, security rules, and workflow hygiene.

## 1. Scope & PS Hard Constraints

- Build **Web Track, Task A only** (text-only X clone with `@grok` AI). Do not work on Task B unless explicitly asked.
- Stay strictly within text-only scope: no image/media uploads, no OS push notifications, no JWT/OAuth/cookies, and no WebSockets.
- Required stack: React frontend, Node.js + Express backend, MongoDB + Mongoose, Redis (bonus), and free-tier Gemini / Groq / OpenRouter APIs.
- Keep X's Light Theme (`#FFFFFF`, `#0F1419`, `#EFF3F4`, `#1D9BF0`) and responsive 3-column layout. No dark-mode toggle. (Refer to X website whenever in doubt. Try to replicate and limit AI slop. Use real UI with user-friendly ui features and good ux functionality for the user.)
- Keep `backend/seed.js` working via `npm run seed` (idempotent; seeds 6–10 accounts including `@grok`, `@gemini`, `@groq`, and `@openrouter`, plus 20+ posts).
- Keep `@grok` (auto-router) and `@groq` (direct Groq API) distinct.
- Work strictly on the requested task or stage; do not jump ahead or touch unrelated files.

## 2. Security & Secrets

- Never hardcode, log, or commit API keys, passwords, or `.env` files.
- Keep `.env.example` updated with placeholder values whenever adding an environment variable.
- Hash passwords before storage and never expose password hashes or internal fields in API responses.
- Validate all incoming payloads and enforce ownership checks before editing, deleting, or retrying user resources.
- Guard against injection and XSS: escape user search inputs, disallow raw HTML rendering, and allow only safe `http:`/`https:` links.
- Handle Redis disconnects and LLM errors gracefully without crashing the server or leaking stack traces/secrets to clients.

## 3. Git & GitHub Rules

- Work on focused branches (`feat/<topic>`, `fix/<topic>`, `chore/<topic>`) instead of committing directly to `main`.
- Make small, single-purpose commits with clear messages (e.g., `feat(feed): add snapshot pagination`).
- Do not force-push or rewrite pushed history unless explicitly asked.
- Check `git status` and staged diffs before committing; keep secrets, `node_modules/`, `dist/`, debug logs, and scratch files out of Git.

## 4. Code Quality & AI Policy

- Keep code simple, modular, and readable—favor clarity over clever abstractions or extra dependencies.
- Use ponytail for keeping code short and modular.
- write a complete code thinking of all edgecases and guardrailing. clarify with me in case of any structural or design or product decisions to be taken.
- use superowers for building this.
- Every line submitted must be explainable during evaluation interviews. Add brief comments only where the *why* is not obvious.
- Leave no dead code, unused imports, or leftover `.js`/`.jsx` duplicates after migrating files to TypeScript.

## 5. Verification & Submission Rules

- Before wrapping up a task, run relevant checks (typecheck, tests, build) for touched packages and report the exact commands and outcomes.
- Never claim a test, build, or check passed unless it was actually run.
- Do not invent missing specs or silently swap required behavior; flag blockers or ambiguities first.
- Keep `README.md` accurate for the submission (setup, Docker, `npm run seed`, demo credentials).
