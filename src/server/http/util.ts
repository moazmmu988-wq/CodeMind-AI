import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../errors.ts";

export const COOKIE = "cm_session";
export const MAX_BODY = 16 * 1024;
export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon",
};
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

export function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra });
  res.end(data);
}

export function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export async function readJson(req: IncomingMessage, maxBytes = MAX_BODY): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, "too_large", "الطلب كبير جداً");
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


export async function readRaw(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, "too_large", "الملف كبير جداً");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** CSRF / origin validation for state-changing requests. */
export function checkOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (origin) {
    let host: string;
    try { host = new URL(origin).host; } catch { throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح"); }
    if (host !== req.headers.host) throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح");
  } else if (req.headers["x-requested-with"] !== "codemind") {
    throw new HttpError(403, "bad_origin", "مصدر الطلب مش مسموح");
  }
}
