# DevMind

**Think. Plan. Build. Test. Evolve.**

DevMind is a multi-agent AI software development workspace. You describe a small web application in plain language, and a team of agents plans it, writes the code, tests it, and fixes failures before showing you a live preview.

**Live demo:** https://dev-mind-theta.vercel.app  
**Eval:** Fixer OFF 10/30 → Fixer ON 16/30 (30 prompts, static + runtime checks)

## Screenshots

| Login | Workspace |
|---|---|
| ![Login](docs/screenshots/login.png) | ![Workspace](docs/screenshots/workspace.png) |

| Agents | Preview |
|---|---|
| ![Agents](docs/screenshots/agents.png) | ![Preview](docs/screenshots/preview.png) |

| Code | Tests |
|---|---|
| ![Code](docs/screenshots/code.png) | ![Tests](docs/screenshots/tests.png) |

## How it works

```mermaid
flowchart LR
    U[User prompt] --> P[Planner Agent]
    P --> C[Coder Agent]
    C --> T[Tester Agent<br/>18 deterministic checks, no AI]
    T -->|fail| F[Fixer Agent<br/>max 2 attempts]
    F --> T
    T -->|pass| V[Sandboxed preview<br/>allow-scripts iframe]
    V --> S[(Supabase PostgreSQL<br/>Row Level Security)]
```

All agents use the same underlying Gemini model with different roles, system prompts and output schemas. They are not independently trained models.

## Features

- Email and Google login with Supabase Auth
- Structured, schema-validated agent outputs (Zod)
- Real agent status and duration from actual execution — no simulated activity
- Sandboxed live preview of the generated app (`allow-scripts` iframe)
- Code, plan and test-report views
- Save projects to Supabase PostgreSQL with Row Level Security
- Per-file download of generated code
- Analytics counted only from your own saved projects
- PWA installable, grey/black premium UI
- Gemini retry handling for 503/429 responses

## Tech stack

- **Frontend:** React + Vite
- **Backend:** Node.js + Express
- **AI:** Google Gemini API (backend only, key never reaches the browser)
- **Database & Auth:** Supabase (PostgreSQL + Auth + RLS)
- **Validation:** Zod

## Evaluation

DevMind is measured, not just demoed. On 19 December 2026, 30 prompts
(8 simple, 10 medium, 8 hard, 4 ambiguous — see `server/eval/prompts.json`)
were run through the full pipeline twice: once with the Fixer agent
disabled (`FIXER_ENABLED=false`) and once with it enabled. Every generated
app was checked two ways:

- **Static:** 18 deterministic checks (file presence, HTML structure and
  balanced tags, JavaScript syntax, element-id matching for
  `getElementById` and `querySelector`, duplicate ids, no `eval()`,
  no external network calls, no calls to undefined functions, CSS balance)
- **Runtime:** the app is loaded in a real browser (Playwright/Edge) and
  must produce zero `pageerror` / `console.error` events within 1 second

Model: `gemini-3.5-flash-lite`

| Mode | Overall pass | Static pass | Runtime pass | Avg AI calls | Avg latency |
|---|---|---|---|---|---|
| Fixer OFF | 10/30 | 17/30 | 14/30 | 1.93 | 45.1s |
| Fixer ON | 16/30 | 16/30 | 27/30 | 3.03 | 41.2s |

The Fixer raises the overall pass rate from 10/30 to 16/30 and runtime
pass from 14/30 to 27/30, at the cost of about one extra AI call per app.
Static pass slightly drops (17/30 to 16/30); both numbers are reported
as measured. Full per-prompt results: `server/eval-results-off.json` and
`server/eval-results-on.json`.

Row Level Security was also tested with two real accounts
(`server/eval/rls-test.js`): user B could not read, update or delete
user A's project (read 0 rows, update permission denied, delete 0 rows).

Run the eval yourself:

```bash
cd server
node eval/run_eval.js --fixer=off
node eval/run_eval.js --fixer=on
```

## Limitations

- Builds small single-page HTML/CSS/JS apps only — not full-stack apps,
  not React projects
- Agent status is shown after generation finishes, not streamed live
- Runtime check verifies the app loads without errors; it does not click
  through every feature, so requirement fit is not fully proven
- Rate limiting on `/api/generate` is per IP; per-user limiting needs
  server-side auth verification, which is not implemented yet
- Ambiguous prompts ("Build a dashboard") pass if the app loads cleanly;
  whether it matches what the user meant is judged manually

## Run locally

Backend:

```bash
cd server
npm install
# create server/.env with GEMINI_API_KEY, GEMINI_MODEL, PORT
npm run dev
```

Frontend:

```bash
cd client
npm install
# create client/.env with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

Database: create the `projects` table with Row Level Security so each user can only access their own projects.

## Security notes

- Gemini API key stays on the server only
- Generated code is never executed on the backend
- Preview runs in a sandboxed iframe without access to auth tokens
- Row Level Security restricts every project row to its owner
