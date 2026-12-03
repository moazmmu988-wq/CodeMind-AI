import { test } from "node:test";
import assert from "node:assert/strict";
import { openSqlite } from "../src/server/adapters/sqlite.ts";
import { migrate } from "../src/server/db/migrate.ts";

test("migrations apply once, are idempotent, and create all section-23 tables", async () => {
  const db = openSqlite(":memory:");
  assert.deepEqual(await migrate(db), ["0001_init.sql", "0002_teams_preview.sql", "0003_ai_cache.sql", "0004_build_phases.sql"]);
  assert.deepEqual(await migrate(db), []);
  const names = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
  for (const t of ["users","email_verifications","sessions","subscriptions","projects","daily_project_usage","project_files",
    "project_memories","teams","team_agents","preview_tokens","ai_tasks","agent_runs","ai_provider_health","ai_usage","audit_logs"]) assert.ok(names.includes(t), t);
  assert.equal((await db.get<{ foreign_keys: number }>("PRAGMA foreign_keys"))!.foreign_keys, 1);
  db.close();
});

test("a failed transaction rolls back completely", async () => {
  const db = openSqlite(":memory:");
  await migrate(db);
  await assert.rejects(db.transaction(async (tx) => {
    await tx.run("INSERT INTO rate_limits (key, window_start, count) VALUES ('k',1,1)");
    throw new Error("boom");
  }));
  assert.equal((await db.get<{ n: number }>("SELECT count(*) n FROM rate_limits"))!.n, 0);
  db.close();
});
