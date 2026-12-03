import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { checkPath } from "../services/paths.ts";

/**
 * Real verification of generated code. Everything runs through `node --permission` confined to a throw-away copy of the
 * project: no reads or writes outside it, no child processes, no workers. Network access is NOT blocked by Node's permission
 * model, so verification only runs code in that copy with a hard timeout and a stripped environment (no secrets).
 * Not supported on purpose: npm install / bundlers / other languages (they need network and child processes).
 */
export type CheckSpec =
  | { type: "syntax" }
  | { type: "static" }
  | { type: "run"; file: string; expect?: string }
  | { type: "tests"; files?: string[] }
  | { type: "http"; entry: string; path?: string; status?: number; contains?: string };
export interface CheckResult { name: string; ok: boolean; detail: string }
export interface RunFile { path: string; data: Buffer }

const TAIL = 1800;
const tail = (s: string) => (s.length > TAIL ? "…" + s.slice(-TAIL) : s).trim();

/** An expected text is kept only if it is language-neutral: it has a digit, or the user's own request contains it. A planner-invented word ("Sum") would make a correct Arabic label fail. */
function keepText(v: unknown, request: string): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const t = v.slice(0, 200);
  return /\d/.test(t) || request.includes(t) ? t : undefined;
}
export function sanitizeSpecs(raw: unknown, request = ""): CheckSpec[] {
  const out: CheckSpec[] = [];
  if (!Array.isArray(raw)) return out;
  const okPath = (p: unknown): p is string => typeof p === "string" && checkPath(p).ok;
  for (const r of raw.slice(0, 6)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (o.type === "run" && okPath(o.file) && /\.(m?js)$/.test(o.file))
      out.push({ type: "run", file: o.file, expect: keepText(o.expect, request) });
    else if (o.type === "tests") out.push({ type: "tests", files: Array.isArray(o.files) ? o.files.filter(okPath).filter((f) => /(\.(test|spec)\.[cm]?js|^checks\/[\w.-]+\.check\.js)$/.test(f)).slice(0, 10) as string[] : undefined }); // only real test files: a planner listing app.js would run browser code as a test
    else if (o.type === "http" && okPath(o.entry) && /\.(m?js)$/.test(o.entry))
      out.push({ type: "http", entry: o.entry, path: typeof o.path === "string" && /^\/[\w./-]*$/.test(o.path) ? o.path : "/",
        status: Number.isInteger(o.status) ? Number(o.status) : 200, contains: keepText(o.contains, request) });
  }
  return out;
}

