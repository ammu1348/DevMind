# DevMind

**Think. Plan. Build. Test. Evolve.**

DevMind is a multi-agent AI workspace that turns a plain-language description into a small web app (HTML, CSS, JavaScript). A Planner agent writes a structured plan, a Coder agent writes the files, a deterministic Tester checks the result, and a conditional Fixer repairs failures. Every repair is compared against the previous version, and a repair that makes things worse is rolled back.

It is a learning and portfolio project, built to explore how far a small agent pipeline can be made measurable and safe. It is not a production-grade product.

- **Live demo:** https://dev-mind-theta.vercel.app
- **GitHub:** https://github.com/ammu1348/DevMind

## Problem statement

LLMs generate code that often looks plausible but fails to run: unbalanced tags, missing element ids, calls to functions that do not exist. DevMind asks a narrow question: *can a small pipeline of role-specialised agents, checked by deterministic tests, produce more working apps than a single generation call, and can that be measured honestly?*

## Screenshots

| Login | Home |
|---|---|
| ![Login](docs/screenshots/v2-login.png) | ![Home](docs/screenshots/v2-workspace.png) |

| Builder | History (dark) |
|---|---|
| ![Builder](docs/screenshots/v2-agents.png) | ![Version History (Dark Mode)](docs/screenshots/v2-preview.png) |

| Analytics | Version history |
|---|---|
| ![Analytics](docs/screenshots/v2-code.png) | ![Version History](docs/screenshots/v2-tests.png) |

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite, PWA (installable), light / dark / system theme |
| Backend | Node.js + Express |
| AI | Google Gemini API (called from the backend only) |
| Auth and database | Supabase (Auth, PostgreSQL, Row Level Security) |
| Validation | Zod schemas for agent outputs |
| Offline evaluation | Playwright (`playwright-core`) with a local Edge browser |
| Hosting | Vercel (frontend), Render (backend) |

## Architecture

```mermaid
flowchart LR
    U[User prompt] --> A[Server: verify Supabase JWT + per-user rate limit]
    A --> P[Planner Agent<br/>structured plan, Zod-validated]
    P --> C[Coder Agent<br/>index.html, style.css, script.js]
    C --> T[Tester<br/>18 deterministic static checks, no AI]
    T -->|all pass| V[Sandboxed iframe preview]
    T -->|fail and FIXER_ENABLED| F[Fixer Agent<br/>max 2 attempts]
    F --> R{Re-test and compare<br/>with previous version}
    R -->|improved without regression| T
    R -->|regression| B[Roll back to best version]
    B --> V
    V --> S[(Supabase PostgreSQL<br/>projects, project_versions,<br/>generation_metrics, RLS)]
    A -. SSE events .-> UI[Browser: live agent timeline]
```

Planner, Coder and Fixer are roles of **one underlying Gemini model**, with different system prompts and output schemas. They are not independently trained models. The Tester is deterministic code with no AI call.

### Agent responsibilities

| Agent | Responsibility |
|---|---|
| **Planner** | Turns the prompt into a structured, Zod-validated plan (features, UI, requirements). |
| **Coder** | Writes `index.html`, `style.css` and `script.js` from the plan. For follow-up edits it receives the current files and the change request. |
| **Tester** | Deterministic, no AI calls. Runs 18 static checks: file presence, HTML structure and balanced tags, JavaScript syntax, `getElementById` / `querySelector` id matching, duplicate ids, no `eval()`, no external network calls, undefined-function detection (AST-based), CSS balance. |
| **Fixer** | Runs only when the Tester fails and `FIXER_ENABLED` is on. At most two attempts per generation. Receives the failed checks and the relevant files. |

### Regression detection and rollback

1. Before a repair, the current version and its test results are kept.
2. After the repair, the Tester runs again and the new results are compared with the previous ones.
3. If a repair breaks something that previously passed, it is rejected and the best-performing version is restored.
4. The outcome (accepted or rolled back) is reported in the UI.

