import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
  };
}
