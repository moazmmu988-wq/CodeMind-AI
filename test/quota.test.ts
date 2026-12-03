import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { signup, startApp, type TestApp } from "./helpers.ts";
import { QUOTA_MESSAGE } from "../src/server/errors.ts";

const mk = (c: any, name = "p") => c.call("POST", "/api/projects", { name });

describe("daily project quota", () => {
  let app: TestApp;
  before(async () => { app = await startApp("2026-12-03T10:00:00.000Z"); });
  after(() => app.close());

  test("Free: 2 per day, 3rd refused with the exact Arabic message and 429", async () => {
    const { c } = await signup(app, "free@example.com");
    assert.equal((await mk(c, "a")).status, 201);
    const second = await mk(c, "b");
    assert.equal(second.status, 201);
    assert.equal(second.json.quota.remainingToday, 0);
    const third = await mk(c, "c");
    assert.equal(third.status, 429);
    assert.equal(third.json.error.code, "quota_exceeded");
    assert.equal(third.json.error.message, "وصلت حد إنشاء المشاريع النهاردة، بيتجدد بكرة");
    assert.equal(third.json.error.message, QUOTA_MESSAGE);
    assert.equal((await c.call("GET", "/api/projects")).json.total, 2); // refused request created nothing
  });

  test("Pro: 7 per day, 8th refused", async () => {
    const { c } = await signup(app, "pro@example.com");
    await app.db.run("UPDATE users SET plan='pro' WHERE email='pro@example.com'");
    for (let i = 0; i < 7; i++) assert.equal((await mk(c, "p" + i)).status, 201, "project " + i);
    assert.equal((await mk(c, "p8")).status, 429);
    const q = (await c.call("GET", "/api/quota")).json.quota;
    assert.deepEqual([q.plan, q.dailyLimit, q.usedToday, q.remainingToday], ["pro", 7, 7, 0]);
  });

  test("concurrent requests cannot bypass the limit (Free: 20 parallel -> exactly 2 succeed)", async () => {
    const { c } = await signup(app, "race@example.com");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => mk(c, "r" + i)));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    assert.equal(results.filter((r) => r.status === 429).length, 18);
    assert.equal((await c.call("GET", "/api/projects")).json.total, 2);
  });

  test("concurrent requests, Pro: 30 parallel -> exactly 7 succeed", async () => {
    const { c } = await signup(app, "racepro@example.com");
    await app.db.run("UPDATE users SET plan='pro' WHERE email='racepro@example.com'");
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => mk(c, "r" + i)));
    assert.equal(results.filter((r) => r.status === 201).length, 7);
  });

  test("quota resets at UTC midnight; old projects are kept", async () => {
    const { c } = await signup(app, "reset@example.com");
    app.setNow("2026-12-03T23:59:59.000Z");
    await mk(c, "a"); await mk(c, "b");
    assert.equal((await mk(c, "c")).status, 429);
    const q1 = (await c.call("GET", "/api/quota")).json.quota;
    assert.equal(q1.quotaDate, "2026-12-03");
    assert.equal(q1.resetsAt, "2026-12-04T00:00:00.000Z");
    app.setNow("2026-12-04T00:00:00.000Z");
    const q2 = (await c.call("GET", "/api/quota")).json.quota;
    assert.deepEqual([q2.quotaDate, q2.usedToday, q2.remainingToday], ["2026-12-04", 0, 2]);
    assert.equal((await mk(c, "d")).status, 201);
    assert.equal((await c.call("GET", "/api/projects")).json.total, 3); // not capped by the daily limit
    app.setNow("2026-12-03T10:00:00.000Z");
  });

  test("UTC policy: a user whose local date differs still follows UTC (Cairo 01:30 on Dec 5 = Dec 4 23:30 UTC)", async () => {
    const { c } = await signup(app, "utc@example.com");
    app.setNow("2026-12-04T23:30:00.000Z");
    await mk(c, "a"); await mk(c, "b");
    assert.equal((await mk(c, "c")).status, 429);
    app.setNow("2026-12-05T00:00:01.000Z");
    assert.equal((await mk(c, "c")).status, 201);
    app.setNow("2026-12-03T10:00:00.000Z");
  });

  test("deleting a project does NOT restore quota", async () => {
    const { c } = await signup(app, "del@example.com");
    const a = await mk(c, "a"); await mk(c, "b");
    assert.equal((await c.call("DELETE", "/api/projects/" + a.json.project.id)).status, 200);
    assert.equal((await c.call("GET", "/api/projects")).json.total, 1);
    const q = (await c.call("GET", "/api/quota")).json.quota;
    assert.deepEqual([q.usedToday, q.remainingToday], [2, 0]);
    assert.equal((await mk(c, "c")).status, 429);
  });

  test("daily_project_usage is never decremented by any code path (row count survives delete-all)", async () => {
    const { c, user } = await signup(app, "cnt@example.com");
    const a = await mk(c, "a");
    await c.call("DELETE", "/api/projects/" + a.json.project.id);
    const row = await app.db.get<{ projects_created: number }>(
      "SELECT projects_created FROM daily_project_usage WHERE user_id = ?", [user.id]);
    assert.equal(row!.projects_created, 1);
  });

  test("plan expiry: back to Free limits, existing projects and data preserved", async () => {
    const { c } = await signup(app, "expire@example.com");
    await app.db.run("UPDATE users SET plan='pro', plan_expires_at='2026-12-10T00:00:00.000Z' WHERE email='expire@example.com'");
    app.setNow("2026-12-09T10:00:00.000Z");
    for (let i = 0; i < 5; i++) assert.equal((await mk(c, "p" + i)).status, 201);
    app.setNow("2026-12-11T10:00:00.000Z"); // expired, new UTC day
    await c.call("POST", "/api/auth/login", { email: "expire@example.com", password: "correct-horse-9" }); // old session aged out
    const q = (await c.call("GET", "/api/quota")).json.quota;
    assert.deepEqual([q.plan, q.dailyLimit, q.planExpired], ["free", 2, true]);
    assert.equal((await c.call("GET", "/api/projects")).json.total, 5);
    assert.equal((await mk(c, "n1")).status, 201);
    assert.equal((await mk(c, "n2")).status, 201);
    assert.equal((await mk(c, "n3")).status, 429);
    app.setNow("2026-12-03T10:00:00.000Z");
  });

  test("quota cannot be influenced by the client (extra body fields ignored)", async () => {
    const { c } = await signup(app, "cheat@example.com");
    for (let i = 0; i < 2; i++)
      await c.call("POST", "/api/projects", { name: "x" + i, plan: "pro", dailyLimit: 999, limit: 999 });
    const r = await c.call("POST", "/api/projects", { name: "x3", plan: "pro", dailyLimit: 999 });
    assert.equal(r.status, 429);
  });

  test("new accounts are always Free even if the client sends plan", async () => {
    const c = app.client();
    const r = await c.call("POST", "/api/auth/register",
      { email: "sneaky@example.com", password: "abcdefg123", passwordConfirm: "abcdefg123", plan: "pro", role: "admin" });
    assert.equal(r.status, 201);
    const row = await app.db.get<{ plan: string; role: string }>("SELECT plan, role FROM users WHERE email='sneaky@example.com'");
    assert.deepEqual({ ...row }, { plan: "free", role: "user" });
  });

  test("user data isolation: cannot read or delete another user's project", async () => {
    const { c: alice } = await signup(app, "alice@example.com");
    const { c: bob } = await signup(app, "bob@example.com");
    const p = (await mk(alice, "secret")).json.project;
    assert.equal((await bob.call("GET", "/api/projects/" + p.id)).status, 404);
    assert.equal((await bob.call("DELETE", "/api/projects/" + p.id)).status, 404);
    assert.equal((await bob.call("GET", "/api/projects")).json.total, 0);
    assert.equal((await alice.call("GET", "/api/projects/" + p.id)).status, 200);
  });

  test("project input validation", async () => {
    const { c } = await signup(app, "val@example.com");
    assert.equal((await c.call("POST", "/api/projects", { name: "" })).status, 400);
    assert.equal((await c.call("POST", "/api/projects", { name: "x".repeat(81) })).status, 400);
    assert.equal((await c.call("POST", "/api/projects", {})).status, 400);
    assert.equal((await c.call("GET", "/api/quota")).json.quota.usedToday, 0); // invalid input consumes no quota
  });

  test("injection-looking names are stored as plain text", async () => {
    const { c } = await signup(app, "sql@example.com");
    const r = await mk(c, "x'); DROP TABLE users;--");
    assert.equal(r.status, 201);
    assert.equal(r.json.project.name, "x'); DROP TABLE users;--");
    assert.equal((await app.db.get<{ n: number }>("SELECT count(*) n FROM users"))!.n > 0, true);
  });
});
