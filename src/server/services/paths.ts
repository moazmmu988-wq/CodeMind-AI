import { HttpError } from "../errors.ts";

const MB = 1024 * 1024;
/** Sized for real projects (a mid-size app repo without node_modules). Plain object so tests can lower them. */
export const LIMITS = {
  maxFileBytes: 512 * 1024,
  maxProjectBytes: 100 * MB,
  maxFiles: 5000,
  maxZipBytes: 30 * MB,
  maxZipEntries: 20000,
  maxPathLength: 200,
  maxDepth: 12,
};
export const mbText = (b: number) => (b >= MB ? Math.round(b / MB) + "MB" : Math.round(b / 1024) + "KB");

export const TEXT_EXT = new Set([
  "html", "htm", "css", "js", "mjs", "json", "txt", "md", "svg", "xml", "ts", "tsx", "jsx", "csv", "webmanifest",
]);
export const BINARY_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "ico", "woff", "woff2", "ttf", "mp3", "ogg", "wav"]);

export const extOf = (p: string): string => {
  const base = p.split("/").pop() ?? "";
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
};
export const isTextPath = (p: string) => TEXT_EXT.has(extOf(p));

export const LANG: Record<string, string> = {
  html: "html", htm: "html", css: "css", js: "javascript", mjs: "javascript", json: "json", md: "markdown",
  ts: "typescript", tsx: "typescript", jsx: "javascript", svg: "svg", xml: "xml", txt: "text", csv: "csv", webmanifest: "json",
};

const SECRET_NAME = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.netrc|credentials(\..*)?|secrets?(\..*)?)$/i;

/** Returns a reason string if the path must never be stored, else null. */
export function secretReason(path: string): string | null {
  const segs = path.split("/");
  if (segs.some((s) => s === ".git" || s === ".ssh" || s === "node_modules")) return "restricted_directory";
  if (SECRET_NAME.test(segs[segs.length - 1])) return "secret_file";
  return null;
}

export type PathCheck = { ok: true; path: string } | { ok: false; reason: string };

/** Normalizes and validates a project-relative path. Rejects traversal, absolute, backslash, control chars. */
export function checkPath(raw: unknown): PathCheck {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, reason: "invalid_path" };
  if (raw.length > LIMITS.maxPathLength) return { ok: false, reason: "path_too_long" };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return { ok: false, reason: "invalid_path" };
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) return { ok: false, reason: "absolute_path" };
  const segs = raw.split("/");
  if (segs.length > LIMITS.maxDepth) return { ok: false, reason: "too_deep" };
  for (const s of segs) {
    if (s === "" || s === "." || s === "..") return { ok: false, reason: s === ".." ? "path_traversal" : "invalid_path" };
    if (s.length > 100 || s.endsWith(" ") || s.endsWith(".")) return { ok: false, reason: "invalid_path" };
  }
  const secret = secretReason(raw);
  if (secret) return { ok: false, reason: secret };
  const ext = extOf(raw);
  if (!TEXT_EXT.has(ext) && !BINARY_EXT.has(ext)) return { ok: false, reason: "unsupported_type" };
  return { ok: true, path: raw };
}

export function mustPath(raw: unknown): string {
  const r = checkPath(raw);
  if (!r.ok) {
    const msgs: Record<string, string> = {
      path_traversal: "المسار فيه .. وده مش مسموح", absolute_path: "المسار لازم يكون نسبي",
      secret_file: "ملفات الأسرار (زي .env) مش مسموحة", restricted_directory: "الفولدر ده مش مسموح",
      unsupported_type: "نوع الملف مش مدعوم", too_deep: "المسار عميق جداً", path_too_long: "المسار طويل جداً",
    };
    throw new HttpError(400, r.reason, msgs[r.reason] ?? "مسار الملف مش صحيح");
  }
  return r.path;
}
