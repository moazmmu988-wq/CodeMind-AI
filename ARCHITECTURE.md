# Architecture (Phase 1, as implemented)

```
public/            static SPA (vanilla ES modules, RTL Arabic, no build step)
server.js          entry: imports src/server/index.ts
src/server/
  index.ts         wiring: config -> sqlite -> migrate -> http server
  config.ts        env parsing
  http/app.ts      router, cookies, CSRF/origin check, JSON body limit, static files, security headers
  services/        auth.ts, quota.ts (projects + daily quota), audit.ts, rateLimit.ts, validation.ts
  adapters/        db.ts (storage port), sqlite.ts (node:sqlite), passwords.ts (scrypt)
  db/              migrate.ts + migrations/*.sql
scripts/set-plan.ts
```

Phase 2 additions: `adapters/files.ts` (FileStore port + fs adapter), `services/{files,paths,zip,teams}.ts`, `http/util.ts`. Project file contents live on disk, the index (path, size, hash, language) in `project_files`. The preview is served from `/p/<token>/` with a sandbox CSP; the token is a hashed, 1-hour capability.

```
```

Dependency rule: `http -> services -> adapters/db.ts (interface)`. Services never import `node:sqlite`.

## Portability to Cloudflare
- Storage: `Db` is async and has `transaction(fn)`. A D1 adapter would implement it with `D1Database.batch` (D1 has no interactive transactions, so the quota transaction would become a single conditional batch; documented in QUOTA_SYSTEM.md). Migrations are plain SQLite SQL and are D1 compatible.
- HTTP: `createApp` uses Node `IncomingMessage/ServerResponse`. Moving to Workers means replacing `http/app.ts` with a `fetch` handler; services are unchanged.
- Passwords: scrypt comes from `node:crypto`; Workers would use PBKDF2 (WebCrypto, <=100k iterations). The hash string is self-describing, so a second scheme can be added.
This is a design intent only. Nothing has been run on Cloudflare.

## Modules from the spec
Implemented now: Authentication, User management (minimal), Project management (create/list/delete), Usage and Quota Manager, Security and Audit (audit log, rate limit). Not implemented: Repository Processing, Code Analysis, AI Provider Manager, Orchestrator, Memory, Subscription Manager, Email Verification, Notification, Admin Dashboard, Analytics.

## AI layer
`src/server/ai/`: provider, gemini, secrets, keypool, engine, tiering, context, cache, tasks, build, runner, blocks. See AI.md.
