# AI (Phase 3)

Gemini only. One pinned model for every tier: `gemini-3.5-flash-lite` (Google lists it as Stable; no shutdown date on the deprecations page when checked, Dec 2026). No `-latest` alias, no preview build, no silent fallback. Fallback to another model happens only if `GEMINI_ALLOW_FALLBACK=true` and the pro model differs. If Google retires the model, the task fails with a message naming it.

## Keys
Up to 4 keys in `data/secrets.json` (mode 600, gitignored). Keys belong to the install, not to an account: any signed-in account can add, delete and probe them (there is no invitation flow, so every account is the same operator). The UI shows the last 4 characters only. Pool: least-recently-used, 429 puts a key on cooldown (60s, doubling to 15 min, Retry-After honored, daily quota 1h), an auth error marks the key invalid. 503/network errors are retried on the same key at most twice with a pause (`AI_SERVER_RETRY_MS`, default `3000,8000`), then the task fails clearly. Max 3 parallel calls, max 2 running tasks per user.

## Task kinds
`review` (one batched call for 3 agents), `tests`, `fix`, `full`, `build`.

## Thinking
`thinking`: `minimal|low|medium|high` (Gemini 3 maximum is high), as a string or `{plan,build,fix}`. Defaults for a build: plan = high, build = high, fix = medium; review/tests = low. Measured on `gemini-3.5-flash-lite` (Dec 2026, same prompt per level, wall clock, medians of 1-4 runs): plan 12s at high vs 3.6s at medium; writing code 12s vs 11s; a fix 46s at high vs 37s at medium (23-50s), and a phase can need three fixes, so the repeated calls get the cheaper level. `minimal` and `low` both report zero thought tokens on this model, so they behave the same. High burns more of the free quota; thought tokens are counted in `ai_usage`. A very high thinking level can spend a small `maxOutputTokens` budget entirely on thoughts and return an empty text (the build calls use 40000).

## Build (the Team Leader loop)
1. Team Leader plans up to 12 phases (JSON, one retry if invalid).
2. Per phase, up to 3 attempts: Code Engineer writes files, then a real verification runs. On failure the real failure text goes back to the fixer.
3. Earlier phases' checks are re-run each time (regression). A failed phase stops the build; later phases are marked skipped. Phases: at most 4/8/12 by request size (last = integration). Call cap = 3 + 3 x phases (max 70).
4. Progress per phase is stored in `build_phases` and shown on the teams screen.
5. The builder must write its own tests: every phase that adds logic (JS that is not browser code) must also add a `*.test.js` file with at least 3 `node:test` cases that import the module. If the phase's own test-case count did not grow, a `no-tests` check fails the attempt and the phase is sent back once through the normal attempts. Case counting follows an aliased runner (`const t = require('node:test')`).
6. A phase is stored as `done` only when the last attempt ran a `node:test` file that imports project code and it passed. If the only evidence is a printed string or an `http` response, the phase is stored as `unchecked` and the report has a `غير متحقق منه` line naming it. The teams screen shows `unchecked` as its own state.
7. Plan JSON is repaired up to 3 times, each retry gets the parse error.
8. Checks: a separate Test Engineer call writes `checks/NN.check.js` from the user's own request; the builder cannot edit those files (writes to `checks/` are rejected). A check file must `require` project code and may not read the project with `fs` (`readFileSync`/`existsSync`/`cwd` are rejected). The `tests` spec only accepts real test files.

## Real verification (runner)
The project is copied to a temp dir and run with `node --permission` limited to that dir, stripped env (no secrets), no child processes. Checks: JS syntax, local links in HTML, `run`, `tests` (node:test), `http` (start entry, GET a path).
Not verifiable: npm install, bundlers, other languages, browser behavior. Node's permission model does NOT block network access.

## Context for large projects
Local scoring picks relevant files within a 24000-char budget plus the path list. For projects over 40 files the Team Leader also gets a repo map (path, size, top-level names) and picks the files the step needs. Model-based file selection has only been exercised with a scripted provider, not with the real model yet. Chunked review is not implemented.
