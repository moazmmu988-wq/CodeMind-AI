import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { GOOD, signup, startApp, type TestApp } from "./helpers.ts";
import { hashPassword, verifyPassword } from "../src/server/adapters/passwords.ts";

describe("auth", () => {
  let app: TestApp;
  before(async () => { app = await startApp(); });
  after(() => app.close());

  test("register creates a Free, logged-in account directly (no verification step)", async () => {
    const c = app.client();
    const r = await c.call("POST", "/api/auth/register", { email: "New@Example.com ", ...GOOD, displayName: "Moaz" });
    assert.equal(r.status, 201);
    assert.equal(r.json.user.email, "new@example.com");
    const sc = r.headers.get("set-cookie")!;
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
    const me = await c.call("GET", "/api/me");
    assert.equal(me.status, 200);
    assert.equal(me.json.quota.plan, "free");
    assert.equal(me.json.quota.dailyLimit, 2);
    assert.equal(JSON.stringify(me.json).includes("password"), false);
  });

  test("password is stored hashed (scrypt), never plaintext", async () => {
    const row = await app.db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE email='new@example.com'");
    assert.match(row!.password_hash, /^scrypt\$/);
    assert.equal(row!.password_hash.includes("correct-horse"), false);
    assert.equal(await verifyPassword("correct-horse-9", row!.password_hash), true);
    assert.equal(await verifyPassword("wrong", row!.password_hash), false);
    assert.notEqual(await hashPassword("x1234567"), await hashPassword("x1234567")); // random salt
  });

  test("session token is stored only as a hash", async () => {
    const { c } = await signup(app, "hash@example.com");
    const token = c.cookie!.split("=")[1];
    const rows = await app.db.all<{ session_hash: string }>("SELECT session_hash FROM sessions");
    assert.equal(rows.some((r) => r.session_hash === token), false);
    assert.equal(rows.length > 0, true);
  });

  test("duplicate email is rejected (case-insensitive)", async () => {
    const r = await app.client().call("POST", "/api/auth/register", { email: "NEW@example.com", ...GOOD });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, "email_taken");
  });

  test("validation: bad email, weak password, mismatch, non-JSON", async () => {
    const c = app.client();
    const bad = async (b: object) => (await c.call("POST", "/api/auth/register", b)).json.error.code;
    assert.equal(await bad({ email: "nope", ...GOOD }), "invalid_email");
    assert.equal(await bad({ email: "v1@example.com", password: "short1", passwordConfirm: "short1" }), "weak_password");
    assert.equal(await bad({ email: "v1@example.com", password: "onlyletters", passwordConfirm: "onlyletters" }), "weak_password");
    assert.equal(await bad({ email: "v1@example.com", password: "abcdefg123", passwordConfirm: "different123" }), "password_mismatch");
    const res = await fetch(app.base + "/api/auth/register", {
      method: "POST", headers: { "X-Requested-With": "codemind", "Content-Type": "text/plain" }, body: "{}" });
    assert.equal(res.status, 415);
  });

  test("login: wrong password and unknown email give the same error", async () => {
    const c = app.client();
    const a = await c.call("POST", "/api/auth/login", { email: "new@example.com", password: "wrong-pass-1" });
    const b = await c.call("POST", "/api/auth/login", { email: "ghost@example.com", password: "wrong-pass-1" });
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.deepEqual(a.json, b.json);
  });

  test("login works immediately, rotates the session, old token stops working", async () => {
    const { c } = await signup(app, "rot@example.com");
    const oldCookie = c.cookie!;
    const r = await c.call("POST", "/api/auth/login", { email: "rot@example.com", password: GOOD.password });
    assert.equal(r.status, 200);
    assert.notEqual(c.cookie, oldCookie);
    const stale = app.client(); stale.cookie = oldCookie;
    assert.equal((await stale.call("GET", "/api/me")).status, 401);
    assert.equal((await c.call("GET", "/api/me")).status, 200);
  });

  test("logout revokes the session server-side", async () => {
    const { c } = await signup(app, "out@example.com");
    const saved = c.cookie!;
    assert.equal((await c.call("POST", "/api/auth/logout")).status, 200);
    const replay = app.client(); replay.cookie = saved;
    assert.equal((await replay.call("GET", "/api/me")).status, 401);
  });

  test("logout-all revokes every session of the user", async () => {
    const { c } = await signup(app, "all@example.com");
    const second = app.client();
    await second.call("POST", "/api/auth/login", { email: "all@example.com", password: GOOD.password });
    await c.call("POST", "/api/auth/logout-all");
    assert.equal((await second.call("GET", "/api/me")).status, 401);
  });

  test("session expires", async () => {
    const { c } = await signup(app, "exp@example.com");
    assert.equal((await c.call("GET", "/api/me")).status, 200);
    app.setNow(new Date(app.now.getTime() + 8 * 24 * 3600 * 1000).toISOString());
    assert.equal((await c.call("GET", "/api/me")).status, 401);
    app.setNow("2026-12-03T10:00:00.000Z");
  });

  test("registration is rate limited per IP", async () => {
    const small = await startApp("2026-12-03T10:00:00.000Z", { REGISTER_LIMIT_PER_HOUR: "3" });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 4; i++)
        codes.push((await small.client().call("POST", "/api/auth/register", { email: `rl${i}@example.com`, ...GOOD })).status);
      assert.deepEqual(codes, [201, 201, 201, 429]);
    } finally { await small.close(); }
  });

  test("login is rate limited per account+ip", async () => {
    app.setNow("2026-12-04T10:00:00.000Z");
    const c = app.client();
    let last = 0;
    for (let i = 0; i < 11; i++)
      last = (await c.call("POST", "/api/auth/login", { email: "new@example.com", password: "bad-pass-123" })).status;
    assert.equal(last, 429);
    // even the right password is refused while limited
    assert.equal((await c.call("POST", "/api/auth/login", { email: "new@example.com", password: GOOD.password })).status, 429);
    app.setNow("2026-12-04T10:16:00.000Z"); // window passed
    assert.equal((await c.call("POST", "/api/auth/login", { email: "new@example.com", password: GOOD.password })).status, 200);
  });

  test("protected endpoints require a session", async () => {
    const c = app.client();
    for (const [m, p] of [["GET", "/api/me"], ["GET", "/api/projects"], ["POST", "/api/projects"], ["GET", "/api/quota"]] as const)
      assert.equal((await c.call(m, p, m === "POST" ? { name: "x" } : undefined)).status, 401, `${m} ${p}`);
  });

  test("CSRF: state-changing requests without header or with foreign Origin are refused", async () => {
    const { c } = await signup(app, "csrf@example.com");
    const noHeader = await fetch(app.base + "/api/auth/logout", { method: "POST", headers: { Cookie: c.cookie! } });
    assert.equal(noHeader.status, 403);
    const foreign = await c.call("POST", "/api/projects", { name: "x" }, { Origin: "https://evil.example" });
    assert.equal(foreign.status, 403);
    const same = await c.call("POST", "/api/projects", { name: "x" }, { Origin: app.base });
    assert.equal(same.status, 201);
  });

  test("suspended accounts cannot log in or use an existing session", async () => {
    const { c } = await signup(app, "sus@example.com");
    await app.db.run("UPDATE users SET account_status='suspended' WHERE email='sus@example.com'");
    assert.equal((await c.call("GET", "/api/me")).status, 401);
    const r = await app.client().call("POST", "/api/auth/login", { email: "sus@example.com", password: GOOD.password });
    assert.equal(r.status, 403);
  });

  test("audit log records auth events without secrets", async () => {
    const rows = await app.db.all<{ action: string; metadata: string | null }>("SELECT action, metadata FROM audit_logs");
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["auth.register", "auth.login", "auth.login_failed", "auth.logout"]) assert.equal(actions.has(a), true, a);
    assert.equal(JSON.stringify(rows).includes("correct-horse"), false);
  });

  test("static: security headers, SPA fallback, no path traversal", async () => {
    const r = await fetch(app.base + "/");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy")!, /default-src 'self'/);
    assert.equal((await fetch(app.base + "/projects")).status, 200);
    assert.equal((await fetch(app.base + "/nope.js")).status, 404);
    const raw = await new Promise<string>((resolve) => {
      import("node:net").then(({ connect }) => {
        const u = new URL(app.base);
        const s = connect(Number(u.port), u.hostname, () => s.write("GET /../../package.json HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
        let d = ""; s.on("data", (b) => (d += b)); s.on("close", () => resolve(d));
      });
    });
    assert.equal(raw.includes('"codemind-ai"'), false);
  });
});
