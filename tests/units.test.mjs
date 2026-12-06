// Pure rules of meshal-team: board, router, quality gate, completion scan.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { project } from "./helpers.mjs";
import * as B from "../plugins/meshal-team/lib/board.mjs";
import * as R from "../plugins/meshal-team/lib/router.mjs";
import * as G from "../plugins/meshal-team/lib/gate.mjs";
import { scan } from "../plugins/meshal-team/lib/scan.mjs";
import { sameWork, dependentsOf } from "../plugins/meshal-team/lib/run.mjs";
import { DEFAULTS, MODES } from "../plugins/meshal-team/lib/config.mjs";

const cfg = (mode = "adaptive", agents = {}) => ({ ...DEFAULTS, mode, limits: MODES[mode], agents: { claude: { ...DEFAULTS.agents.claude, ...agents.claude }, codex: { ...DEFAULTS.agents.codex, ...agents.codex } } });

test("board: cycles and unknown deps refused; overlapping files never run together; critical path first", () => {
  const t = (id, deps = [], files = ["src/" + id], weight = 1) => ({ id, deps, files, weight, status: "todo" });
  assert.match(B.validate([t("a", ["b"]), t("b", ["a"])]).join(), /cycle/);
  assert.match(B.validate([t("a", ["zz"])]).join(), /unknown zz/);
  assert.equal(B.overlap({ files: ["src/app"] }, { files: ["src/app/page.tsx"] }), true);
  assert.equal(B.overlap({ files: ["src/a.js"] }, { files: ["src/b.js"] }), false);
  assert.equal(B.overlap({ files: [] }, { files: ["x"] }), true, "a task with no declared files runs alone");
  const all = [t("x", [], ["x"], 1), t("a", [], ["a"], 1), t("b", ["a"], ["b"], 5)];
  assert.equal(B.ready(all)[0].id, "a", "the task that unblocks the longest chain goes first");
  assert.deepEqual(B.criticalPath(all).path, ["a", "b"]);
});

test("router: no built-in favourite; it follows measured outcomes per task kind; plans and approvals respected", () => {
  const avail = { claude: { ok: true }, codex: { ok: true } };
  const c = cfg();
  const empty = R.perf([]);
  const s0 = ["claude", "codex"].map((a) => R.choose({ kind: "ui", owner: null }, c, { table: empty, avail: { [a]: { ok: true } } }).score);
  assert.equal(s0[0], s0[1], "same neutral prior for both agents");
  const runs = [];
  for (let i = 0; i < 4; i++) {
    runs.push({ type: "outcome", agent: "codex", taskKind: "ui", firstTryPass: true, minutes: 5, tokens: 1000 });
    runs.push({ type: "outcome", agent: "claude", taskKind: "ui", firstTryPass: false, minutes: 9, tokens: 1000 });
    runs.push({ type: "outcome", agent: "claude", taskKind: "bugfix", firstTryPass: true, minutes: 4, tokens: 1000 });
    runs.push({ type: "outcome", agent: "codex", taskKind: "bugfix", firstTryPass: false, minutes: 8, tokens: 1000 });
  }
  const table = R.perf(runs);
  assert.equal(R.choose({ kind: "ui" }, c, { table, avail }).agent, "codex");
  assert.equal(R.choose({ kind: "bugfix" }, c, { table, avail }).agent, "claude");
  const probe = { claude: { installed: true, signedIn: "unknown" }, codex: { installed: true, signedIn: "api-key" } };
  assert.match(R.availability(cfg("adaptive", { codex: { plan: "api" } }), probe, {}).codex.why, /not approved/);
  assert.match(R.availability(cfg(), probe, {}).codex.why, /API key/);
  assert.match(R.availability(cfg(), probe, { cooldown: { claude: new Date(Date.now() + 6e4).toISOString() } }).claude.why, /cooling down/);
  const one = { claude: { ok: true }, codex: { ok: false, why: "x" } };
  assert.match(R.collaboration({ risk: "critical" }, c, one, "claude").mode, /single/);
  assert.equal(R.collaboration({ risk: "high" }, c, avail, "claude").reviewer, "codex");
  assert.equal(R.collaboration({ risk: "low" }, c, avail, "claude").reviewer, null);
  assert.equal(R.collaboration({ risk: "low" }, cfg("max-quality"), avail, "codex").reviewer, "claude");
});

