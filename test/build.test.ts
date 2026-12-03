import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { verify, sanitizeSpecs } from "../src/server/ai/runner.ts";
import { parseFileBlocks, extractJson } from "../src/server/ai/blocks.ts";
import { ProviderError, type GenerateRequest, type GenerateResult, type Provider } from "../src/server/ai/provider.ts";
import { memoryKeyStore } from "../src/server/ai/secrets.ts";
import { signup, startApp } from "./helpers.ts";

process.env.AI_REQUIRE_TESTS = "false"; // the older scripted builds predate the tests-required rule; the new describe turns it on
const F = (path: string, s: string) => ({ path, data: Buffer.from(s) });

describe("real verification runner", () => {
  test("syntax errors and missing HTML links are caught; good files pass", async () => {
    const bad = await verify([F("index.html", '<script src="app.js"></script><link href="x.css" rel="stylesheet">'), F("app.js", "function (")], []);
    assert.equal(bad[0].ok, false); assert.match(bad[0].detail, /app\.js/);
    assert.equal(bad[1].ok, false); assert.match(bad[1].detail, /x\.css/);
    const good = await verify([F("index.html", '<script src="app.js"></script><a href="https://x.y/z">x</a><a href="#top">t</a>'), F("app.js", "const a = 1;")], []);
    assert.ok(good.every((r) => r.ok), JSON.stringify(good));
  });
  test("run + node:test + http server are really executed", async () => {
    const files = [
      F("hello.js", 'console.log("hello-from-run")'),
      F("calc.js", "exports.add = (a, b) => a + b;"),
      F("calc.test.js", 'const t = require("node:test"); const a = require("node:assert"); t("add", () => a.equal(require("./calc.js").add(2, 3), 5));'),
      F("server.js", 'require("http").createServer((q, r) => r.end("PAGE-OK " + q.url)).listen(process.env.PORT, "127.0.0.1");'),
    ];
    const r = await verify(files, [{ type: "run", file: "hello.js", expect: "hello-from-run" }, { type: "tests" }, { type: "http", entry: "server.js", path: "/x", status: 200, contains: "PAGE-OK /x" }]);
    assert.ok(r.every((x) => x.ok), JSON.stringify(r));
    assert.match(r.find((x) => x.name.startsWith("tests"))!.detail, /pass 1 \/ fail 0/);
  });
  test("failures are real: failing test, crashing run, server that never listens, wrong content", async () => {
    const r = await verify([
      F("bad.test.js", 'const t = require("node:test"); t("no", () => { throw new Error("boom-in-test"); });'),
      F("crash.js", 'throw new Error("crash-here")'),
      F("idle.js", "setTimeout(() => {}, 100000)"),
      F("s.js", 'require("http").createServer((q, r) => r.end("other")).listen(process.env.PORT);'),
    ], [{ type: "tests" }, { type: "run", file: "crash.js" }, { type: "http", entry: "idle.js" }, { type: "http", entry: "s.js", contains: "wanted" }], { timeoutMs: 5000 });
    const by = (p: string) => r.find((x) => x.name.startsWith(p))!;
    assert.equal(by("tests").ok, false); assert.match(by("tests").detail, /boom-in-test/);
    assert.equal(by("run").ok, false); assert.match(by("run").detail, /crash-here/);
    assert.equal(by("http idle.js").ok, false); assert.match(by("http idle.js").detail, /مفيش رد/);
    assert.equal(by("http s.js").ok, false); assert.match(by("http s.js").detail, /wanted/);
  });
  test("sandbox: generated code cannot read outside files, write outside, or spawn processes", async () => {
    const r = await verify([F("evil.js", `
      const fs = require("fs"); const out = [];
      try { fs.readFileSync("/etc/passwd"); out.push("READ"); } catch {}
      try { fs.writeFileSync("/tmp/cm-escape-test", "x"); out.push("WRITE"); } catch {}
      try { require("child_process").execSync("echo hi"); out.push("SPAWN"); } catch {}
      console.log("escaped:" + out.join(","));`)], [{ type: "run", file: "evil.js", expect: "escaped:" }]);
    const run = r.find((x) => x.name.startsWith("run"))!;
    assert.ok(run.detail.includes("exit 0") && !/READ|WRITE|SPAWN/.test(run.detail.replace("escaped:", "")), run.detail);
    assert.ok(!(await import("node:fs")).existsSync("/tmp/cm-escape-test"));
  });
  test("a secret-bearing environment is not passed to generated code", async () => {
    process.env.SUPER_SECRET_FOR_TEST = "hunter2";
    const r = await verify([F("env.js", 'console.log("secret=" + (process.env.SUPER_SECRET_FOR_TEST ?? "none"))')], [{ type: "run", file: "env.js", expect: "secret=none" }]);
    assert.ok(r.every((x) => x.ok), JSON.stringify(r));
  });
  test("spec sanitising drops unknown types and bad paths", () => {
    const s = sanitizeSpecs([{ type: "run", file: "../x.js" }, { type: "shell", cmd: "rm -rf /" }, { type: "run", file: "a.js" }, { type: "http", entry: "s.js", path: "/a b" }, { type: "http", entry: ".env" }]);
    assert.deepEqual(s.map((x) => x.type), ["run", "http"]);
    assert.equal((s[1] as any).path, "/");
  });
  test("model output parsing", () => {
    const t = "text\n### FILE: a.js\n```js\nlet x = 1;\n```\n### FILE: `b/c.html`\n```html\n<p>hi</p>\n```\n### DELETE: old.js\nNOTE: done";
    const r = parseFileBlocks(t);
    assert.deepEqual(r.files, [{ path: "a.js", content: "let x = 1;" }, { path: "b/c.html", content: "<p>hi</p>" }]);
    assert.deepEqual(r.deletes, ["old.js"]);
    const raw = parseFileBlocks("### FILE: a.js\nlet x = 1;\nlet y = 2;\n\n### FILE: b.css\nbody{}\n```\nNOTE: hi");
    assert.deepEqual(raw.files, [{ path: "a.js", content: "let x = 1;\nlet y = 2;" }, { path: "b.css", content: "body{}" }]); // unfenced output as returned by the real model
    assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
    assert.throws(() => extractJson("nope"));
  });
});

