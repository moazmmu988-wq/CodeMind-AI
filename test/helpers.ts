import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { openSqlite } from "../src/server/adapters/sqlite.ts";
import type { Db } from "../src/server/adapters/db.ts";
import { loadConfig } from "../src/server/config.ts";
import { migrate } from "../src/server/db/migrate.ts";
import { createApp } from "../src/server/http/app.ts";

export interface TestApp {
  db: Db; base: string; server: Server; now: Date;
  setNow(iso: string): void; close(): Promise<void>;
  client(): Client;
}
export interface Client {
  cookie: string | null;
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>):
    Promise<{ status: number; json: any; headers: Headers }>;
}

export async function startApp(startIso = "2026-12-03T10:00:00.000Z", env: Record<string, string> = {}): Promise<TestApp> {
  const db = openSqlite(":memory:");
  await migrate(db);
  const state = { now: new Date(startIso) };
  const config = loadConfig({ PORT: "0", DB_PATH: ":memory:", REGISTER_LIMIT_PER_HOUR: "1000", ...env });
  const server = createServer(createApp({ db, config, clock: () => state.now }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app: TestApp = {
    db, base, server,
    get now() { return state.now; },
    setNow(iso) { state.now = new Date(iso); },
    close: () => new Promise((r) => { server.close(() => { db.close(); r(); }); server.closeAllConnections(); }),
    client() {
      const c: Client = {
        cookie: null,
        async call(method, path, body, headers = {}) {
          const res = await fetch(base + path, {
            method,
            headers: {
              "X-Requested-With": "codemind",
              ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
              ...(c.cookie ? { Cookie: c.cookie } : {}),
              ...headers,
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
          });
          const sc = res.headers.get("set-cookie");
          if (sc) {
            const pair = sc.split(";")[0];
            c.cookie = pair.endsWith("=") ? null : pair;
          }
          const text = await res.text();
          let json: any = null;
          try { json = JSON.parse(text); } catch { /* non-JSON */ }
          return { status: res.status, json, headers: res.headers };
        },
      };
      return c;
    },
  };
  return app;
}

export const GOOD = { password: "correct-horse-9", passwordConfirm: "correct-horse-9" };
export async function signup(app: TestApp, email = "a@example.com") {
  const c = app.client();
  const r = await c.call("POST", "/api/auth/register", { email, ...GOOD });
  if (r.status !== 201) throw new Error("signup failed: " + JSON.stringify(r.json));
  return { c, user: r.json.user };
}