test("quality gate: evidence only; a secret is a blocker; unmeasured categories are listed, not scored", () => {
  const p = project("gate");
  fs.writeFileSync(path.join(p.dir, "package.json"), JSON.stringify({ scripts: { test: "node -e \"process.exit(0)\"" } }));
  p.git("add", "."); p.git("commit", "-q", "-m", "pkg");
  const base = p.git("rev-parse", "HEAD").stdout.trim();
  const key = ["AKIA", "IOSFODNN7", "EXAMPLE"].join(""); // built at runtime
  fs.mkdirSync(path.join(p.dir, "src"));
  fs.writeFileSync(path.join(p.dir, "src", "pay.jsx"), `const k = "${key}";\nexport const B = () => <button onClick={() => {}}>Pay</button>;\n`);
  const g = G.evaluate({ cwd: p.dir, base, task: { kind: "ui" }, cfg: cfg() });
  assert.equal(g.status, "fail");
  assert.ok(g.blockers.some((b) => /secret/.test(b)));
  assert.ok(g.findings.some((f) => /dead-button/.test(f.issue)));
  assert.ok(g.notMeasured.includes("design") && g.notMeasured.includes("docs"));
  assert.equal(g.checks.test.result, "pass");
  // clean change, tests pass, no review: accepted but "done-untested" for UI without a design check
  fs.writeFileSync(path.join(p.dir, "src", "pay.jsx"), `export const B = ({ onPay }) => <button onClick={onPay}>Pay</button>;\n`);
  const ok = G.evaluate({ cwd: p.dir, base, task: { kind: "ui" }, cfg: cfg() });
  assert.equal(ok.status, "done-untested");
  assert.ok(ok.missing.some((m) => /design/.test(m)));
  // an unmet core acceptance criterion from the review is a blocker
  const rv = G.evaluate({ cwd: p.dir, base, task: { kind: "feature" }, cfg: cfg(), review: { findings: [], accept: [{ criterion: "pays with Stripe", met: false }] } });
  assert.ok(rv.blockers.some((b) => /core requirement not met/.test(b)));
});

test("code secret scan: real literals flagged, ordinary code and lock files not", () => {
  const lit = ["sk", "live", "51HxQ2aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789"].join("_");
  assert.ok(G.codeSecrets({ file: "a.js", text: `const stripeKey = "${lit}";` }).length);
  assert.ok(G.codeSecrets({ file: "a.js", text: `const password = "hunter2hunter2";` }).length);
  assert.deepEqual(G.codeSecrets({ file: "a.js", text: "const token = req.headers.authorization;" }), []);
  assert.deepEqual(G.codeSecrets({ file: "a.js", text: "const maxTokensPerTask = 2_000_000;" }), []);
  assert.deepEqual(G.codeSecrets({ file: "a.js", text: 'const apiKey = process.env.API_KEY ?? "";' }), []);
  assert.deepEqual(G.codeSecrets({ file: "package-lock.json", text: '"integrity": "sha512-Zq0aB3c9dEfGhIjKlMnOpQrStUvWxYz0123456789abcdEFGH=="' }), []);
});

test("completion scan finds unfinished work, skips tests and dependencies", () => {
  const p = project("scan");
  fs.mkdirSync(path.join(p.dir, "src")); fs.mkdirSync(path.join(p.dir, "tests"));
  fs.writeFileSync(path.join(p.dir, "src", "a.tsx"), `const mockData = [1];\n<a href="#">x</a>\nthrow new Error("Not implemented");\n<p>Coming soon</p>\n`);
  fs.writeFileSync(path.join(p.dir, "tests", "a.test.ts"), `const mockData = 1; // TODO\n`);
  const kinds = scan(p.dir).map((f) => f.kind).sort();
  assert.deepEqual(kinds, ["dead-link", "mock-data", "not-implemented", "placeholder-text"]);
});

test("prerequisites: two parallel tasks asking for the same fix share one task (real run, 2026-12-05)", () => {
  const open = [{ id: "p1", title: "Fix npm test script so node --test finds test files on Node 22", files: ["package.json"] }];
  assert.equal(sameWork(open, { title: "Fix npm test script so node --test finds the test files" })?.id, "p1");
  assert.equal(sameWork(open, { title: "Update test runner config", files: ["package.json"] })?.id, "p1");
  assert.equal(sameWork(open, { title: "Add regional tax table", files: ["src/tax.js"] }), null);
});