In production this comparison uses the **static** results only. See [Limitations](#limitations).

### Streaming, authentication, RLS and version history

- **SSE streaming:** generation progress (agent status, duration, test results, repair attempts) is streamed from real backend events. Follow-up editing is not streamed yet.
- **Authentication:** the server verifies the Supabase JWT on AI endpoints and applies per-user rate limiting. Prompt length is capped at 2,000 characters and Gemini 503 / 429 responses are retried.
- **Row Level Security:** every project and version row is restricted to its owner. Cross-user isolation was tested with two real accounts (`server/eval/rls-test.js`): user B could not read, update or delete user A's project.
- **Version history:** `project_versions` is append-only (insert and select only). Each version stores the prompt, requirements, files, plan, test results and repair report. Restoring an old version **creates a new version** instead of rewriting history.

## Evaluation

All numbers below were measured and are reported as they came out.

### Historical 30-prompt benchmark (19 December 2026)

30 prompts (8 simple, 10 medium, 8 hard, 4 ambiguous; see `server/eval/prompts.json`) were run through the full pipeline twice: Fixer OFF (`FIXER_ENABLED=false`) and Fixer ON. Model: `gemini-3.5-flash-lite`.

- **Static:** the 18 deterministic checks.
- **Runtime:** the app is loaded in a real browser (Playwright / Edge) and must produce zero `pageerror` / `console.error` events within 1 second.

| Mode | Overall pass | Static pass | Runtime pass | Avg AI calls | Avg latency |
|---|---|---|---|---|---|
| Fixer OFF | 10/30 | 17/30 | 14/30 | 1.93 | 45.1s |
| Fixer ON | 16/30 | 16/30 | 27/30 | 3.03 | 41.2s |

The Fixer raised overall pass from 10/30 to 16/30 and runtime pass from 14/30 to 27/30, at the cost of about one extra AI call per app. Static pass dropped slightly (17/30 to 16/30). Per-prompt results are in `server/eval-results-off.json` and `server/eval-results-on.json`. These results are preserved unchanged as the historical baseline.

**Caveats:** one run per configuration, one small model, and a 1-second runtime window. Differences of a few prompts can be within normal LLM variability.

### V2 five-prompt pilot (reported separately)

| Configuration | Passed |
|---|---|
| Historical pipeline, Fixer OFF | 4/5 |
| V2 static, Fixer ON | 4/5 |
| V2 combined, Fixer ON | 5/5 |

This is a **pilot of five prompts only**. It is not a benchmark and does not show a statistically meaningful improvement. **The full independent V2 benchmark has not been completed.**

## Testing and security

| Item | Result |
|---|---|
| Automated regression tests | **21 passed** (auth, API, edit / version, SSE, Tester) |
| Offline verification cases | **28 matched their expected outcomes** (runtime 4, functional 12, repair 12) |
| Total | **49 successful verification cases** |
| Dependency audit | Zero known server dependency vulnerabilities at the last `npm audit` |
| Live checks | Follow-up editing and version restore verified on the deployed app |

The 49 is a count of verification cases passing their expected outcome. It is **not** a success rate for generated apps (see the benchmark above for that).

Security measures: server-side JWT verification, per-user rate limiting, backend-only Gemini key, RLS on all user tables, sandboxed preview (`allow-scripts` iframe without access to auth tokens), and AST-based undefined-function detection. Generated code is never executed on the backend in production.

> **Production verification is static-only.** Browser runtime and functional testing (four interaction patterns) run offline and are never counted as production passes.

## Local setup

**Prerequisites:** Node.js, a Supabase project, a Gemini API key. For the offline runtime checks, a locally installed Microsoft Edge.

**Backend**

```bash
cd server
npm install
cp .env.example .env   # or create server/.env manually
npm run dev
```

`server/.env`:

```
GEMINI_API_KEY=<your key>
GEMINI_MODEL=gemini-3.5-flash-lite
PORT=5000
FIXER_ENABLED=true
SUPABASE_URL=<your project url>        # used for JWT verification
SUPABASE_ANON_KEY=<your anon key>      # used for JWT verification
```

<!-- VERIFY: confirm the exact Supabase variable names against server/middleware or server/index.js before publishing -->

**Frontend**

```bash
cd client
npm install
npm run dev
```

`client/.env`:

```
VITE_SUPABASE_URL=<your project url>
VITE_SUPABASE_ANON_KEY=<your anon key>
VITE_API_URL=http://localhost:5000   # optional; this is the default
```

Never commit `.env` files or API keys.

**Database**

Run the SQL files in `supabase/` in the Supabase SQL editor: `projects`, `project_versions` and `generation_metrics`. Row Level Security policies restrict rows to their owner, but RLS alone does not grant table access, so the migrations also include `grant select, insert ... to authenticated` (for example on `project_versions`). Review each file before applying. Deleting a project cascades to its versions.

**Offline evaluation (optional)**

```bash
cd server
node eval/run_eval.js --fixer=off
node eval/run_eval.js --fixer=on
```

These make real Gemini API calls and may incur cost.

## Limitations

- Builds small single-page HTML / CSS / JavaScript apps only; not full-stack apps, not React projects.
- Production verification is static-only. Runtime and functional testing run offline, and functional tests cover four interaction patterns only.
- The historical benchmark is a single run per configuration on one small model, and its runtime check only looked for load-time errors within 1 second.
- The V2 evidence is a five-prompt pilot. The full V2 benchmark is not done.
- Ambiguous prompts (for example "Build a dashboard") pass if the app loads cleanly; whether it matches the user's intent is judged manually.
- Planner, Coder and Fixer use the same underlying Gemini model and may share blind spots. The Tester is deterministic.
- Follow-up editing is not streamed; generation streaming is live.
- Token usage is stored only when the model returns it; otherwise it is `null`. No cost figures are estimated.

## Future scope

- Run runtime and functional tests in production through an isolated browser worker (separate service, no network, no secrets, strict time and memory limits).
- Complete the full V2 benchmark with repeated runs and a held-out prompt set.
- Support more functional-test patterns and mark unsupported requirements explicitly.
- Stream follow-up edits.
- Add CI to run the automated tests on every push.

## License

MIT — see [LICENSE](LICENSE).
