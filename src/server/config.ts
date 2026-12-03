import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PINNED_MODEL = "gemini-3.5-flash-lite";

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  publicDir: string;
  cookieSecure: boolean;
  sessionTtlSeconds: number;
  registerLimitPerHour: number;
  projectsDir: string;
  sseIntervalMs: number;
  secretsPath: string;
  geminiBaseUrl?: string;
  allowModelFallback: boolean;
  serverRetryDelaysMs: number[];
  models: { lite: string; standard: string; pro: string };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.PORT ?? 8788);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT is invalid");
  return {
    port,
    // Loopback by default: nothing is exposed to the network unless HOST is set explicitly.
    host: env.HOST ?? "127.0.0.1",
    dbPath: env.DB_PATH ?? "data/codemind.db",
    publicDir: env.PUBLIC_DIR ?? fileURLToPath(new URL("../../public", import.meta.url)),
    cookieSecure: env.COOKIE_SECURE === "true",
    sessionTtlSeconds: Number(env.SESSION_TTL_SECONDS ?? 7 * 24 * 3600),
    registerLimitPerHour: Number(env.REGISTER_LIMIT_PER_HOUR ?? 10),
    projectsDir: env.PROJECTS_DIR ?? (env.DB_PATH === ":memory:" ? join(tmpdir(), "codemind-mem-projects") : join(dirname(env.DB_PATH ?? "data/codemind.db"), "projects")),
    sseIntervalMs: Number(env.SSE_INTERVAL_MS ?? 2000),
    geminiBaseUrl: env.GEMINI_BASE_URL,
    secretsPath: env.SECRETS_PATH ?? (env.DB_PATH === ":memory:" ? join(tmpdir(), "codemind-mem-secrets.json") : join(dirname(env.DB_PATH ?? "data/codemind.db"), "secrets.json")),
    // Model names are configurable because providers rename them; the live probe checks they exist.
    // One pinned model for every tier. Per Google's model page it is the Stable version of Gemini 3.5 Flash-Lite
    // (not a preview, not a -latest alias). Override per tier only deliberately.
    models: {
      lite: env.GEMINI_MODEL_LITE ?? PINNED_MODEL,
      standard: env.GEMINI_MODEL_STANDARD ?? env.GEMINI_MODEL_LITE ?? PINNED_MODEL,
      pro: env.GEMINI_MODEL_PRO ?? env.GEMINI_MODEL_LITE ?? PINNED_MODEL,
    },
    allowModelFallback: env.GEMINI_ALLOW_FALLBACK === "true",
    // Google answers 503 "high demand" now and then. Retry the same key a bounded number of times with a pause (never a tight loop).
    serverRetryDelaysMs: (env.AI_SERVER_RETRY_MS ?? "3000,8000").split(",").map(Number).filter((n) => Number.isFinite(n) && n >= 0).slice(0, 3),
  };
}
