-- Phase 3b: autonomous phased build. agent_runs.label is what an agent is doing right now (shown on the teams screen).
ALTER TABLE agent_runs ADD COLUMN label TEXT;
CREATE TABLE build_phases (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  verify TEXT NOT NULL,            -- JSON array of whitelisted check specs
  status TEXT NOT NULL,            -- pending | building | verifying | done | unchecked | failed | skipped
  attempts INTEGER NOT NULL DEFAULT 0,
  history TEXT NOT NULL DEFAULT '[]', -- JSON: per attempt, files written and each real check result
  started_at TEXT,
  completed_at TEXT,
  UNIQUE (task_id, idx)
);
ALTER TABLE ai_tasks ADD COLUMN request_text TEXT;