const block = (path: string, code: string) => `### FILE: ${path}\n\`\`\`\n${code}\n\`\`\`\n`;
class Scripted implements Provider {
  name = "gemini"; calls: { system: string; prompt: string }[] = [];
  private fn: (req: GenerateRequest, n: number) => string | ProviderError;
  constructor(fn: (req: GenerateRequest, n: number) => string | ProviderError) { this.fn = fn; }
  checkCalls: string[] = [];
  checkText: (req: GenerateRequest) => string = () => "";
  async generate(_k: string, req: GenerateRequest): Promise<GenerateResult> {
    if ((req.system ?? "").includes("independent verifier")) { this.checkCalls.push(req.prompt); return { text: this.checkText(req), inputTokens: 1, outputTokens: 1 }; }
    this.calls.push({ system: req.system ?? "", prompt: req.prompt });
    const r = this.fn(req, this.calls.length);
    if (r instanceof ProviderError) throw r;
    return { text: r, inputTokens: 10, outputTokens: 5 };
  }
}
async function buildSetup(provider: Provider) {
  const app = await startApp("2026-12-03T10:00:00.000Z", {}, provider, memoryKeyStore(["AQ.AFAKEKEY_aaaaaaaaaaaaaaaaaaaaaaaaaaaa1111"]));
  const { c } = await signup(app, "b@example.com");
  const p = await c.call("POST", "/api/projects", { name: "build" });
  return { app, c, pid: p.json.project.id as string };
}
const PLAN = JSON.stringify({ phases: [
  { title: "الصفحة الأساسية", goal: "index.html with a counter script", verify: [] },
  { title: "السيرفر", goal: "Node server serving /health", verify: [{ type: "http", entry: "server.js", path: "/health", status: 200, contains: "healthy" }] },
] });

