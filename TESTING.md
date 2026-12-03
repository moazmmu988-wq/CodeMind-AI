# Testing

`npm test` runs `node --test` over `test/*.test.ts` with an in-memory SQLite DB, a real HTTP server on a random port and an injectable clock.

Phase 2 covered: starter files and HTML escaping, file write/read/overwrite/delete (disk + index), path validation matrix, size limits, cross-user isolation on every file/preview route, ZIP (valid stored+deflate, top-folder strip, traversal/absolute/secret/symlink/encrypted/type skips, truncated and non-ZIP input, lying sizes, bad CRC, 5MB deflate bomb, too many entries, oversize upload, project cap, whole-import rejection), preview (headers, no cookie needed, types, traversal, expiry, live edits, cleanup on delete), teams (default roster, no duplicates under 8 parallel first loads, states from agent_runs, create/duplicate/limit, isolation, SSE initial + live change).

Phase 1 covered: registration (direct, Free by default, client cannot set plan/role), validation, duplicate email, password hashing, session hash storage, login error uniformity, session rotation, logout, logout-all, session expiry, login and registration rate limits, auth required, CSRF/origin, suspended accounts, audit log, static security headers and path traversal; quota Free 2 / Pro 7 with the exact Arabic message, parallel requests, UTC reset, UTC boundary, delete does not refund, plan expiry, client cannot influence limits, user isolation, input validation, SQL-injection-looking text; migrations idempotent, transaction rollback.

Real Chrome (puppeteer-core), manual script, not part of `npm test`: workspace with tree/editor/preview at 1200px and 360px (tabs), edit+save refreshes the preview, ZIP upload of a site with `.env` and `../` entries (reported as skipped, site renders with its CSS and JS), preview isolation checks, teams page updating live when a fixture row is inserted (no reload). The "working" state was only produced by fixture rows because no agent engine exists yet.

Earlier manual run (phase 1): real Chrome (puppeteer-core, 360px mobile viewport) walked register -> dashboard -> create 2 projects -> limit message -> XSS-looking name rendered as text -> logout -> login, with no horizontal overflow. Expected 401s from the initial session probe appear in the console.

Not covered: OTP (removed), email delivery, billing, AI, ZIP, agents (not built), Termux itself, long-running load, a real security audit. The UI has no automated tests.

## Phase 3
Covers key pool/storage, Gemini adapter against a local server, engine with a fake provider, runner sandbox, phased builds with scripted fixes, 503 retry. Live Gemini was exercised manually only (small and 3-phase todo builds passed).