function exec(dir: string, args: string[], env: Record<string, string>, timeoutMs: number): Promise<{ code: number | null; out: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, ...args],
      { cwd: dir, env: { PATH: process.env.PATH ?? "", HOME: dir, NODE_ENV: "test", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", timedOut = false;
    const add = (b: Buffer) => { if (out.length < 60_000) out += b.toString("utf8"); };
    child.stdout.on("data", add); child.stderr.on("data", add);
    const t = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    child.on("close", (code) => { clearTimeout(t); resolve({ code, out, timedOut }); });
    child.on("error", (e) => { clearTimeout(t); resolve({ code: null, out: String(e.message), timedOut }); });
  });
}
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(p)); }); s.on("error", rej); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function verify(files: RunFile[], specs: CheckSpec[], opts: { timeoutMs?: number } = {}): Promise<CheckResult[]> {
  const T = opts.timeoutMs ?? 20_000;
  const dir = mkdtempSync(join(tmpdir(), "cm-run-"));
  const results: CheckResult[] = [];
  try {
    for (const f of files) { const p = join(dir, f.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f.data); }
    const paths = files.map((f) => f.path);
    // 1) syntax of every JS file (always)
    const js = paths.filter((p) => /\.(m?js)$/.test(p)).slice(0, 300);
    const bad: string[] = [];
    for (const p of js) { const r = await exec(dir, ["--check", p], {}, T); if (r.code !== 0) bad.push(`${p}: ${tail(r.out).split("\n").slice(0, 4).join(" | ")}`); }
    results.push({ name: `syntax (${js.length} JS files)`, ok: bad.length === 0, detail: bad.length ? bad.slice(0, 5).join("\n") : "كل ملفات JS سليمة" });
    // 2) static: local references of every HTML file exist (always when there is HTML)
    const html = paths.filter((p) => /\.html?$/.test(p));
    if (html.length) {
      const missing: string[] = [];
      const set = new Set(paths);
      for (const h of html) {
        const text = readFileSync(join(dir, h), "utf8");
        for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)["']/gi)) {
          const ref = m[1];
          if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) continue;
          const target = ref.startsWith("/") ? ref.slice(1) : posix.normalize(posix.join(posix.dirname(h), ref));
          if (!set.has(target) && !(target.endsWith("/") && set.has(target + "index.html"))) missing.push(`${h} -> ${ref}`);
        }
      }
      results.push({ name: "static (روابط HTML)", ok: missing.length === 0, detail: missing.length ? "ملفات مش موجودة: " + [...new Set(missing)].slice(0, 8).join("، ") : "كل الروابط المحلية موجودة" });
    }
    // 3) specs asked by the plan
    for (const s of specs) {
      if (s.type === "run") {
        if (!existsSync(join(dir, s.file))) { results.push({ name: `run ${s.file}`, ok: false, detail: "الملف مش موجود" }); continue; }
        const r = await exec(dir, [s.file], {}, T);
        const ok = r.code === 0 && (!s.expect || r.out.includes(s.expect));
        results.push({ name: `run ${s.file}`, ok, detail: r.timedOut ? "تعدى المهلة" : `exit ${r.code}${s.expect && !r.out.includes(s.expect) ? ` والخرج مفيهوش "${s.expect}"` : ""}\n${tail(r.out)}` });
      } else if (s.type === "tests") {
        const tf = (s.files?.length ? s.files : paths.filter((p) => /(^|\/)[^/]*\.test\.(m?js)$/.test(p))).filter((p) => existsSync(join(dir, p)));
        if (!tf.length) { results.push({ name: "tests", ok: false, detail: "مفيش ملفات اختبار (*.test.js)" }); continue; }
        const r = await exec(dir, ["--experimental-test-isolation=none", "--test", ...tf], {}, T * 2);
        const sum = (k: string) => (/^# (?:pass|fail) \d+/m.test(r.out) ? new RegExp(`^# ${k} (\\d+)`, "m").exec(r.out)?.[1] : undefined) ?? "?";
        results.push({ name: `tests (${tf.length} files)`, ok: r.code === 0 && !r.timedOut, detail: r.timedOut ? "تعدى المهلة" : `pass ${sum("pass")} / fail ${sum("fail")}\n${r.code === 0 ? "" : tail(r.out)}` });
      } else if (s.type === "http") {
        if (!existsSync(join(dir, s.entry))) { results.push({ name: `http ${s.entry}`, ok: false, detail: "ملف التشغيل مش موجود" }); continue; }
        const port = await freePort();
        let outBuf = "";
        const child = spawn(process.execPath, ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, s.entry],
          { cwd: dir, env: { PATH: process.env.PATH ?? "", HOME: dir, NODE_ENV: "test", PORT: String(port), HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout.on("data", (b) => { if (outBuf.length < 20000) outBuf += b; }); child.stderr.on("data", (b) => { if (outBuf.length < 20000) outBuf += b; });
        let exited: number | null | undefined; child.on("close", (c) => { exited = c; });
        let status = 0, body = "", err = "";
        const deadline = Date.now() + Math.min(8000, T);
        while (Date.now() < deadline && exited === undefined) {
          try {
            const res = await fetch(`http://127.0.0.1:${port}${s.path ?? "/"}`, { signal: AbortSignal.timeout(2000) });
            status = res.status; body = (await res.text()).slice(0, 200_000); err = ""; break;
          } catch (e) { err = String((e as Error).message); await sleep(250); }
        }
        child.kill("SIGKILL");
        const ok = status === (s.status ?? 200) && (!s.contains || body.includes(s.contains));
        results.push({ name: `http ${s.entry} GET ${s.path ?? "/"}`, ok, detail: status ? `status ${status}${s.contains && !body.includes(s.contains) ? ` والرد مفيهوش "${s.contains}"` : ""}` :
          (exited !== undefined ? `السيرفر وقع بـ exit ${exited}: ` : `مفيش رد على بورت ${port} خلال المهلة (${err}). تأكد إنه بيقرأ process.env.PORT. `) + tail(outBuf) });
      }
    }
    return results;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
