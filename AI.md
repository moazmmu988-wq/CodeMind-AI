# AI (Phase 3)

Gemini only. One pinned model for every tier: `gemini-3.5-flash-lite` (Google lists it as Stable; no shutdown date on the deprecations page when checked, Dec 2026). No `-latest` alias, no preview build, no silent fallback. Fallback to another model happens only if `GEMINI_ALLOW_FALLBACK=true` and the pro model differs. If Google retires the model, the task fails with a message naming it.

## Keys
Up to 4 keys in `data/secrets.json` (mode 600, gitignored). The UI shows the last 4 characters only. Pool: least-recently-used, 429 puts a key on cooldown (60s, doubling to 15 min, Retry-After honored, daily quota 1h), an auth error marks the key invalid. 503/network errors are retried on the same key at most twice with a pause (`AI_SERVER_RETRY_MS`, default `3000,8000`), then the task fails clearly. Max 3 parallel calls, max 2 running tasks per user.

## Task kinds
`review` (one batched call for 3 agents), `tests`, `fix`, `full`, `build`.

## Thinking
`thinking`: `minimal|low|medium|high` (Gemini 3 maximum is high), as a string or `{plan,build,fix}`. Defaults: plan/build/fix = high, review/tests = low. High burns more of the free quota; thought tokens are counted in `ai_usage`.

## Build (the Team Leader loop)
1. Team Leader plans up to 12 phases (JSON, one retry if invalid).
2. Per phase, up to 3 attempts: Code Engineer writes files, then a real verification runs. On failure the real failure text goes back to the fixer.
3. Earlier phases' checks are re-run each time (regression). A failed phase stops the build; later phases are marked skipped. Phases: at most 4/8/12 by request size (last = integration). Call cap = 3 + 3 x phases (max 70).
4. Progress per phase is stored in `build_phases` and shown on the teams screen.

## Real verification (runner)
The project is copied to a temp dir and run with `node --permission` limited to that dir, stripped env (no secrets), no child processes. Checks: JS syntax, local links in HTML, `run`, `tests` (node:test), `http` (start entry, GET a path).
Not verifiable: npm install, bundlers, other languages, browser behavior. Node's permission model does NOT block network access.

## Context for large projects
Local scoring picks relevant files within a 24000-char budget plus the path list. Model-based file selection and chunked review are not implemented yet.
