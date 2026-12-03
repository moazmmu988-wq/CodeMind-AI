import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../adapters/db.ts";
import type { FileStore } from "../adapters/files.ts";
import { HttpError } from "../errors.ts";
import { LANG, LIMITS, extOf, isTextPath, mbText, mustPath } from "./paths.ts";
import { readZip, ZipError, type ZipSkip } from "./zip.ts";

export interface FileRow {
  id: string; project_id: string; path: string; file_size: number; content_hash: string;
  storage_key: string; language: string | null; created_at: string;
}
export const publicFile = (f: FileRow) => ({ path: f.path, size: f.file_size, language: f.language });

export async function listFiles(db: Db, projectId: string) {
  const rows = await db.all<FileRow>("SELECT * FROM project_files WHERE project_id = ? ORDER BY path", [projectId]);
  return rows.map(publicFile);
}

async function usage(db: Db, projectId: string, path: string) {
  const t = await db.get<{ bytes: number; n: number }>(
    "SELECT COALESCE(SUM(file_size),0) AS bytes, COUNT(*) AS n FROM project_files WHERE project_id = ?", [projectId]);
  const ex = await db.get<{ file_size: number }>(
    "SELECT file_size FROM project_files WHERE project_id = ? AND path = ?", [projectId, path]);
  return { bytes: t!.bytes, n: t!.n, existing: ex?.file_size ?? null };
}

export async function putFile(db: Db, store: FileStore, projectId: string, rawPath: unknown, data: Buffer, now: Date) {
  const path = mustPath(rawPath);
  if (data.length > LIMITS.maxFileBytes) throw new HttpError(413, "file_too_large", `الملف أكبر من ${mbText(LIMITS.maxFileBytes)}`);
  const u = await usage(db, projectId, path);
  if (u.existing === null && u.n >= LIMITS.maxFiles) throw new HttpError(413, "too_many_files", `وصلت الحد الأقصى لعدد الملفات (${LIMITS.maxFiles})`);
  if (u.bytes - (u.existing ?? 0) + data.length > LIMITS.maxProjectBytes)
    throw new HttpError(413, "project_too_large", `حجم المشروع تعدى ${mbText(LIMITS.maxProjectBytes)}`);
  await store.write(projectId, path, data);
  const hash = createHash("sha256").update(data).digest("hex");
  const ts = now.toISOString();
  await db.run(
    `INSERT INTO project_files (id, project_id, path, file_size, content_hash, storage_key, language, created_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(project_id, path) DO UPDATE SET file_size = excluded.file_size, content_hash = excluded.content_hash, language = excluded.language`,
    [crypto.randomUUID(), projectId, path, data.length, hash, `${projectId}/${path}`, LANG[extOf(path)] ?? null, ts]);
  await db.run("UPDATE projects SET updated_at = ? WHERE id = ?", [ts, projectId]);
  return { path, size: data.length };
}

export async function readProjectFile(db: Db, store: FileStore, projectId: string, rawPath: unknown) {
  const path = mustPath(rawPath);
  const row = await db.get<FileRow>("SELECT * FROM project_files WHERE project_id = ? AND path = ?", [projectId, path]);
  if (!row) throw new HttpError(404, "not_found", "الملف مش موجود");
  const data = await store.read(projectId, path);
  if (!data) throw new HttpError(404, "not_found", "الملف مش موجود");
  return { row, data };
}

export async function deleteProjectFile(db: Db, store: FileStore, projectId: string, rawPath: unknown, now: Date) {
  const path = mustPath(rawPath);
  const r = await db.run("DELETE FROM project_files WHERE project_id = ? AND path = ?", [projectId, path]);
  if (r.changes === 0) throw new HttpError(404, "not_found", "الملف مش موجود");
  await store.remove(projectId, path);
  await db.run("UPDATE projects SET updated_at = ? WHERE id = ?", [now.toISOString(), projectId]);
}