test("prerequisites never form a cycle: a task is not reused as its own prerequisite (real run, 2026-12-05)", () => {
  const tasks = [{ id: "a", deps: [] }, { id: "b", deps: ["a"] }, { id: "c", deps: ["b"] }, { id: "d", deps: [] }];
  assert.deepEqual([...dependentsOf(tasks, "a")].sort(), ["a", "b", "c"]);
  const pre = { id: "p", title: "Fix npm test discovery", files: ["package.json"], prereq: true, deps: [] };
  const all = [pre, { id: "x", deps: ["p"] }];
  const after = dependentsOf(all, "p");
  assert.equal(sameWork(all.filter((t) => t.prereq && !after.has(t.id)), { title: "Fix npm test discovery" }), null);
});

test("gate: a criterion the read-only reviewer could not run (met: null) is noted, not a blocker (real run, 2026-12-06)", (t) => {
  const p = project("gnull");
  const g = G.evaluate({ cwd: p.dir, base: "HEAD", task: { id: "T", title: "x", kind: "feature", accept: ["npm test passes"] }, cfg: DEFAULTS,
    review: { agent: "claude", findings: [], accept: [{ criterion: "npm test passes", met: null, evidence: "could not run npm test read-only" }] }, checks: {} });
  assert.equal(g.blockers.length, 0);
  assert.ok(g.missing.some((m) => /could only check by running it/.test(m)));
});

test("routing modes: single for simple work, agent+reviewer for sensitive, deep only for complex and high risk", () => {
  const cfg = { ...DEFAULTS, mode: "adaptive", limits: MODES.adaptive };
  const both = { claude: { ok: true }, codex: { ok: true } };
  const mode = (t, avail = both, c = cfg) => R.collaboration({ kind: "feature", risk: "normal", weight: 1, files: ["src/a.js"], ...t }, c, avail, "claude");
  assert.equal(mode({ title: "Rename a helper" }).mode, "single");
  assert.equal(mode({ title: "Apply discount codes to the subtotal" }).mode, "agent+reviewer");       // money: sensitive
  assert.equal(mode({ title: "Login form", risk: "normal" }).rounds, 1);
  assert.equal(mode({ title: "Refactor storage", weight: 3 }).mode, "agent+reviewer");               // complex, not sensitive
  assert.equal(mode({ title: "Checkout and payment flow", weight: 3 }).mode, "deep-collaboration");   // complex and sensitive
  assert.equal(mode({ title: "Anything", risk: "critical" }).mode, "deep-collaboration");
  assert.equal(mode({ title: "Apply discount codes" }, { claude: { ok: true }, codex: { ok: false } }).mode, "single (the other agent is unavailable)");
  const eco = { ...cfg, mode: "economy", limits: MODES.economy };
  assert.equal(mode({ title: "Rename a helper", risk: "high" }, both, eco).mode, "agent+reviewer");  // quality is not traded for savings
  assert.equal(mode({ title: "Rename a helper" }, both, eco).mode, "single");
});

test("router learns per task kind and size; falls back to the kind, then overall, while data is thin", () => {
  const out = (agent, size, firstTryPass) => ({ type: "outcome", agent, taskKind: "feature", taskSize: size, firstTryPass, final: "done", attempts: 1, minutes: 2, tokens: 1000 });
  // codex is better on complex feature work, claude on simple feature work (made-up records, not a real comparison)
  const runs = [out("codex", "complex", true), out("codex", "complex", true), out("claude", "complex", false), out("claude", "complex", false),
    out("claude", "simple", true), out("claude", "simple", true), out("codex", "simple", false), out("codex", "simple", false)];
  const table = R.perf(runs), avail = { claude: { ok: true }, codex: { ok: true } };
  const cfg = { ...DEFAULTS, mode: "adaptive", limits: { ...MODES.adaptive, explore: false } };
  assert.equal(R.choose({ kind: "feature", weight: 3, files: ["a"] }, cfg, { table, avail }).agent, "codex");
  assert.equal(R.choose({ kind: "feature", weight: 1, files: ["a"] }, cfg, { table, avail }).agent, "claude");
  assert.match(R.choose({ kind: "feature", weight: 2, files: ["a", "b", "c"] }, cfg, { table, avail }).reasons[0], /feature;/); // medium: no data, uses the kind
});

