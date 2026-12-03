# Database schema

Source of truth: `src/server/db/migrations/0001_init.sql`. Applied automatically on start; tracked in `schema_migrations`.
All tables from spec section 23 exist. Foreign keys are enforced (`PRAGMA foreign_keys=ON`).

Used in Phase 1: `users`, `sessions`, `projects`, `daily_project_usage`, `audit_logs`, `rate_limits` (not in spec; added for rate limiting).
Dormant (created, no code uses them): `email_verifications` (verification removed by product decision), `subscriptions` (billing deferred), `project_files`, `project_memories`, `ai_tasks`, `agent_runs`, `ai_provider_health`, `ai_usage`.

Additions to the spec's `users`: `role` (user|admin), `plan` (free|pro), `plan_expires_at`.
`sessions.session_hash` is the SHA-256 of the cookie token. `audit_logs.actor_id` has no FK so audit rows outlive users.

## Migration 0002 (Phase 2)
`teams`, `team_agents` (stable agent `name` matches `agent_runs.agent_name`), `preview_tokens` (SHA-256 of token, expiry), and `ai_tasks.team_id`. Now used: `project_files`, `teams`, `team_agents`, `preview_tokens`, and (read only, by the teams screen) `ai_tasks`, `agent_runs`.

## Phase 3
0003 `ai_cache`. 0004: `agent_runs.label`, `build_phases` (per-phase status, attempts, check results), `ai_tasks.request_text`.
