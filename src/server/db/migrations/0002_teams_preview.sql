-- Phase 2: agent teams (shown on the Teams screen) and short-lived preview tokens.
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);
CREATE INDEX idx_teams_user ON teams(user_id);

CREATE TABLE team_agents (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                              -- stable key, matches agent_runs.agent_name
  role TEXT NOT NULL,                              -- Arabic role label shown in the UI
  position INTEGER NOT NULL,
  UNIQUE (team_id, name)
);

-- Which team a task ran on (nullable: tasks may exist without a team).
ALTER TABLE ai_tasks ADD COLUMN team_id TEXT REFERENCES teams(id) ON DELETE SET NULL;
CREATE INDEX idx_ai_tasks_team ON ai_tasks(team_id, created_at DESC);
CREATE INDEX idx_agent_runs_agent ON agent_runs(agent_name, created_at DESC);

-- Capability URLs for the sandboxed preview iframe. Only the SHA-256 of the token is stored.
CREATE TABLE preview_tokens (
  token_hash TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_preview_tokens_project ON preview_tokens(project_id);
