# DevMind

**Think. Plan. Build. Test. Evolve.**

DevMind is a multi-agent AI software development workspace. You describe a small web application in plain language, and a team of agents plans it, writes the code, tests it, and fixes failures before showing you a live preview.

**Live demo:** https://dev-mind-theta.vercel.app

## Screenshots

![Login](docs/screenshots/login.png)

![Workspace](docs/screenshots/workspace.png)

![Agents](docs/screenshots/agents.png)

![Preview](docs/screenshots/preview.png)

![Code](docs/screenshots/code.png)

![Plan](docs/screenshots/plan.png)

![Tests](docs/screenshots/tests.png)

## How it works

```
User prompt
  -> Planner Agent   turns the requirement into a structured plan
  -> Coder Agent     writes index.html, style.css and script.js
  -> Tester Agent    runs deterministic static checks (no AI call)
  -> Fixer Agent     repairs failures, only when tests fail (max 2 attempts)
  -> Preview         sandboxed iframe, code view, plan view, test report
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

A fixed set of 10 prompts was run through the full pipeline on 19 December 2026:

- **10/10 prompts passed** all static checks
- **13/13 checks** per generated app
- **2 AI calls** per app on average
- Results are recorded in `server/eval-results.json`

Honest limits: the Tester performs static checks only (file presence, HTML structure, JavaScript syntax, element-id matching, unsafe patterns, CSS balance). Generated apps are not runtime-tested automatically, and DevMind currently builds small single-page HTML/CSS/JS apps — not full-stack applications.

Run it yourself:

```bash
cd server
npm run eval
```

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
