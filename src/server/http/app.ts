import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { Db } from "../adapters/db.ts";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import * as auth from "../services/auth.ts";
import type { UserRow } from "../services/auth.ts";
import * as quota from "../services/quota.ts";

export interface AppDeps { db: Db; config: Config; clock?: () => Date }

const COOKIE = "cm_session";
const MAX_BODY = 16 * 1024;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon",
};
const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra });
  res.end(data);
}

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "too_large", "الطلب كبير جداً");
    chunks.push(c as Buffer);
  }
  if (size === 0) return {};
  const ct = req.headers["content-type"] ?? "";
  if (!ct.toLowerCase().startsWith("application/json"))
    throw new HttpError(415, "unsupported_media_type", "لازم JSON");
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("not object");
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "invalid_json", "الطلب مش JSON صحيح");
  }
}

/** CSRF / origin validation for state-changing requests. */
function checkOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (origin) {
    let host: string;
    try { host = new URL(origin).host; } catch { throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح"); }
    if (host !== req.headers.host) throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح");
  } else if (req.headers["x-requested-with"] !== "codemind") {
    throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح");
  }
}

export function createApp(deps: AppDeps) {
  const { db, config } = deps;
  const clock = deps.clock ?? (() => new Date());

  const cookieHeader = (token: string, expires: Date | null) =>
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${config.cookieSecure ? "; Secure" : ""}` +
    (expires ? `; Expires=${expires.toUTCString()}` : "; Max-Age=0");

  async function api(req: IncomingMessage, res: ServerResponse, path: string, now: Date) {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") checkOrigin(req);
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const ip = req.socket.remoteAddress ?? "unknown";
    const actx: auth.AuthCtx = { db, now, ip, sessionTtlSeconds: config.sessionTtlSeconds, registerLimitPerHour: config.registerLimitPerHour };

    if (method === "POST" && path === "/api/auth/register") {
      const { user, session } = await auth.register(actx, await readJson(req), token);
      return send(res, 201, { user }, { "Set-Cookie": cookieHeader(session.token, session.expiresAt) });
    }
    if (method === "POST" && path === "/api/auth/login") {
      const { user, session } = await auth.login(actx, await readJson(req), token);
      return send(res, 200, { user }, { "Set-Cookie": cookieHeader(session.token, session.expiresAt) });
    }

    const user: UserRow | null = await auth.authenticate(db, token, now);
    if (!user) throw new HttpError(401, "unauthenticated", "لازم تسجل دخول");

    if (method === "POST" && path === "/api/auth/logout") {
      await auth.logout(db, token, user, now);
      return send(res, 200, { ok: true }, { "Set-Cookie": cookieHeader("", null) });
    }
    if (method === "POST" && path === "/api/auth/logout-all") {
      await auth.logoutAll(db, user, now);
      return send(res, 200, { ok: true }, { "Set-Cookie": cookieHeader("", null) });
    }
    if (method === "GET" && path === "/api/me") {
      return send(res, 200, { user: auth.toPublicUser(user), quota: await quota.getQuota(db, user.id, now) });
    }
    if (method === "GET" && path === "/api/quota") {
      return send(res, 200, { quota: await quota.getQuota(db, user.id, now) });
    }
    if (path === "/api/projects") {
      if (method === "GET") {
        const url = new URL(req.url ?? "/", "http://x");
        const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
        const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
        return send(res, 200, await quota.listProjects(db, user.id, limit, offset));
      }
      if (method === "POST") {
        const r = await quota.createProject(db, user.id, await readJson(req), now);
        return send(res, 201, r);
      }
    }
    const m = /^\/api\/projects\/([0-9a-f-]{36})$/.exec(path);
    if (m) {
      if (method === "GET") return send(res, 200, { project: await quota.getProject(db, user.id, m[1]) });
      if (method === "DELETE") {
        await quota.deleteProject(db, user.id, m[1], now);
        return send(res, 200, { ok: true, quota: await quota.getQuota(db, user.id, now) });
      }
    }
    throw new HttpError(404, "not_found", "مش موجود");
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "غير مسموح");
    let rel: string;
    try { rel = normalize(decodeURIComponent(path)); } catch { throw new HttpError(400, "bad_path", "مسار غلط"); }
    let file = join(config.publicDir, rel);
    if (!(file + sep).startsWith(config.publicDir + sep) && file !== config.publicDir)
      throw new HttpError(403, "forbidden", "مش مسموح");
    if (!existsSync(file) || statSync(file).isDirectory()) {
      // SPA fallback only for extension-less routes; missing assets are real 404s.
      if (extname(rel)) throw new HttpError(404, "not_found", "مش موجود");
      file = join(config.publicDir, "index.html");
    }
    const body = await readFile(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS, "Cache-Control": "no-cache",
      "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  return async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (path.startsWith("/api/")) await api(req, res, path, clock());
      else await serveStatic(req, res, path);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: { code: e.code, message: e.message } });
      console.error("unhandled error:", e);
      send(res, 500, { error: { code: "internal", message: "حصل خطأ في السيرفر" } });
    }
  };
}