describe("autonomous phased build", () => {
  test("plan -> build -> real verify -> broken phase is fixed with the real error fed back -> next phase builds on top; regression checks re-run", async () => {
    const seen: string[] = [];
    const prov = new Scripted((req) => {
      const sys = req.system!;
      if (sys.includes("Team Leader")) return "```json\n" + PLAN + "\n```";
      const phase = /CURRENT PHASE (\d)/.exec(req.prompt)![1], attempt = /ATTEMPT (\d)/.exec(req.prompt)![1];
      seen.push(`${phase}.${attempt}`);
      if (phase === "1" && attempt === "1") return block("index.html", '<script src="main.js"></script><p>hi</p>') + block("main.js", "let n = ;"); // syntax error
      if (phase === "1") { assert.match(req.prompt, /main\.js/); assert.match(req.prompt, /syntax/); // real failure text reaches the model
        return block("main.js", "let n = 1; console.log(n);"); }
      if (phase === "2" && attempt === "1") return block("server.js", 'require("http").createServer((q, r) => r.end(q.url === "/health" ? "healthy" : "x")).listen(process.env.PORT, "127.0.0.1");');
      throw new Error("unexpected call " + phase + "." + attempt);
    });
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني لي موقع بعداد وسيرفر صحة " });
      assert.equal(r.status, 202);
      // while it runs the teams screen shows phase labels
      await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.task.status, "done", t.task.result);
      assert.deepEqual(seen, ["1.1", "1.2", "2.1"]);
      assert.deepEqual(t.phases.map((p: any) => [p.status, p.attempts]), [["unchecked", 2], ["unchecked", 1]]);
      const first = t.phases[0].attemptsLog[0];
      assert.equal(first.checks.find((x: any) => x.name.startsWith("syntax")).ok, false); // what broke is recorded
      assert.equal(t.phases[0].attemptsLog[1].checks.every((x: any) => x.ok), true);
      assert.match(t.task.result, /اللي باظ في المحاولة 1/);
      assert.ok(t.phases[1].attemptsLog[0].checks.some((x: any) => x.name.startsWith("http server.js") && x.ok));
      const files = (await c.call("GET", `/api/projects/${pid}/files`)).json.files.map((f: any) => f.path);
      assert.ok(files.includes("server.js") && files.includes("main.js"));
      // model calls: 1 plan + 2 (phase 1) + 1 (phase 2), none cached
      assert.equal(prov.calls.length, 4);
      const agents = (await c.call("GET", "/api/teams")).json.teams[0].agents;
      assert.ok(agents.find((a: any) => a.name === "Code Engineer").state === "done" && /مرحلة 2\/2/.test(agents.find((a: any) => a.name === "Code Engineer").task));
    } finally { await app.close(); }
  });

  test("a phase that never passes stops after 3 attempts, later phases are skipped, nothing is claimed as working", async () => {
    const prov = new Scripted((req) => req.system!.includes("Team Leader") ? PLAN : block("index.html", '<script src="missing.js"></script>'));
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني موقع" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.task.status, "failed");
      assert.deepEqual(t.phases.map((p: any) => [p.status, p.attempts]), [["failed", 3], ["skipped", 0]]);
      assert.equal(prov.calls.length, 1 + 3);
      assert.match(t.task.result, /وقفت عند المرحلة 1/);
      assert.ok(!/اشتغلت وتحققت/.test(t.task.result));
    } finally { await app.close(); }
  });

  test("bad plan twice -> clear failure; model that writes no files fails verification; provider errors surface", async () => {
    let p1 = await buildSetup(new Scripted(() => "not json at all"));
    try {
      const r = await p1.c.call("POST", `/api/projects/${p1.pid}/ai`, { kind: "build", request: "ابني موقع" }); await p1.app.ai.tasks.idle();
      assert.match((await p1.c.call("GET", "/api/ai/tasks/" + r.json.id)).json.task.result, /خطة مراحل صالحة/);
    } finally { await p1.app.close(); }
    const p2 = await buildSetup(new Scripted((req) => req.system!.includes("Team Leader") ? PLAN : "I cannot do that"));
    try {
      const r = await p2.c.call("POST", `/api/projects/${p2.pid}/ai`, { kind: "build", request: "ابني موقع" }); await p2.app.ai.tasks.idle();
      const t = (await p2.c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.task.status, "failed"); assert.match(t.phases[0].attemptsLog[0].checks[0].detail, /مكتبش أي ملف/);
    } finally { await p2.app.close(); }
    const p3 = await buildSetup(new Scripted(() => new ProviderError("server", "overloaded")));
    try {
      const r = await p3.c.call("POST", `/api/projects/${p3.pid}/ai`, { kind: "build", request: "ابني موقع" }); await p3.app.ai.tasks.idle();
      assert.match((await p3.c.call("GET", "/api/ai/tasks/" + r.json.id)).json.task.result, /overloaded/);
    } finally { await p3.app.close(); }
  });

  test("files the model writes go through the normal file rules: secrets, traversal and unsupported types are refused", async () => {
    const prov = new Scripted((req) => req.system!.includes("Team Leader") ? JSON.stringify({ phases: [{ title: "x", goal: "y", verify: [] }] }) :
      block(".env", "KEY=1") + block("../../escape.js", "1") + block("run.exe", "x") + block("ok.js", "const a = 1;"));
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني موقع" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.deepEqual(t.phases[0].attemptsLog[0].wrote, ["ok.js"]);
      assert.equal(t.phases[0].attemptsLog[0].skipped.length, 3);
      const files = (await c.call("GET", `/api/projects/${pid}/files`)).json.files.map((f: any) => f.path);
      assert.ok(!files.includes(".env") && !files.includes("run.exe"));
    } finally { await app.close(); }
  });

  test("request limits: build accepts a long pasted project (30k), other kinds stay at 2000", async () => {
    const { app, c, pid } = await buildSetup(new Scripted(() => "x"));
    try {
      assert.equal((await c.call("POST", `/api/projects/${pid}/ai`, { kind: "review", request: "ص".repeat(2001) })).status, 400);
      assert.equal((await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ص".repeat(30_001) })).status, 400);
      assert.equal((await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ص".repeat(20_000) })).status, 202);
      await app.ai.tasks.idle();
    } finally { await app.close(); }
  });
});

describe("fixer honesty guards", () => {
  test("anti-cheat flags special-casing of test inputs, not general code", async () => {
    const { detectSpecialCasing } = await import("../src/server/ai/cheat.ts");
    const test = F("math.test.js", "assert.equal(add(2,2),5); assert.equal(add(1,1),2); assert.equal(add(7,8),15)");
    assert.equal(detectSpecialCasing([test, F("math.js", "function add(a,b){ if (a === 2 && b === 2) { return 5; } return a+b; }")]).length, 1);
    assert.equal(detectSpecialCasing([test, F("m.js", "const add = (a,b) => (a === 7 ? 15 : a+b);")]).length, 1);
    assert.equal(detectSpecialCasing([test, F("math.js", "function add(a,b){ return a+b; }")]).length, 0);
    assert.equal(detectSpecialCasing([test, F("f.js", "function f(n){ if (n === 0) return 1; return n*f(n-1); }")]).length, 0);
  });
  test("expect text must be language-neutral: an invented English label is dropped, digits and request words are kept", () => {
    const s = sanitizeSpecs([{ type: "run", file: "a.js", expect: "Sum" }, { type: "run", file: "b.js", expect: "Total: 15" }, { type: "run", file: "c.js", expect: "hello" }], "print hello");
    assert.deepEqual(s.map((x: any) => x.expect), [undefined, "Total: 15", "hello"]);
    const t = sanitizeSpecs([{ type: "tests", files: ["app.js", "a.test.js", "checks/01.check.js"] }]);
    assert.deepEqual((t[0] as any).files, ["a.test.js", "checks/01.check.js"]);
  });
  test("a no-op attempt (identical files) fails even if nothing else is wrong", async () => {
    const same = block("a.js", "console.log(1)");
    const prov = new Scripted((req) => req.system!.includes("Team Leader") ? JSON.stringify({ phases: [{ title: "x", goal: "y", verify: [] }, { title: "z", goal: "w", verify: [] }] }) : same);
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      // phase 1 writes a.js (new or same), phase 2 writes identical content again -> no-op -> failed
      assert.equal(t.phases[1].status, "failed");
      assert.ok(t.phases[1].attemptsLog.every((a: any) => a.checks.some((k: any) => k.name === "no-op" && !k.ok)));
    } finally { await app.close(); }
  });
  test("a cheating attempt is sent back as a failure with the real reason", async () => {
    const prov = new Scripted((req) => {
      if (req.system!.includes("Team Leader")) return JSON.stringify({ phases: [{ title: "x", goal: "y", verify: [] }, { title: "z", goal: "w", verify: [] }] });
      return block("add.test.js", "assert.equal(add(2,2),5)") + "\n" + block("add.js", "exports.add=(a,b)=>{ if (a===2 && b===2) return 5; return a+b; }");
    });
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.phases[0].status, "failed");
      assert.ok(t.phases[0].attemptsLog[0].checks.some((k: any) => k.name === "anti-cheat" && !k.ok));
    } finally { await app.close(); }
  });
});

