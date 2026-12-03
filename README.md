# CodeMind AI

AI software engineering platform. **Phase 1**: accounts, sessions, daily project quota, dashboard. **Phase 2**: project files (tree + editor), safe ZIP upload, sandboxed live preview, teams screen.
Not built yet: AI providers, agent execution, memory, GitHub (see CHANGELOG.md). The teams screen shows real agent state from the database, and no agent runs until the AI phase exists, so every agent shows "idle".

Local-first: one Node.js process serves the web UI and the JSON API on the same port (default 8788), SQLite file for storage, **zero npm runtime dependencies**.

## Run (Termux or any machine)

Requires Node.js >= 22.18 (runs TypeScript files natively and ships `node:sqlite`).

```sh
git clone https://github.com/moazmmu988-wq/CodeMind-AI
cd CodeMind-AI
node server.js            # http://127.0.0.1:8788
```

Open `http://127.0.0.1:8788` in the phone browser, create an account, you are logged in immediately.
Data lives in `data/codemind.db` (created on first run, never committed).

Node prints `ExperimentalWarning: SQLite`: that is Node's notice that `node:sqlite` is still flagged experimental. It is harmless.

## Make an account Pro (manual, no billing in Phase 1)

```sh
node scripts/set-plan.ts you@example.com pro        # no expiry
node scripts/set-plan.ts you@example.com pro 30     # expires after 30 days, then behaves as Free
node scripts/set-plan.ts you@example.com free
```

See AI.md for the AI features.

## Tests

```sh
npm install      # dev tools only (typescript, @types/node); not needed to run or test
npm test         # node:test, 56 tests
npm run typecheck
```

See TESTING.md for what is and is not covered. Other docs: ARCHITECTURE.md, DATABASE_SCHEMA.md, API_DOCUMENTATION.md, SECURITY.md, QUOTA_SYSTEM.md, ENVIRONMENT_VARIABLES.md, DEPLOYMENT.md.