test("gate: unverified criteria are never passed; sensitive work needs a review confirming every criterion", () => {
  const p = project("gsens");
  const ok = { test: { result: "pass", command: "npm test", tail: "" } };
  const ev = (task, review) => G.evaluate({ cwd: p.dir, base: "HEAD", task: { id: "T", kind: "feature", ...task }, cfg: DEFAULTS, review, checks: ok });
  const money = { title: "Apply discount codes", accept: ["percentage codes reduce the subtotal", "expired codes are refused"] };
  assert.equal(ev(money, null).status, "done-untested");                                    // money, no review: not done
  assert.ok(ev(money, null).missing.some((m) => /without an independent review/.test(m)));
  const partial = { agent: "codex", findings: [], accept: [{ criterion: "percentage codes reduce the subtotal", met: true }] };
  assert.equal(ev(money, partial).status, "done-untested");                                 // one criterion unconfirmed
  const full = { agent: "codex", findings: [], accept: [{ criterion: "Percentage codes reduce the subtotal.", met: true }, { criterion: "expired codes are refused", met: true }] };
  assert.equal(ev(money, full).status, "done");
  assert.equal(ev({ title: "Rename a helper", accept: ["helper renamed"] }, null).status, "done"); // ordinary work: tests are the evidence
  const unrun = { agent: "codex", findings: [], accept: [{ criterion: "helper renamed", met: null }] };
  assert.equal(ev({ title: "Rename a helper", accept: ["helper renamed"] }, unrun).status, "done-untested");
});

test("Windows: npm .cmd shims are started through node directly (no shell); .exe as is; elsewhere unchanged", async () => {
  const { resolveBin } = await import("../plugins/meshal-team/lib/spawnbin.mjs");
  const files = {
    "C:\\npm\\codex.cmd": '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n',
    "C:\\Users\\o\\.local\\bin\\claude.exe": "",
  };
  const opt = { platform: "win32", env: { PATH: "C:\\Users\\o\\.local\\bin;C:\\npm", PATHEXT: ".COM;.EXE;.BAT;.CMD" }, exists: (f) => f in files, read: (f) => files[f] };
  const cx = resolveBin("codex", opt);
  assert.equal(cx.cmd, process.execPath);
  assert.deepEqual(cx.pre, ["C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js"]);
  assert.equal(cx.shell, undefined);
  assert.deepEqual(resolveBin("claude", opt), { cmd: "C:\\Users\\o\\.local\\bin\\claude.exe", pre: [] });
  assert.deepEqual(resolveBin("codex", { platform: "linux" }), { cmd: "codex", pre: [] });
  // the test fixtures' own Windows shims (path without extension, "%~dp0\" form)
  const fx = { "C:\\m\\tests\\fixtures\\fake-claude.cmd": '@ECHO off\r\nnode "%~dp0\\fake-claude.mjs" %*\r\n' };
  const f = resolveBin("C:\\m\\tests\\fixtures\\fake-claude", { platform: "win32", env: { PATHEXT: ".EXE;.CMD" }, exists: (x) => x in fx, read: (x) => fx[x] });
  assert.deepEqual(f.pre, ["C:\\m\\tests\\fixtures\\fake-claude.mjs"]);
  // full npm shim (mentions node.exe first) and a shim for a package that ships a native program
  const sh = {
    "C:\\npm\\codex.cmd": '@IF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe") ELSE (SET "_prog=node")\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n',
    "C:\\npm\\claude.cmd": '@ECHO off\r\nSET dp0=%~dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n',
  };
  const o2 = { platform: "win32", env: { PATH: "C:\\npm", PATHEXT: ".EXE;.CMD" }, exists: (x) => x in sh, read: (x) => sh[x] };
  assert.deepEqual(resolveBin("codex", o2).pre, ["C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js"]);
  assert.deepEqual(resolveBin("claude", o2), { cmd: "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe", pre: [] });
});

test("report: an empty board is not ready and says why", async () => {
  const B = await import("../plugins/meshal-team/lib/board.mjs");
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-empty-"));
  const r = B.report(d);
  assert.equal(r.ready, false);
  assert.match(r.why.join(), /no tasks yet/);
});
