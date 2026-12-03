import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { HttpError } from "../errors.ts";

export const MAX_KEYS = 4;
export interface StoredKey { id: string; key: string; addedAt: string }
export interface KeyStore {
  list(): StoredKey[];
  add(rawKey: unknown, now: Date): StoredKey;
  remove(id: string): boolean;
}

const KEY_RE = /^[A-Za-z0-9._-]{20,200}$/;
export const last4 = (k: string) => k.slice(-4);

/** Keys live in one JSON file, mode 600, outside git. They are only ever returned to callers inside the process. */
export function fileKeyStore(path: string): KeyStore {
  let keys: StoredKey[] = [];
  if (existsSync(path)) {
    try {
      const j = JSON.parse(readFileSync(path, "utf8"));
      if (Array.isArray(j?.gemini)) keys = j.gemini.filter((k: any) => k && typeof k.id === "string" && typeof k.key === "string");
      chmodSync(path, 0o600);
    } catch { throw new Error("secrets file is unreadable: " + path); }
  }
  const save = () => {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = path + "." + randomBytes(4).toString("hex") + ".tmp";
    writeFileSync(tmp, JSON.stringify({ gemini: keys }, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  };
  return {
    list: () => keys.map((k) => ({ ...k })),
    add(raw, now) {
      const key = typeof raw === "string" ? raw.trim() : "";
      if (!KEY_RE.test(key)) throw new HttpError(400, "invalid_key", "شكل المفتاح غلط (حروف وأرقام ونقطة و - و _ بس، من غير مسافات)");
      if (keys.some((k) => k.key === key)) throw new HttpError(409, "duplicate_key", "المفتاح ده متسجل قبل كده");
      if (keys.length >= MAX_KEYS) throw new HttpError(409, "too_many_keys", "الحد الأقصى 4 مفاتيح");
      const k = { id: "k" + randomBytes(3).toString("hex"), key, addedAt: now.toISOString() };
      keys.push(k); save();
      return { ...k };
    },
    remove(id) {
      const n = keys.length;
      keys = keys.filter((k) => k.id !== id);
      if (keys.length === n) return false;
      save(); return true;
    },
  };
}

export function memoryKeyStore(initial: string[] = []): KeyStore {
  let keys: StoredKey[] = initial.map((key, i) => ({ id: "m" + i, key, addedAt: "2026-01-01T00:00:00.000Z" }));
  return {
    list: () => keys.map((k) => ({ ...k })),
    add(raw, now) { const k = { id: "m" + Math.random().toString(16).slice(2, 8), key: String(raw), addedAt: now.toISOString() }; keys.push(k); return { ...k }; },
    remove(id) { const n = keys.length; keys = keys.filter((k) => k.id !== id); return keys.length !== n; },
  };
}
