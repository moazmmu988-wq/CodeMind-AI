import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { signup, startApp, type Client, type TestApp } from "./helpers.ts";
import { makeZip } from "./zipbuilder.ts";
import { readZip } from "../src/server/services/zip.ts";
import { checkPath, LIMITS } from "../src/server/services/paths.ts";

Object.assign(LIMITS, { maxProjectBytes: 5 * 1024 * 1024, maxFiles: 300, maxZipBytes: 5 * 1024 * 1024, maxZipEntries: 1000 }); // small caps so the enforcement tests stay fast
describe("project files, zip, preview", () => {
  let app: TestApp; let c: Client; let pid: string;
  before(async () => {
    app = await startApp();
    ({ c } = await signup(app, "f@example.com"));
    pid = (await c.call("POST", "/api/projects", { name: "Demo <b>" })).json.project.id;
  });
  after(() => app.close());

  const zipUp = (z: Buffer, id = pid, cl = c) => cl.raw("POST", `/api/projects/${id}/upload`, z, "application/zip");

  test("new project gets starter files on disk and in the index; name is HTML-escaped", async () => {
    const l = await c.call("GET", `/api/projects/${pid}/files`);
    assert.deepEqual(l.json.files.map((f: any) => f.path), ["app.js", "index.html", "style.css"]);
    assert.equal(existsSync(join(app.dir, pid, "index.html")), true);
    const idx = await c.call("GET", `/api/projects/${pid}/files?path=index.html`);
    assert.equal(idx.json.content.includes("Demo &lt;b&gt;"), true);
    assert.equal(idx.json.content.includes("<b>"), false);
  });

  test("write / read / overwrite / delete a text file", async () => {
    assert.equal((await c.call("PUT", `/api/projects/${pid}/files`, { path: "src/a.js", content: "let a=1" })).status, 200);
    assert.equal((await c.call("GET", `/api/projects/${pid}/files?path=src/a.js`)).json.content, "let a=1");
    await c.call("PUT", `/api/projects/${pid}/files`, { path: "src/a.js", content: "let a=2" });
    assert.equal((await c.call("GET", `/api/projects/${pid}/files?path=src/a.js`)).json.content, "let a=2");
    assert.equal((await c.call("GET", `/api/projects/${pid}/files`)).json.files.filter((f: any) => f.path === "src/a.js").length, 1);
    assert.equal((await c.call("DELETE", `/api/projects/${pid}/files?path=src/a.js`)).status, 200);
    assert.equal((await c.call("GET", `/api/projects/${pid}/files?path=src/a.js`)).status, 404);
    assert.equal(existsSync(join(app.dir, pid, "src/a.js")), false);
  });

  test("path validation: traversal, absolute, backslash, secrets, bad type, null byte", async () => {
    for (const [p, code] of [["../x.js", "path_traversal"], ["a/../../x.js", "path_traversal"], ["/etc/passwd.txt", "absolute_path"],
      ["a\\b.js", "invalid_path"], [".env", "secret_file"], ["config/.env.local", "secret_file"], ["key.pem", "secret_file"],
      [".git/config.txt", "restricted_directory"], ["run.exe", "unsupported_type"], ["a\u0000.js", "invalid_path"], ["", "invalid_path"]] as const) {
      const r = await c.call("PUT", `/api/projects/${pid}/files`, { path: p, content: "x" });
      assert.equal(r.status, 400, p); assert.equal(r.json.error.code, code, p);
    }
    assert.equal(checkPath("ok/dir/file.js").ok, true);
  });

  test("size limits: single file 512KB, project 5MB", async () => {
    const big = await c.call("PUT", `/api/projects/${pid}/files`, { path: "big.txt", content: "x".repeat(512 * 1024 + 1) });
    assert.equal(big.status, 413);
    assert.equal((await c.call("PUT", `/api/projects/${pid}/files`, { path: "ok.txt", content: "x".repeat(512 * 1024) })).status, 200);
    await c.call("DELETE", `/api/projects/${pid}/files?path=ok.txt`);
  });

  test("data isolation: another user cannot list, read, write, upload to or preview my project", async () => {
    const { c: other } = await signup(app, "other@example.com");
    for (const [m, p, b] of [["GET", `/api/projects/${pid}/files`], ["GET", `/api/projects/${pid}/files?path=index.html`],
      ["PUT", `/api/projects/${pid}/files`, { path: "x.js", content: "1" }], ["DELETE", `/api/projects/${pid}/files?path=index.html`],
      ["POST", `/api/projects/${pid}/preview`, {}]] as const)
      assert.equal((await other.call(m, p, b as any)).status, 404, `${m} ${p}`);
    assert.equal((await zipUp(makeZip([{ name: "x.js", data: "1" }]), pid, other)).status, 404);
  });

  test("ZIP: valid archive (stored + deflate), GitHub-style top folder stripped", async () => {
    const { c: u } = await signup(app, "zip1@example.com");
    const p2 = (await u.call("POST", "/api/projects", { name: "z" })).json.project.id;
    const r = await zipUp(makeZip([
      { name: "repo-main/index.html", data: "<h1>hi</h1>", deflate: true },
      { name: "repo-main/js/app.js", data: "console.log(1)" },
      { name: "repo-main/img/", data: "" },
    ]), p2, u);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.added.sort(), ["index.html", "js/app.js"]);
    assert.equal((await u.call("GET", `/api/projects/${p2}/files?path=js/app.js`)).json.content, "console.log(1)");
  });

  test("ZIP: path traversal, absolute, secrets, symlinks, bad types are skipped and reported, safe files still import", async () => {
    const { c: u } = await signup(app, "zip2@example.com");
    const p2 = (await u.call("POST", "/api/projects", { name: "z" })).json.project.id;
    const r = await zipUp(makeZip([
      { name: "good.js", data: "1" },
      { name: "../evil.js", data: "x" },
      { name: "a/../../evil2.js", data: "x" },
      { name: "/abs.js", data: "x" },
      { name: ".env", data: "SECRET=1" },
      { name: "cfg/id_rsa", data: "k" },
      { name: "tool.exe", data: "MZ" },
      { name: "link.js", data: "target", attr: (0o120777 << 16) >>> 0 },
      { name: "enc.js", data: "x", flags: 1 },
    ]), p2, u);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.added, ["good.js"]);
    const reasons = Object.fromEntries(r.json.skipped.map((s: any) => [s.path, s.reason]));
    assert.equal(reasons["../evil.js"], "path_traversal");
    assert.equal(reasons["a/../../evil2.js"], "path_traversal");
    assert.equal(reasons["/abs.js"], "absolute_path");
    assert.equal(reasons[".env"], "secret_file");
    assert.equal(reasons["cfg/id_rsa"], "secret_file");
    assert.equal(reasons["tool.exe"], "unsupported_type");
    assert.equal(reasons["link.js"], "symlink");
    assert.equal(reasons["enc.js"], "encrypted");
    assert.equal(existsSync(join(app.dir, "evil.js")), false);
    assert.equal(existsSync(join(app.dir, p2, "..", "evil.js")), false);
    assert.equal((await u.call("GET", `/api/projects/${p2}/files`)).json.files.length, 4); // 3 starters + good.js
  });

  test("ZIP: invalid / truncated / non-zip data is rejected without touching the project", async () => {
    const before = (await c.call("GET", `/api/projects/${pid}/files`)).json.files.length;
    assert.equal((await zipUp(Buffer.from("not a zip at all, just text"))).json.error.code, "invalid_zip");
    const good = makeZip([{ name: "x.js", data: "1" }]);
    assert.equal((await zipUp(good.subarray(0, good.length - 10))).status, 400);
    assert.equal((await zipUp(Buffer.alloc(0))).status, 400);
    assert.equal((await c.call("GET", `/api/projects/${pid}/files`)).json.files.length, before);
  });

  test("ZIP: lying sizes, bad CRC, and deflate bombs are not trusted", async () => {
    const lie = readZip(makeZip([{ name: "a.js", data: "hello", lie: 3 }]));
    assert.deepEqual(lie.skipped.map((s) => s.reason), ["integrity_mismatch"]);
    const crc = readZip(makeZip([{ name: "a.js", data: "hello", crc: 123 }]));
    assert.deepEqual(crc.skipped.map((s) => s.reason), ["integrity_mismatch"]);
    // Declares 100 bytes but inflates to 5 MB of zeros: must not be expanded.
    const bomb = makeZip([{ name: "b.js", data: Buffer.alloc(5 * 1024 * 1024), deflate: true, lie: 100 }]);
    assert.ok(bomb.length < 20_000);
    const r = readZip(bomb);
    assert.equal(r.files.length, 0);
    assert.equal(r.skipped[0].reason === "corrupt_or_too_large" || r.skipped[0].reason === "integrity_mismatch", true);
    // Honest oversize declaration is refused up front.
    const over = readZip(makeZip([{ name: "c.js", data: Buffer.alloc(600 * 1024), deflate: true }]));
    assert.deepEqual(over.skipped.map((s) => s.reason), ["file_too_large"]);
    void deflateRawSync;
  });

  test("ZIP: too many entries and oversized upload are rejected", async () => {
    const many = makeZip(Array.from({ length: 1001 }, (_, i) => ({ name: `f${i}.txt`, data: "x" })));
    assert.equal((await zipUp(many)).json.error.code, "too_many_entries");
    const huge = await zipUp(Buffer.alloc(5 * 1024 * 1024 + 10), pid);
    assert.equal(huge.status, 413);
    const wrongType = await c.raw("POST", `/api/projects/${pid}/upload`, Buffer.from("x"), "text/plain");
    assert.equal(wrongType.status, 415);
  });

  test("ZIP: archive whose content exceeds 5MB is rejected as a whole", async () => {
    const { c: u } = await signup(app, "zip3@example.com");
    const p2 = (await u.call("POST", "/api/projects", { name: "z" })).json.project.id;
    const files = Array.from({ length: 11 }, (_, i) => ({ name: `d${i}.txt`, data: Buffer.alloc(500 * 1024, 65 + (i % 20)), deflate: true }));
    const r = await zipUp(makeZip(files), p2, u);
    assert.equal(r.json.error.code, "zip_content_too_large");
    assert.equal((await u.call("GET", `/api/projects/${p2}/files`)).json.files.length, 3); // only starters
  });

  test("ZIP: project size cap across imports rejects the second import entirely", async () => {
    const { c: u } = await signup(app, "zip5@example.com");
    const p2 = (await u.call("POST", "/api/projects", { name: "z" })).json.project.id;
    const mk = (prefix: string, n: number) => makeZip(Array.from({ length: n }, (_, i) =>
      ({ name: `${prefix}${i}.txt`, data: Buffer.alloc(500 * 1024, 66 + i), deflate: true })));
    assert.equal((await zipUp(mk("a", 9), p2, u)).status, 200); // 4.5MB
    const r = await zipUp(mk("b", 3), p2, u); // +1.5MB > 5MB
    assert.equal(r.status, 413); assert.equal(r.json.error.code, "project_too_large");
    const names = (await u.call("GET", `/api/projects/${p2}/files`)).json.files.map((f: any) => f.path);
    assert.equal(names.some((n: string) => n.startsWith("b")), false); // nothing from the rejected import
  });

  test("preview: token URL serves files with sandbox CSP and correct types; unknown token and traversal fail", async () => {
    const pr = await c.call("POST", `/api/projects/${pid}/preview`, {});
    assert.equal(pr.status, 200);
    const url = pr.json.url as string;
    assert.match(url, /^\/p\/[A-Za-z0-9_-]+\/$/);
    const noCookie = await fetch(app.base + url); // no session cookie: the capability URL is enough
    assert.equal(noCookie.status, 200);
    assert.match(noCookie.headers.get("content-type")!, /text\/html/);
    const csp = noCookie.headers.get("content-security-policy")!;
    assert.match(csp, /^sandbox allow-scripts;/);
    assert.equal(csp.includes("allow-same-origin"), false);
    assert.equal(noCookie.headers.get("referrer-policy"), "no-referrer");
    assert.match((await fetch(app.base + url + "app.js")).headers.get("content-type")!, /javascript/);
    assert.equal((await fetch(app.base + "/p/AAAAAAAAAAAAAAAAAAAAAAAA/")).status, 404);
    assert.equal((await fetch(app.base + url + "nope.html")).status, 404);
    assert.equal((await fetch(app.base + url + "..%2f..%2fpackage.json")).status, 404);
    assert.equal((await fetch(app.base + url, { method: "POST" })).status, 405);
    // the token is stored hashed
    const tok = url.split("/")[2];
    const rows = await app.db.all<{ token_hash: string }>("SELECT token_hash FROM preview_tokens");
    assert.equal(rows.some((r) => r.token_hash === tok), false);
  });

  test("preview token expires after 1 hour; edits show up immediately", async () => {
    const pr = await c.call("POST", `/api/projects/${pid}/preview`, {});
    await c.call("PUT", `/api/projects/${pid}/files`, { path: "index.html", content: "<p>EDITED</p>" });
    assert.equal((await (await fetch(app.base + pr.json.url)).text()), "<p>EDITED</p>");
    app.setNow(new Date(app.now.getTime() + 61 * 60 * 1000).toISOString());
    assert.equal((await fetch(app.base + pr.json.url)).status, 404);
    app.setNow("2026-12-03T10:00:00.000Z");
  });

  test("deleting a project removes its files from disk and its preview tokens", async () => {
    const { c: u } = await signup(app, "zip4@example.com");
    const p2 = (await u.call("POST", "/api/projects", { name: "gone" })).json.project.id;
    const url = (await u.call("POST", `/api/projects/${p2}/preview`, {})).json.url;
    assert.equal(existsSync(join(app.dir, p2)), true);
    await u.call("DELETE", `/api/projects/${p2}`);
    assert.equal(existsSync(join(app.dir, p2)), false);
    assert.equal((await fetch(app.base + url)).status, 404);
    assert.equal((await app.db.get<{ n: number }>("SELECT count(*) n FROM project_files WHERE project_id = ?", [p2]))!.n, 0);
  });

  test("preview and files require login", async () => {
    const anon = app.client();
    assert.equal((await anon.call("GET", `/api/projects/${pid}/files`)).status, 401);
    assert.equal((await anon.call("POST", `/api/projects/${pid}/preview`, {})).status, 401);
  });
});