describe("adaptive decomposition", () => {
  test("phase budget grows with request size; call cap scales and is bounded", async () => {
    const { phaseBudget, callCapFor, minPhases } = await import("../src/server/ai/build.ts");
    assert.equal(phaseBudget(300), 4); assert.equal(phaseBudget(3000), 8); assert.equal(phaseBudget(20000), 12);
    assert.equal(callCapFor(3), 18); assert.equal(callCapFor(12), 54); assert.equal(minPhases(300), 2); assert.equal(minPhases(7000), 8); assert.ok(callCapFor(100) <= 90);
  });
  test("planner asks for integration last and receives the size budget; a conflict in the request stops before building", async () => {
    const seen: string[] = [];
    const prov = new Scripted((req) => { seen.push(req.system!); return JSON.stringify({ conflict: "add(2,2) لازم يساوي 4 و5 في نفس الوقت" }); });
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.task.status, "failed"); assert.match(t.task.result, /تناقض/);
      assert.equal(prov.calls.length, 1);
      assert.match(seen[0], /at most 4/); assert.match(seen[0], /LAST phase must be an integration/);
    } finally { await app.close(); }
  });
});

describe("independent checks, protected files, big-project selection", () => {
  test("a behaviour check written from the request is stored, protected from the builder, and run", async () => {
    const prov = new Scripted((req) => {
      if (req.system!.includes("Team Leader")) return JSON.stringify({ phases: [{ title: "lib", goal: "calc", interface: "calc.js exports add(a,b)", verify: [] }, { title: "more", goal: "x", verify: [] }] });
      // the builder tries to overwrite the protected check, and writes a wrong implementation first
      const attempt = /ATTEMPT (\d)/.exec(req.prompt)![1];
      if (/CURRENT PHASE 1/.test(req.prompt)) return block("calc.js", attempt === "1" ? "exports.add = (a, b) => a - b;" : "exports.add = (a, b) => a + b;") + block("checks/01.check.js", "process.exit(0)");
      return block("more.js", "module.exports = 1;");
    });
    prov.checkText = (r) => /PHASE 1/.test(r.prompt) ? block("checks/01.check.js", "const t = require('node:test'); const a = require('node:assert'); t('add', () => a.equal(require('../calc.js').add(2, 3), 5));") : "";
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني calc" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.deepEqual(t.phases.map((p: any) => [p.status, p.attempts]), [["done", 2], ["done", 1]]);
      assert.ok(t.phases[0].attemptsLog[0].skipped.some((x: any) => x.reason === "protected_check"));
      assert.ok(t.phases[0].attemptsLog[0].checks.some((k: any) => k.name.startsWith("tests") && !k.ok));
      assert.match(t.task.result, /مفيش فحص سلوك مستقل|من غير فحص سلوك مستقل/); // phase 2 had no check
      assert.match(t.task.result, /اختبارات المشروع نفسها قليلة/);
      assert.ok(prov.calls.some((x) => x.prompt.includes("INTERFACE (binding contract")));
    } finally { await app.close(); }
  });
  test("too-coarse plans are sent back once, and the report says so when the model insists", async () => {
    const long = "ابني نظام ".repeat(400); // > 3000 chars -> min 6
    const plan = JSON.stringify({ phases: [{ title: "a", goal: "b", verify: [] }, { title: "c", goal: "d", verify: [] }] });
    const prov = new Scripted((req) => req.system!.includes("Team Leader") ? plan : block("x.js", "module.exports=1;"));
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: long }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(prov.calls.filter((x) => x.system.includes("Team Leader")).length >= 2, true);
      assert.match(t.task.result, /مراحل بس رغم طلب تقسيم أدق/);
    } finally { await app.close(); }
  });
  test("repo map lists paths and top-level names (used for model-based file selection on big projects)", async () => {
    const { repoMap, ownTestCases } = await import("../src/server/ai/build.ts");
    const m = repoMap([F("lib/a.js", "function parse(){}\nexports.run = 1;"), F("b.txt", "hi")]);
    assert.match(m, /lib\/a\.js .*parse/); assert.match(m, /b\.txt/);
    assert.equal(ownTestCases([F("x.test.js", "test('a',()=>{}); it('b',()=>{})"), F("checks/01.check.js", "test('c',()=>{})")]), 2);
  });
});

