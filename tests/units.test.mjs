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
