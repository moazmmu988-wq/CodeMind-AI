import type { IncomingMessage, ServerResponse } from "node:http";
import { COOKIE, MIME, SECURITY_HEADERS, checkOrigin, parseCookies, readJson, readRaw, send } from "./util.ts";
import type { FileStore } from "../adapters/files.ts";
import { fsFileStore } from "../adapters/files.ts";
import * as files from "../services/files.ts";
import { LIMITS, checkPath, extOf, isTextPath, mustPath } from "../services/paths.ts";
import * as teams from "../services/teams.ts";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { Db } from "../adapters/db.ts";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import * as auth from "../services/auth.ts";
import type { UserRow } from "../services/auth.ts";
import * as quota from "../services/quota.ts";
import { audit } from "../services/audit.ts";
import { createEngine } from "../ai/engine.ts";
import { geminiProvider } from "../ai/gemini.ts";
import type { Provider } from "../ai/provider.ts";
import { fileKeyStore, last4, MAX_KEYS, type KeyStore } from "../ai/secrets.ts";
import { createTasks } from "../ai/tasks.ts";

export interface AppDeps { db: Db; config: Config; clock?: () => Date; files?: FileStore; provider?: Provider; keys?: KeyStore }

export function createApp(deps: AppDeps) {
  const { db, config } = deps;
  const clock = deps.clock ?? (() => new Date());
  const store = deps.files ?? fsFileStore(config.projectsDir);
  const keys = deps.keys ?? fileKeyStore(config.secretsPath);
  const engine = createEngine({ db, provider: deps.provider ?? geminiProvider({ baseUrl: config.geminiBaseUrl }), keys, clock, serverRetryDelaysMs: config.serverRetryDelaysMs });
  const tasks = createTasks({ db, store, engine, models: config.models, clock, allowFallback: config.allowModelFallback });
  /** Key management is for the instance owner (first registered account). Keys are shared by the whole instance. */
  const requireOwner = async (userId: string) => {
    const o = await db.get<{ id: string }>("SELECT id FROM users ORDER BY created_at, rowid LIMIT 1");
    if (o?.id !== userId) throw new HttpError(403, "owner_only", "إعدادات المفاتيح لصاحب الحساب الأول بس");
  };
  const aiSettings = async (userId: string) => {
    const o = await db.get<{ id: string }>("SELECT id FROM users ORDER BY created_at, rowid LIMIT 1");
    const st = engine.pool.status(Object.values(config.models));
    const stored = keys.list();
    return { provider: "gemini", maxKeys: MAX_KEYS, parallelCap: 3, models: config.models, isOwner: o?.id === userId,
      // Only the last 4 characters ever leave the server.
      keys: stored.map((k) => ({ ...(st.find((x) => x.id === k.id) ?? { id: k.id, state: "ok", reason: null, cooling: [] }), last4: last4(k.key), addedAt: k.addedAt })) };
  };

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
        // Starter files make the preview show something real from the first second.
        await files.putFile(db, store, r.project.id, "index.html", Buffer.from(files.starterIndex(r.project.name)), now);
        await files.putFile(db, store, r.project.id, "style.css", Buffer.from(files.STARTER_CSS), now);
        await files.putFile(db, store, r.project.id, "app.js", Buffer.from(files.STARTER_JS), now);
        return send(res, 201, r);
      }
    }
    const m = /^\/api\/projects\/([0-9a-f-]{36})$/.exec(path);
    if (m) {
      if (method === "GET") return send(res, 200, { project: await quota.getProject(db, user.id, m[1]) });
      if (method === "DELETE") {
        await quota.deleteProject(db, user.id, m[1], now);
        await store.removeProject(m[1]);
        return send(res, 200, { ok: true, quota: await quota.getQuota(db, user.id, now) });
      }
    }

    const pm = /^\/api\/projects\/([0-9a-f-]{36})\/(files|upload|preview)$/.exec(path);
    if (pm) {
      const project = await quota.getProject(db, user.id, pm[1]); // 404 for other users' projects
      const url = new URL(req.url ?? "/", "http://x");
      const qpath = url.searchParams.get("path");
      if (pm[2] === "files") {
        if (method === "GET" && qpath === null) return send(res, 200, { files: await files.listFiles(db, project.id) });
        if (method === "GET") {
          const { row, data } = await files.readProjectFile(db, store, project.id, qpath);
          if (!isTextPath(row.path)) return send(res, 200, { path: row.path, binary: true, size: row.file_size });
          return send(res, 200, { path: row.path, binary: false, size: row.file_size, content: data.toString("utf8") });
        }
        if (method === "PUT") {
          const body = await readJson(req, LIMITS.maxFileBytes * 2);
          if (typeof body.content !== "string") throw new HttpError(400, "invalid_content", "المحتوى لازم يكون نص");
          const wpath = mustPath(body.path);
          if (!isTextPath(wpath)) throw new HttpError(400, "unsupported_type", "تعديل النصوص بس (الصور بترفع بـ ZIP)");
          return send(res, 200, await files.putFile(db, store, project.id, wpath, Buffer.from(body.content, "utf8"), now));
        }
        if (method === "DELETE") {
          await files.deleteProjectFile(db, store, project.id, qpath, now);
          return send(res, 200, { ok: true });
        }
      }
      if (pm[2] === "upload" && method === "POST") {
        const ct = (req.headers["content-type"] ?? "").toLowerCase();
        if (!ct.startsWith("application/zip") && !ct.startsWith("application/octet-stream"))
          throw new HttpError(415, "unsupported_media_type", "ارفع ملف ZIP");
        const out = await files.importZip(db, store, project.id, await readRaw(req, LIMITS.maxZipBytes), now);
        await audit(db, now, user.id, "project.upload_zip", { type: "project", id: project.id },
          { added: out.added.length, skipped: out.skipped.length });
        return send(res, 200, out);
      }
      if (pm[2] === "preview" && method === "POST") {
        const { token, expiresAt } = await files.createPreviewToken(db, project.id, user.id, now);
        return send(res, 200, { url: `/p/${token}/`, expiresAt: expiresAt.toISOString() });
      }
    }

    if (method === "GET" && path === "/api/settings/ai") return send(res, 200, await aiSettings(user.id));
    if (method === "POST" && path === "/api/settings/ai/keys") {
      await requireOwner(user.id);
      const k = keys.add((await readJson(req)).key, now);
      await audit(db, now, user.id, "ai.key_add", { type: "ai_key", id: k.id }, {});
      return send(res, 201, await aiSettings(user.id));
    }
    const km = /^\/api\/settings\/ai\/keys\/(k[0-9a-f]{6})$/.exec(path);
    if (km && method === "DELETE") {
      await requireOwner(user.id);
      if (!keys.remove(km[1])) throw new HttpError(404, "not_found", "المفتاح مش موجود");
      await audit(db, now, user.id, "ai.key_remove", { type: "ai_key", id: km[1] }, {});
      return send(res, 200, await aiSettings(user.id));
    }
    if (method === "POST" && path === "/api/settings/ai/probe") {
      await requireOwner(user.id);
      const results = await engine.probe(config.models.lite);
      return send(res, 200, { model: config.models.lite, results, settings: await aiSettings(user.id) });
    }
    const am = /^\/api\/projects\/([0-9a-f-]{36})\/ai$/.exec(path);
    if (am) {
      const project = await quota.getProject(db, user.id, am[1]);
      if (method === "GET") return send(res, 200, { tasks: await tasks.list(user.id, project.id) });
      if (method === "POST") return send(res, 202, await tasks.start(user.id, project.id, await readJson(req, 80 * 1024)));
    }
    const tm = /^\/api\/ai\/tasks\/([0-9a-f-]{36})$/.exec(path);
    if (tm && method === "GET") return send(res, 200, await tasks.get(user.id, tm[1]));

    if (path === "/api/teams") {
      if (method === "GET") return send(res, 200, { teams: await teams.listTeams(db, user.id, now) });
      if (method === "POST") {
        await teams.addTeam(db, user.id, (await readJson(req)).name, now);
        return send(res, 201, { teams: await teams.listTeams(db, user.id, now) });
      }
    }
    if (method === "GET" && path === "/api/teams/stream") {
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
      let last = "", closed = false, beats = 0;
      const tick = async () => {
        if (closed) return;
        try {
          // Re-validate the session every tick so logout ends the stream.
          if (!(await auth.authenticate(db, token, clock()))) { res.end(); closed = true; return; }
          const json = JSON.stringify(await teams.listTeams(db, user.id, clock()));
          if (json !== last) { last = json; res.write(`event: teams\ndata: ${json}\n\n`); beats = 0; }
          else if (++beats * config.sseIntervalMs >= 15000) { res.write(": keepalive\n\n"); beats = 0; }
        } catch (e) { console.error("sse error:", e); }
      };
      await tick();
      const iv = setInterval(tick, config.sseIntervalMs);
      req.on("close", () => { closed = true; clearInterval(iv); });
      return;
    }
    throw new HttpError(404, "not_found", "مش موجود");
  }

  async function servePreview(req: IncomingMessage, res: ServerResponse, path: string, now: Date) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "غير مسموح");
    const m = /^\/p\/([A-Za-z0-9_-]{20,64})(\/.*)?$/.exec(path);
    if (!m) throw new HttpError(404, "not_found", "مش موجود");
    const projectId = await files.resolvePreviewToken(db, m[1], now);
    if (!projectId) throw new HttpError(404, "not_found", "المعاينة انتهت، افتحها تاني");
    let rel: string;
    try { rel = decodeURIComponent((m[2] ?? "/").slice(1)); } catch { throw new HttpError(400, "bad_path", "مسار غلط"); }
    if (rel === "" || rel.endsWith("/")) rel += "index.html";
    const ck = checkPath(rel);
    if (!ck.ok) throw new HttpError(404, "not_found", "مش موجود");
    const row = await db.get<{ path: string }>("SELECT path FROM project_files WHERE project_id = ? AND path = ?", [projectId, ck.path]);
    const data = row ? await store.read(projectId, ck.path) : null;
    if (!data) throw new HttpError(404, "not_found", "الملف مش موجود");
    const ext = extOf(ck.path);
    const types: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
      js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
      svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav",
      txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8", csv: "text/plain; charset=utf-8",
      webmanifest: "application/manifest+json" };
    res.writeHead(200, {
      // Opaque origin (no allow-same-origin): the previewed code cannot touch the app's cookies, storage or API.
      "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; form-action 'none'; base-uri 'self'; frame-ancestors 'self'",
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
      "Content-Type": types[ext] ?? "application/octet-stream",
    });
    res.end(req.method === "HEAD" ? undefined : data);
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

  const handler = async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (path.startsWith("/api/")) await api(req, res, path, clock());
      else if (path.startsWith("/p/")) await servePreview(req, res, path, clock());
      else await serveStatic(req, res, path);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: { code: e.code, message: e.message } });
      console.error("unhandled error:", e);
      send(res, 500, { error: { code: "internal", message: "حصل خطأ في السيرفر" } });
    }
  };
  return Object.assign(handler, { ai: { engine, tasks, keys } });
}
