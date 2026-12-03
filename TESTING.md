# Testing

`npm test` runs `node --test` over `test/*.test.ts` with an in-memory SQLite DB, a real HTTP server on a random port and an injectable clock.

Covered: registration (direct, Free by default, client cannot set plan/role), validation, duplicate email, password hashing, session hash storage, login error uniformity, session rotation, logout, logout-all, session expiry, login and registration rate limits, auth required, CSRF/origin, suspended accounts, audit log, static security headers and path traversal; quota Free 2 / Pro 7 with the exact Arabic message, parallel requests, UTC reset, UTC boundary, delete does not refund, plan expiry, client cannot influence limits, user isolation, input validation, SQL-injection-looking text; migrations idempotent, transaction rollback.

Also done manually once (not automated): real Chrome (puppeteer-core, 360px mobile viewport) walked register -> dashboard -> create 2 projects -> limit message -> XSS-looking name rendered as text -> logout -> login, with no horizontal overflow. Expected 401s from the initial session probe appear in the console.

Not covered: OTP (removed), email delivery, billing, AI, ZIP, agents (not built), Termux itself, long-running load, a real security audit. The UI has no automated tests.