/** Imports a ZIP into a project. Fails as a whole on archive-level problems; unsafe entries are skipped and reported. */
export async function importZip(db: Db, store: FileStore, projectId: string, zip: Buffer, now: Date) {
  let parsed;
  try { parsed = readZip(zip); } catch (e) {
    if (e instanceof ZipError) {
      const msgs: Record<string, string> = {
        zip_too_large: `ملف الـ ZIP أكبر من ${mbText(LIMITS.maxZipBytes)}`, invalid_zip: "ملف ZIP مش صالح", zip64_unsupported: "ZIP64 مش مدعوم",
        too_many_entries: "ZIP فيه ملفات كتير جداً", zip_content_too_large: `محتوى الـ ZIP أكبر من ${mbText(LIMITS.maxProjectBytes)} بعد الفك`,
      };
      throw new HttpError(400, e.message, msgs[e.message] ?? "ملف ZIP مش صالح");
    }
    throw e;
  }
  const skipped: ZipSkip[] = [...parsed.skipped];
  // Pre-check totals so a rejected import leaves the project untouched.
  const t = await db.get<{ bytes: number }>("SELECT COALESCE(SUM(file_size),0) AS bytes FROM project_files WHERE project_id = ?", [projectId]);
  const existing = new Map((await db.all<{ path: string; file_size: number }>(
    "SELECT path, file_size FROM project_files WHERE project_id = ?", [projectId])).map((r) => [r.path, r.file_size]));
  let bytes = t!.bytes, count = existing.size;
  for (const f of parsed.files) {
    if (!existing.has(f.path)) count++;
    bytes += f.data.length - (existing.get(f.path) ?? 0);
  }
  if (count > LIMITS.maxFiles) throw new HttpError(413, "too_many_files", `عدد الملفات هيعدي الحد (${LIMITS.maxFiles})`);
  if (bytes > LIMITS.maxProjectBytes) throw new HttpError(413, "project_too_large", `حجم المشروع هيعدي ${mbText(LIMITS.maxProjectBytes)}`);
  const added: string[] = [];
  for (const f of parsed.files) { await putFile(db, store, projectId, f.path, f.data, now); added.push(f.path); }
  return { added, skipped };
}

export function starterIndex(name: string): string {
  const esc = name.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
<h1>${esc}</h1>
<p>ده مشروعك. عدّل الملفات من الشجرة وشوف النتيجة هنا.</p>
<button id="btn">اضغط</button>
<p id="out"></p>
</main>
<script src="app.js"></script>
</body>
</html>
`;
}
export const STARTER_CSS = `body{font-family:system-ui,sans-serif;background:#0b1020;color:#e8ecfb;display:grid;place-items:center;min-height:100vh;margin:0}
main{text-align:center;padding:1rem}
button{padding:.6rem 1.2rem;border:0;border-radius:10px;background:#4f8cff;color:#fff;font:inherit;cursor:pointer}
`;
export const STARTER_JS = `let n = 0;
document.getElementById("btn").addEventListener("click", () => {
  n++;
  document.getElementById("out").textContent = "ضغطت " + n + " مرة";
});
`;

// ---- preview capability tokens ----
const PREVIEW_TTL_MS = 60 * 60 * 1000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createPreviewToken(db: Db, projectId: string, userId: string, now: Date) {
  const token = randomBytes(24).toString("base64url");
  const expires = new Date(now.getTime() + PREVIEW_TTL_MS);
  await db.run("DELETE FROM preview_tokens WHERE expires_at <= ?", [now.toISOString()]);
  await db.run("INSERT INTO preview_tokens (token_hash, project_id, user_id, expires_at, created_at) VALUES (?,?,?,?,?)",
    [sha(token), projectId, userId, expires.toISOString(), now.toISOString()]);
  return { token, expiresAt: expires };
}

export async function resolvePreviewToken(db: Db, token: string, now: Date): Promise<string | null> {
  const r = await db.get<{ project_id: string; expires_at: string }>(
    "SELECT project_id, expires_at FROM preview_tokens WHERE token_hash = ?", [sha(token)]);
  if (!r || new Date(r.expires_at).getTime() <= now.getTime()) return null;
  return r.project_id;
}
export { isTextPath };
