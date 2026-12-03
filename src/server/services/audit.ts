import type { Db } from "../adapters/db.ts";

export async function audit(
  db: Db, now: Date, actorId: string | null, action: string,
  target?: { type: string; id: string }, metadata?: Record<string, unknown>,
): Promise<void> {
  await db.run(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata, created_at) VALUES (?,?,?,?,?,?,?)",
    [crypto.randomUUID(), actorId, action, target?.type ?? null, target?.id ?? null,
      metadata ? JSON.stringify(metadata) : null, now.toISOString()],
  );
}
