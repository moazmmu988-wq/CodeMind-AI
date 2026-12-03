import type { Db } from "../adapters/db.ts";

/** Fixed-window counter stored in the DB (survives restarts). Returns true if the call is allowed. */
export async function hit(db: Db, key: string, limit: number, windowMs: number, now: Date): Promise<boolean> {
  const t = now.getTime();
  return db.transaction(async (tx) => {
    const row = await tx.get<{ window_start: number; count: number }>(
      "SELECT window_start, count FROM rate_limits WHERE key = ?", [key]);
    if (!row || t - row.window_start >= windowMs) {
      await tx.run(
        "INSERT INTO rate_limits (key, window_start, count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
        [key, t]);
      return true;
    }
    if (row.count >= limit) return false;
    await tx.run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", [key]);
    return true;
  });
}
