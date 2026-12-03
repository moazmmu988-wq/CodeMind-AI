-- Phase 3: response cache. Keyed by a hash of user + model + system + prompt, so users never share entries.
CREATE TABLE ai_cache (
  key_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  response TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ai_cache_user ON ai_cache(user_id, created_at DESC);
