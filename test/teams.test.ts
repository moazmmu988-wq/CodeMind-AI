import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { signup, startApp, type Client, type TestApp } from "./helpers.ts";

async function readEvents(app: TestApp, cookie: string, count: number, ms = 3000): Promise<any[]> {
  const ac = new AbortController();
  const res = await fetch(app.base + "/api/teams/stream", { headers: { Cookie: cookie }, signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /text\/event-stream/);
  const out: any[] = [];
  const dec = new TextDecoder(); let buf = "";
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    for await (const chunk of res.body as any) {
      buf += dec.decode(chunk);
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const m = /^data: (.*)$/m.exec(block);
        if (m) out.push(JSON.parse(m[1]));
        if (out.length >= count) { ac.abort(); return out; }
      }
    }
  } catch { /* aborted */ } finally { clearTimeout(timer); }
  return out;
}

describe("teams screen", () => {
  let app: TestApp; let c: Client; let userId: string;
  before(async () => { app = await startApp(); const s = await signup(app, "t@example.com"); c = s.c; userId = s.user.id; });
  after(() => app.close());

  test("default team with the 6 spec roles, all idle, no invented activity", async () => {
    const r = await c.call("GET", "/api/teams");
    assert.equal(r.status, 200);
    assert.equal(r.json.teams.length, 1);
    const agents = r.json.teams[0].agents;
    assert.deepEqual(agents.map((a: any) => a.name),
      ["Team Leader", "Code Analyst", "Bug Hunter", "Code Engineer", "Security Reviewer", "Test Engineer"]);
    assert.equal(agents.every((a: any) => a.state === "idle" && a.task === null), true);
    assert.equal((await c.call("GET", "/api/teams")).json.teams.length, 1); // not duplicated
  });

  test("concurrent first loads still create exactly one default team", async () => {
    const s = await signup(app, "t2@example.com");
    await Promise.all(Array.from({ length: 8 }, () => s.c.call("GET", "/api/teams")));
    assert.equal((await s.c.call("GET", "/api/teams")).json.teams.length, 1);
  });

  test("state comes from agent_runs: working / done / failed with the task text", async () => {
    const team = (await c.call("GET", "/api/teams")).json.teams[0];
    const ts = app.now.toISOString();
    // TEST FIXTURE rows (no AI engine exists yet): they stand in for what Phase 3 will write.
    const task = async (id: string, summary: string) => app.db.run(
      "INSERT INTO ai_tasks (id, user_id, team_id, status, task_type, input_summary, created_at) VALUES (?,?,?,?,?,?,?)",
      [id, userId, team.id, "running", "analyze", summary, ts]);
    await task("t1", "تحليل بنية المشروع"); await task("t2", "فحص الثغرات");
    const run = (id: string, task: string, agent: string, status: string) => app.db.run(
      "INSERT INTO agent_runs (id, task_id, agent_name, status, created_at) VALUES (?,?,?,?,?)", [id, task, agent, status, ts]);
    await run("r1", "t1", "Code Analyst", "running");
    await run("r2", "t2", "Security Reviewer", "failed");
    await run("r3", "t1", "Bug Hunter", "done");
    const a = Object.fromEntries((await c.call("GET", "/api/teams")).json.teams[0].agents.map((x: any) => [x.name, x]));
    assert.deepEqual([a["Code Analyst"].state, a["Code Analyst"].task], ["working", "تحليل بنية المشروع"]);
    assert.equal(a["Security Reviewer"].state, "failed");
    assert.equal(a["Bug Hunter"].state, "done");
    assert.equal(a["Team Leader"].state, "idle");
  });

  test("create a named team; duplicate name and >5 teams are refused; validation", async () => {
    const s = await signup(app, "t3@example.com");
    assert.equal((await s.c.call("POST", "/api/teams", { name: "فريق الويب" })).status, 201);
    assert.equal((await s.c.call("POST", "/api/teams", { name: "فريق الويب" })).status, 409);
    assert.equal((await s.c.call("POST", "/api/teams", { name: "" })).status, 400);
    for (let i = 0; i < 3; i++) assert.equal((await s.c.call("POST", "/api/teams", { name: "t" + i })).status, 201);
    assert.equal((await s.c.call("POST", "/api/teams", { name: "extra" })).status, 409);
    assert.equal((await s.c.call("GET", "/api/teams")).json.teams.length, 5);
  });

  test("isolation: users never see each other's teams or agent activity", async () => {
    const s = await signup(app, "t4@example.com");
    const teams = (await s.c.call("GET", "/api/teams")).json.teams;
    assert.equal(teams.length, 1);
    assert.equal(teams[0].agents.every((a: any) => a.state === "idle"), true);
    assert.equal((await app.client().call("GET", "/api/teams")).status, 401);
  });

  test("live updates: SSE pushes the initial state and then the change without reconnecting", async () => {
    const team = (await c.call("GET", "/api/teams")).json.teams[0];
    const ts = app.now.toISOString();
    await app.db.run("INSERT INTO ai_tasks (id, user_id, team_id, status, task_type, input_summary, created_at) VALUES ('live1',?,?,'running','x','live task',?)", [userId, team.id, ts]);
    const events = readEvents(app, c.cookie!, 2);
    await new Promise((r) => setTimeout(r, 350));
    await app.db.run("INSERT INTO agent_runs (id, task_id, agent_name, status, created_at) VALUES ('live-r','live1','Code Engineer','running',?)", [ts]);
    const got = await events;
    assert.equal(got.length, 2);
    const state = (e: any) => e[0].agents.find((a: any) => a.name === "Code Engineer").state;
    assert.equal(state(got[0]), "idle");
    assert.equal(state(got[1]), "working");
  });

  test("SSE requires a session", async () => {
    assert.equal((await fetch(app.base + "/api/teams/stream")).status, 401);
  });
});
