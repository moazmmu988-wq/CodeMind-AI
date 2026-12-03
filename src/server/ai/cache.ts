import { createHash } from "node:crypto";
import type { Db } from "../adapters/db.ts";

export const CACHE_TTL_MS = 24 * 3600 * 1000;
const MAX_PER_USER = 300;
export const cacheKey = (userId: string, model: string, system: string, prompt: string) =>
  createHash("sha256").update([userId, model, system, prompt].join("\u0000")).digest("hex");

export async function cacheGet(db: Db, key: string, now: Date) {
  const r = await db.get<{ response: string; input_tokens: number; output_tokens: number; created_at: string }>(
    "SELECT response, input_tokens, output_tokens, created_at FROM ai_cache WHERE key_hash = ?", [key]);
  if (!r || now.getTime() - Date.parse(r.created_at) > CACHE_TTL_MS) return null;
  await db.run("UPDATE ai_cache SET hits = hits + 1 WHERE key_hash = ?", [key]);
  return r;
}
export async function cachePut(db: Db, key: string, userId: string, model: string, response: string, inTok: number, outTok: number, now: Date) {
  await db.run(
    "INSERT OR REPLACE INTO ai_cache (key_hash, user_id, model, response, input_tokens, output_tokens, created_at, hits) VALUES (?,?,?,?,?,?,?,0)",
    [key, userId, model, response, inTok, outTok, now.toISOString()]);
  await db.run(
    "DELETE FROM ai_cache WHERE user_id = ? AND key_hash NOT IN (SELECT key_hash FROM ai_cache WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)",
    [userId, userId, MAX_PER_USER]);
}