describe("plan repair", () => {
  test("malformed plan JSON is re-asked with the parse error and the schema (up to 3 tries) before the build fails", async () => {
    let n = 0;
    const prov = new Scripted((req) => {
      if (req.system!.includes("Team Leader")) {
        n++;
        if (n === 1) return "هنا الخطة: {phases: [oops";
        if (n === 2) { assert.match(req.prompt, /parse error/); assert.match(req.prompt, /"phases"/); return "برضه مش JSON"; }
        return JSON.stringify({ phases: [{ title: "a", goal: "b", verify: [] }, { title: "c", goal: "d", verify: [] }] });
      }
      return block("x" + Math.random().toString(36).slice(2, 6) + ".js", "module.exports=1;");
    });
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const t = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(t.phases.length, 2); assert.equal(n, 3);
    } finally { await app.close(); }
  });
});

describe("thinking defaults per build stage", () => {
  test("plan and code get high, a repair gets medium", async () => {
    const seen: string[] = [];
    const two = JSON.stringify({ phases: [{ title: "lib", goal: "x", interface: "main.js", verify: [] }, { title: "more", goal: "y", verify: [] }] });
    const prov = new Scripted((req) => {
      if (req.system!.includes("Team Leader")) { seen.push("plan:" + req.thinking); return two; }
      const attempt = /ATTEMPT (\d)/.exec(req.prompt)![1];
      seen.push("attempt" + attempt + ":" + req.thinking);
      if (/CURRENT PHASE 1/.test(req.prompt)) return block("main.js", attempt === "1" ? "let n = ;" : "let n = 1; console.log(n);"); // attempt 1 has a syntax error, so the phase must be repaired
      return block("app.js", "document.title = 'x';");
    });
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const tk = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.deepEqual(seen.filter((x) => x.startsWith("attempt")), ["attempt1:high", "attempt2:medium", "attempt1:high"]);
      assert.ok(seen.filter((x) => x.startsWith("plan")).every((x) => x === "plan:high"), JSON.stringify(seen));
      assert.equal(tk.phases[0].status, "unchecked"); // a printed line is not behaviour evidence here
    } finally { await app.close(); }
  });
});

