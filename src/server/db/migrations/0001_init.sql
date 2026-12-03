-- CodeMind AI schema (spec section 23). Timestamps are ISO-8601 UTC strings.
-- Tables marked DORMANT exist for later phases and are not used by any Phase 1 code path.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,                      -- stored lowercase
  password_hash TEXT NOT NULL,
  display_name TEXT,
  email_verified_at TEXT,                          -- NULL: email verification is not part of Phase 1
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','suspended')),
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro')),  -- changed manually (scripts/set-plan.ts)
  plan_expires_at TEXT,                            -- NULL = no expiry; once past, user is treated as free
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL UNIQUE,               -- sha256 of the cookie token; the token itself is never stored
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,                   -- epoch ms
  count INTEGER NOT NULL
);

-- DORMANT (email verification is disabled by product decision; kept for a later phase)
CREATE TABLE email_verifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  resend_available_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_email_verifications_user ON email_verifications(user_id);

-- DORMANT (billing is deferred; plan lives on users.plan for now)
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('free','pro')),
  status TEXT NOT NULL,
  provider TEXT,
  external_subscription_id TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  UNIQUE (provider, external_subscription_id)
);
CREATE INDEX idx_subscriptions_user ON subscriptions(user_id);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_projects_user_created ON projects(user_id, created_at DESC);

-- Counts projects CREATED per user per UTC day. Never decremented: deleting a project does not refund quota.
CREATE TABLE daily_project_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quota_date TEXT NOT NULL,                        -- YYYY-MM-DD in UTC
  projects_created INTEGER NOT NULL DEFAULT 0 CHECK (projects_created >= 0),
  UNIQUE (user_id, quota_date)
);

-- DORMANT (Phase 2+)
CREATE TABLE project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  language TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, path)
);

CREATE TABLE project_memories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_project_memories_project ON project_memories(project_id, category);

CREATE TABLE ai_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  task_type TEXT NOT NULL,
  input_summary TEXT,
  result_summary TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX idx_ai_tasks_user ON ai_tasks(user_id, created_at DESC);

CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL,
  usage_metadata TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX idx_agent_runs_task ON agent_runs(task_id);

CREATE TABLE ai_provider_health (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  health_status TEXT NOT NULL,
  cooldown_until TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, model)
);

CREATE TABLE ai_usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  estimated_cost REAL,
  request_status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ai_usage_user ON ai_usage(user_id, created_at DESC);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,                                   -- no FK: audit rows must outlive deleted users
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  metadata TEXT,                                   -- JSON; never contains passwords or tokens
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(action, created_at DESC);
