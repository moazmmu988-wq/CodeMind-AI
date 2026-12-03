import type { Db } from "../adapters/db.ts";
import { cacheGet, cacheKey, cachePut } from "./cache.ts";
import { KeyPool, type PoolOptions } from "./keypool.ts";
import { ProviderError, type Provider, type ThinkingLevel } from "./provider.ts";
import type { KeyStore } from "./secrets.ts";

export class AiError extends Error {
  code: string; retryAfterSec?: number;
  constructor(code: string, message: string, retryAfterSec?: number) { super(message); this.code = code; this.retryAfterSec = retryAfterSec; }
}

class Semaphore {
  private waiting: (() => void)[] = []; private active = 0; maxSeen = 0;
  private cap: number;
  constructor(cap: number) { this.cap = cap; }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.cap) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    this.maxSeen = Math.max(this.maxSeen, this.active);
    try { return await fn(); }
    finally { const next = this.waiting.shift(); if (next) next(); else this.active--; }
  }
}

export interface GenInput { userId: string; models: string[]; system: string; prompt: string; maxOutputTokens: number; noCache?: boolean; thinking?: ThinkingLevel }
export interface GenOutput { text: string; model: string; cached: boolean; inputTokens: number; outputTokens: number; thinkingTokens: number; keyId: string | null }

export interface EngineDeps { db: Db; provider: Provider; keys: KeyStore; clock: () => Date; parallel?: number; pool?: PoolOptions; serverRetryDelaysMs?: number[] }

export function createEngine(d: EngineDeps) {
  const pool = new KeyPool(() => d.keys.list(), () => d.clock().getTime(), d.pool);
  const sem = new Semaphore(Math.min(3, Math.max(1, d.parallel ?? 3)));
  let calls = 0;

  async function usage(userId: string, model: string, i: number, o: number, status: string) {
    await d.db.run(
      "INSERT INTO ai_usage (id, user_id, provider, model, input_tokens, output_tokens, estimated_cost, request_status, created_at) VALUES (?,?,?,?,?,?,NULL,?,?)",
      [crypto.randomUUID(), userId, d.provider.name, model, i, o, status, d.clock().toISOString()]);
  }

  /** Cache first, then rotate over usable keys. Rate-limited or invalid keys are skipped, other errors stop immediately. */
  async function generate(g: GenInput): Promise<GenOutput> {
    const ck = cacheKey(g.userId, g.models[0], g.system + "|t=" + (g.thinking ?? ""), g.prompt);
    const hit = g.noCache ? null : await cacheGet(d.db, ck, d.clock());
    if (hit) return { text: hit.response, model: g.models[0], cached: true, inputTokens: 0, outputTokens: 0, thinkingTokens: 0, keyId: null };

    let sawKey = false, wait: number | null = null;
    for (const model of g.models) {
      const tried = new Set<string>();
      for (;;) {
        const key = pool.pick(model, tried);
        if (!key) break;
        sawKey = true; tried.add(key.id);
        try {
          let r;
          const delays = d.serverRetryDelaysMs ?? [3000, 8000];
          for (let attempt = 0; ; attempt++) {
            try {
              calls++;
              r = await sem.run(() => d.provider.generate(key.key, { model, system: g.system, prompt: g.prompt, maxOutputTokens: g.maxOutputTokens, thinking: g.thinking }));
              break;
            } catch (err) {
              // 5xx / network: bounded retry with a pause, same key (not key-specific); anything else is handled below
              if (err instanceof ProviderError && (err.kind === "server" || err.kind === "network") && attempt < delays.length) {
                await new Promise((res) => setTimeout(res, delays[attempt]));
                continue;
              }
              throw err;
            }
          }
          pool.success(key.id, model);
          await usage(g.userId, model, r.inputTokens, r.outputTokens + (r.thinkingTokens ?? 0), "ok");
          if (!g.noCache) {
            await cachePut(d.db, cacheKey(g.userId, model, g.system + "|t=" + (g.thinking ?? ""), g.prompt), g.userId, model, r.text, r.inputTokens, r.outputTokens, d.clock());
            if (model !== g.models[0]) await cachePut(d.db, ck, g.userId, model, r.text, r.inputTokens, r.outputTokens, d.clock());
          }
          return { text: r.text, model, cached: false, inputTokens: r.inputTokens, outputTokens: r.outputTokens, thinkingTokens: r.thinkingTokens ?? 0, keyId: key.id };
        } catch (e) {
          if (!(e instanceof ProviderError)) throw e;
          await usage(g.userId, model, 0, 0, e.kind).catch(() => {});
          if (e.kind === "rate_limit") { pool.rateLimited(key.id, model, e.retryAfterMs, e.daily); continue; }
          if (e.kind === "auth") { pool.invalid(key.id, e.message); continue; }
          if (e.kind === "bad_request" && e.status === 404)
            throw new AiError("model_unavailable", `الموديل ${model} مش متاح عند Google (اتسحب أو اسمه غلط). مفيش بديل تلقائي عن قصد. غيّر GEMINI_MODEL_* لموديل مستقر تاني. رد Google: ${e.message}`);
          throw new AiError(e.kind, `${e.message} (الموديل: ${model})`);
        }
      }
      const r = pool.retryAfterSec(model);
      if (r !== null) wait = wait === null ? r : Math.min(wait, r);
    }
    if (!sawKey && wait === null) {
      const any = d.keys.list().length > 0;
      throw new AiError(any ? "all_keys_invalid" : "no_keys",
        any ? "كل المفاتيح المسجلة رفضتها Gemini (مفتاح غلط أو متوقف). غيّرها من الإعدادات" : "مفيش مفتاح Gemini متسجل. ضيف مفتاح من الإعدادات");
    }
    throw new AiError("all_cooling", `كل المفاتيح في فترة انتظار بعد 429. جرب تاني بعد ${wait ?? 60} ثانية`, wait ?? 60);
  }

  /** One cheap real call per key, bypassing cache. Updates pool state so the settings screen reflects what was learned. */
  async function probe(model: string, ids?: string[]) {
    const out: { id: string; ok: boolean; kind: string; message: string }[] = [];
    for (const k of d.keys.list()) {
      if (ids && !ids.includes(k.id)) continue;
      try {
        await sem.run(() => d.provider.generate(k.key, { model, prompt: "Reply with the single word: ok", maxOutputTokens: 8 }));
        pool.success(k.id, model); pool.clearInvalid(k.id);
        out.push({ id: k.id, ok: true, kind: "ok", message: "شغال" });
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        if (e.kind === "rate_limit") pool.rateLimited(k.id, model, e.retryAfterMs, e.daily);
        if (e.kind === "auth") pool.invalid(k.id, e.message);
        out.push({ id: k.id, ok: false, kind: e.kind, message: e.message });
      }
    }
    return out;
  }

  return { generate, probe, pool, stats: () => ({ calls, maxParallel: sem.maxSeen }) };
}
export type Engine = ReturnType<typeof createEngine>;
