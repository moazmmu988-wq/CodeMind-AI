import type { StoredKey } from "./secrets.ts";

export interface PoolOptions { baseCooldownMs?: number; maxCooldownMs?: number; dailyCooldownMs?: number }
interface Cool { until: number; fails: number }

/**
 * Rotation with cooldown. A key that returned 429 for a model is skipped for that model until its cooldown
 * ends (Retry-After when given, else 60s doubling up to 15 min). A key the provider rejected as invalid is
 * disabled until it is replaced. Nothing here retries blindly: callers pick a different key or give up.
 */
export class KeyPool {
  private cool = new Map<string, Cool>();
  private bad = new Map<string, string>();
  private lastUsed = new Map<string, number>();
  private seq = 0;
  private o: Required<PoolOptions>;
  private getKeys: () => StoredKey[];
  private now: () => number;
  constructor(getKeys: () => StoredKey[], now: () => number, o: PoolOptions = {}) {
    this.getKeys = getKeys; this.now = now;
    this.o = { baseCooldownMs: o.baseCooldownMs ?? 60_000, maxCooldownMs: o.maxCooldownMs ?? 15 * 60_000, dailyCooldownMs: o.dailyCooldownMs ?? 60 * 60_000 };
  }
  private ck = (id: string, model: string) => id + "|" + model;

  /** Least recently used key that is neither invalid nor cooling for this model, excluding `exclude`. */
  pick(model: string, exclude: Set<string> = new Set()): StoredKey | null {
    const t = this.now();
    let best: StoredKey | null = null, bestUse = Infinity;
    for (const k of this.getKeys()) {
      if (exclude.has(k.id) || this.bad.has(k.id)) continue;
      const c = this.cool.get(this.ck(k.id, model));
      if (c && c.until > t) continue;
      const u = this.lastUsed.get(k.id) ?? -1;
      if (u < bestUse) { best = k; bestUse = u; }
    }
    if (best) this.lastUsed.set(best.id, ++this.seq);
    return best;
  }
  success(id: string, model: string) { this.cool.delete(this.ck(id, model)); }
  rateLimited(id: string, model: string, retryAfterMs?: number, daily = false) {
    const prev = this.cool.get(this.ck(id, model));
    const fails = (prev?.fails ?? 0) + 1;
    let ms = retryAfterMs ?? Math.min(this.o.baseCooldownMs * 2 ** (fails - 1), this.o.maxCooldownMs);
    if (daily) ms = Math.max(ms, this.o.dailyCooldownMs);
    this.cool.set(this.ck(id, model), { until: this.now() + Math.max(1000, ms), fails });
  }
  invalid(id: string, reason: string) { this.bad.set(id, reason); }
  clearInvalid(id: string) { this.bad.delete(id); }
  /** Seconds until some usable key exists for this model, or null when there is no key that could ever work. */
  retryAfterSec(model: string): number | null {
    const t = this.now();
    let min = Infinity;
    for (const k of this.getKeys()) {
      if (this.bad.has(k.id)) continue;
      const c = this.cool.get(this.ck(k.id, model));
      min = Math.min(min, c && c.until > t ? c.until - t : 0);
    }
    return min === Infinity ? null : Math.ceil(min / 1000);
  }
  status(models: string[]) {
    const t = this.now();
    return this.getKeys().map((k) => {
      const reason = this.bad.get(k.id);
      const cooling = models.map((m) => ({ m, c: this.cool.get(this.ck(k.id, m)) }))
        .filter((x) => x.c && x.c.until > t).map((x) => ({ model: x.m, seconds: Math.ceil((x.c!.until - t) / 1000) }));
      return { id: k.id, state: reason ? "invalid" : cooling.length ? "cooldown" : "ok", reason: reason ?? null, cooling };
    });
  }
}