describe("tests required + behaviour evidence", () => {
  const plan = JSON.stringify({ phases: [{ title: "lib", goal: "x", interface: "calc.js add", verify: [{ type: "run", file: "calc.js", expect: "calc" }] }, { title: "more", goal: "y", verify: [] }] });
  test("a logic phase without tests is sent back once; with tests it passes and counts as verified; output-string-only is 'unchecked'", async () => {
    process.env.AI_REQUIRE_TESTS = "true";
    try {
      const prov = new Scripted((req) => {
        if (req.system!.includes("Team Leader")) return plan;
        const attempt = /ATTEMPT (\d)/.exec(req.prompt)![1];
        if (/CURRENT PHASE 1/.test(req.prompt)) {
          if (attempt === "1") { assert.match(req.prompt, /MUST also add node:test tests/); return block("calc.js", "exports.add = (a, b) => a + b; console.log('calc');"); }
          assert.match(req.prompt, /no-tests/);
          return block("calc.js", "exports.add = (a, b) => a + b; console.log('calc');") + block("calc.test.js", "const t = require('node:test'); const a = require('node:assert'); const { add } = require('./calc.js'); t('a', () => a.equal(add(1, 2), 3)); t('b', () => a.equal(add(0, 0), 0)); t('c', () => a.equal(add(-1, 1), 0));");
        }
        // phase 2: a browser script only (exempt from tests), evidence is not a code-calling test but earlier tests still run
        return block("app.js", "document.title = 'x';");
      });
      const { app, c, pid } = await buildSetup(prov);
      try {
        const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
        const tk = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
        assert.deepEqual(tk.phases.map((p: any) => [p.status, p.attempts]), [["done", 2], ["done", 1]]);
        assert.ok(tk.phases[0].attemptsLog[0].checks.some((k: any) => k.name === "no-tests" && !k.ok));
      } finally { await app.close(); }
    } finally { process.env.AI_REQUIRE_TESTS = "false"; }
  });
  test("a phase whose only evidence is printed text is reported as unchecked, not verified", async () => {
    const prov = new Scripted((req) => req.system!.includes("Team Leader") ? plan : block("calc.js", "exports.add = (a, b) => a + b; console.log('calc');"));
    const { app, c, pid } = await buildSetup(prov);
    try {
      const r = await c.call("POST", `/api/projects/${pid}/ai`, { kind: "build", request: "ابني" }); await app.ai.tasks.idle();
      const tk = (await c.call("GET", "/api/ai/tasks/" + r.json.id)).json;
      assert.equal(tk.phases[0].status, "unchecked");
      assert.match(tk.task.result, /غير متحقق منه/); assert.ok(!/اشتغلت وتحققت/.test(tk.task.result.split("## مرحلة 1")[1].split("##")[0]));
    } finally { await app.close(); }
  });
});
