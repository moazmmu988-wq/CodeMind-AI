# Environment variables (all optional; no secrets are needed in Phase 1)

| Name | Default | Meaning |
|---|---|---|
| PORT | 8788 | listen port |
| HOST | 127.0.0.1 | listen address. Use 0.0.0.0 only if you want LAN access |
| DB_PATH | data/codemind.db | SQLite file (`:memory:` for throwaway) |
| COOKIE_SECURE | false | set `true` when served over HTTPS |
| SESSION_TTL_SECONDS | 604800 | session lifetime |
| REGISTER_LIMIT_PER_HOUR | 10 | registrations per IP per hour |
| PUBLIC_DIR | ./public | static files |
| PROJECTS_DIR | next to DB_PATH, `projects/` | where project files are stored |
| SSE_INTERVAL_MS | 2000 | how often the teams stream checks for changes |

## Phase 3 and others
PROJECTS_DIR, SSE_INTERVAL_MS, SECRETS_PATH, GEMINI_MODEL_LITE/STANDARD/PRO, GEMINI_ALLOW_FALLBACK (default false), GEMINI_BASE_URL, AI_SERVER_RETRY_MS (default 3000,8000).
