// meshal-team coordination logic, with stand-in CLIs (tests/fixtures/fake-*) that speak the real output formats.
// These prove MESHAL's own rules (planning intake, parallelism, file claims, review loop, quality gate, recovery,
// stop/resume, usage ledger). They are NOT tests of Claude or Codex themselves.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { project, cli, events, cleanEnv, GUARD, hook, TEAM_CLI, LIB } from "./helpers.mjs";

const FIX = path.join(LIB, "tests", "fixtures");
function teamProject(name) {
  const p = project(name);
  fs.writeFileSync(path.join(p.dir, "package.json"), JSON.stringify({ name, private: true, scripts: { test: "node test.js" } }, null, 2));
  fs.writeFileSync(path.join(p.dir, "test.js"), `const fs = require("fs"), path = require("path");
const dir = path.join(__dirname, "src"); let bad = 0;
for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const v = require(path.join(dir, f)); if (String(v).includes("BROKEN")) { console.error("FAIL", f); bad++; } }
if (bad) process.exit(1); console.log("tests pass");\n`);
  fs.writeFileSync(path.join(p.dir, ".gitignore"), "node_modules\n.project-memory/.local/\n");
  p.git("add", "."); p.git("commit", "-q", "-m", "app");
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-fake-"));
  const env = (scenario = "happy", extra = {}) => ({ MESHAL_CLAUDE_BIN: path.join(FIX, "fake-claude"), MESHAL_CODEX_BIN: path.join(FIX, "fake-codex"), FAKE_STATE: state, FAKE_SCENARIO: scenario, ...extra });
  const team = (args, scenario, extra) => cli(TEAM_CLI, args, { cwd: p.dir, home: p.home, env: env(scenario, extra) });
  const calls = () => fs.existsSync(path.join(state, "calls.jsonl")) ? fs.readFileSync(path.join(state, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const tasks = () => { const m = new Map(); for (const e of events(p.dir)) { if (e.type === "task") m.set(e.id, { ...e }); if (e.type === "update" && m.has(e.id)) Object.assign(m.get(e.id), e.fields); } return [...m.values()]; };
  return { ...p, team, calls, tasks, state };
}

test("plan → parallel build on separate files → cross review → gate → merge to the integration branch only", () => {
  const p = teamProject("happy");
  const mainBefore = p.git("rev-parse", "main").stdout.trim();
  const r = p.team(["start", "Build modules A, B and C"]);
  assert.equal(r.code, 0, r.out + r.err);
  const ts = p.tasks();
  const code = ts.filter((t) => t.kind !== "research");
  assert.equal(code.length, 3);
  for (const t of code) assert.equal(t.status, "done", `${t.title}: ${t.status} ${t.blocked || ""}`);
  // the plan's owner question becomes a needs-owner task, never guessed
  assert.ok(ts.some((t) => t.status === "needs-owner" && /payment provider/.test(t.title)));
  const calls = p.calls();
  const builds = calls.filter((c) => c.role === "build");
  // both agents built something (Parallel Team)
  assert.deepEqual([...new Set(builds.map((c) => c.agent))].sort(), ["claude", "codex"]);
  // review where it pays, not everywhere: the high-risk task is reviewed by the other agent (Agent + Reviewer);
  // the simple normal and low-risk tasks are built by one agent and judged by the gate (Single Agent)
  for (const b of builds) {
    const t = code.find((x) => x.id === b.task);
    const rv = calls.find((c) => c.role === "review" && c.task === b.task);
    if (t.risk === "high") assert.ok(rv && rv.agent !== b.agent, `task ${b.task} reviewed by the other agent`);
    else assert.equal(rv, undefined, `task ${b.task} (${t.risk}, simple) needs no cross review`);
  }
  // A and B (no shared files, no dependency) ran at the same time; C waited for A
  const [a, b] = ["Module A", "Module B"].map((t) => builds.find((c) => c.task === code.find((x) => x.title === t).id));
  assert.ok(a.start < b.end && b.start < a.end, "A and B overlapped");
  const c = builds.find((x) => x.task === code.find((t) => t.title === "Module C uses A").id);
  assert.ok(c.start >= Math.min(a.end, b.end), "C started after its dependency");
  // workers are marked, reviewers are read-only
  assert.ok(calls.every((x) => x.worker === "1"));
  for (const rv of calls.filter((x) => x.role === "review")) assert.ok(rv.args.includes("read-only") || rv.args.includes("--disallowedTools"));
  // the owner's branch is untouched; work sits on the integration branch
  assert.equal(p.git("rev-parse", "main").stdout.trim(), mainBefore);
  const integ = p.git("branch", "--list", "meshal/integration-*").stdout.trim().replace(/^[*+ ]+/, "");
  assert.ok(integ);
  const files = p.git("ls-tree", "-r", "--name-only", integ).stdout;
  for (const f of ["src/a.js", "src/b.js", "src/c.js"]) assert.match(files, new RegExp(f));
  assert.equal(p.git("worktree", "list").stdout.trim().split("\n").length, 2, "task worktrees cleaned up; integration kept");
  // memory: identity of who did what, tests recorded, decisions kept
  const ev = events(p.dir);
  assert.ok(ev.some((e) => e.type === "test" && e.result === "pass" && e.agent));
  assert.ok(ev.some((e) => e.type === "decision" && /CommonJS/.test(e.title) && ["claude", "codex"].includes(e.agent)));
  assert.match(fs.readFileSync(path.join(p.dir, ".project-memory", "HANDOFF.md"), "utf8"), /integration-/);
  // usage ledger: tokens from both CLIs, cost only where the CLI reports one (and labelled an estimate)
  const u = p.team(["usage"]);
  assert.match(u.out, /claude .*jobs/); assert.match(u.out, /codex .*jobs/);
  assert.match(u.out, /list-price ESTIMATE/); assert.match(u.out, /not reported by Codex/);
});

test("a bug caught by the tests is fixed in a second attempt and recorded", () => {
  const p = teamProject("heal");
  p.team(["add", "Module A", "--files", "src/a.js", "--accept", "A exports ok"]);
  const r = p.team(["start", "--only", "claude"], "bug-first");
  assert.equal(r.code, 0, r.out + r.err);
  const [t] = p.tasks();
  assert.equal(t.status, "done");
  const builds = p.calls().filter((c) => c.role === "build");
  assert.equal(builds.length, 2);
  assert.ok(builds[1].fix, "second attempt received the verified findings");
  assert.match(r.out, /gate .*#1 .*fail/);
  const ev = events(p.dir);
  assert.ok(ev.some((e) => e.type === "bug" && e.status === "fixed"));
  const outcome = fs.readdirSync(path.join(p.dir, ".project-memory", "team", "runs")).flatMap((f) => fs.readFileSync(path.join(p.dir, ".project-memory", "team", "runs", f), "utf8").trim().split("\n").map((l) => JSON.parse(l))).find((x) => x.type === "outcome");
  assert.ok(outcome, r.out); assert.equal(outcome.firstTryPass, false); assert.equal(outcome.attempts, 2);
});

test("a review finding blocks acceptance until fixed (cross-model review rounds)", () => {
  const p = teamProject("review");
  p.team(["add", "Login handler", "--files", "src/a.js", "--risk", "high", "--owner", "claude"]);
  const r = p.team(["start"], "review-finds");
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(p.tasks()[0].status, "done");
  const calls = p.calls();
  assert.equal(calls.filter((c) => c.role === "review").length, 2);
  assert.ok(calls.filter((c) => c.role === "build").some((c) => c.fix));
});

test("Codex hits its usage limit: Claude continues the same task from its worktree", () => {
  const p = teamProject("limit");
  p.team(["add", "Module A", "--files", "src/a.js", "--owner", "codex", "--risk", "high"]);
  const r = p.team(["start"], "codex-limit");
  assert.equal(r.code, 0, r.out + r.err);
  const [t] = p.tasks();
  assert.equal(t.status, "done-untested", "no reviewer left, so not independently verified"); // tests passed, review missing
  const calls = p.calls();
  assert.equal(calls[0].agent, "codex");
  assert.ok(calls.some((c) => c.agent === "claude" && c.recovery));
  const rt = JSON.parse(fs.readFileSync(path.join(p.dir, ".git", "meshal-team", "state.json"), "utf8"));
  assert.ok(Date.parse(rt.cooldown.codex) > Date.now());
  assert.match(p.team(["status"]).out, /codex\s+usage limit: cooling down/);
});

test("stop denies every agent tool call (owner may still check status), resume clears it", () => {
  const p = teamProject("stop");
  p.team(["stop", "testing"]);
  const deny = hook(GUARD, { tool_name: "Bash", tool_input: { command: "npm test" }, cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(deny.code, 2);
  const owner = hook(GUARD, { tool_name: "Bash", tool_input: { command: "node team.mjs status" }, cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(owner.code, 0);
  const worker = hook(GUARD, { tool_name: "Bash", tool_input: { command: "node team.mjs resume" }, cwd: p.dir }, { cwd: p.dir, home: p.home, env: { MESHAL_WORKER: "1" } });
  assert.equal(worker.code, 2);
  assert.notEqual(p.team(["start"]).code, 0);
  p.team(["resume"]);
  assert.equal(hook(GUARD, { tool_name: "Bash", tool_input: { command: "npm test" }, cwd: p.dir }, { cwd: p.dir, home: p.home }).code, 0);
});

test("switching an agent to a paid API needs the owner (ask in Claude, deny for workers and Codex)", () => {
  const p = teamProject("api");
  const c = hook(GUARD, { tool_name: "Bash", tool_input: { command: "node team.mjs agent codex --plan api --approve-api" }, cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(c.json.hookSpecificOutput.permissionDecision, "ask");
  const x = hook(GUARD, { tool_name: "Bash", tool_input: { command: "meshal agent claude --approve-api" }, cwd: p.dir, turn_id: "t" }, { cwd: p.dir, home: p.home });
  assert.equal(x.json.hookSpecificOutput.permissionDecision, "deny");
  // without approval, an api plan makes the agent unavailable
  p.team(["agent", "codex", "--plan", "api"]);
  assert.match(p.team(["status"]).out, /codex\s+paid API not approved/);
});

test("a worker blocked by a change outside its files gets a prerequisite task and then finishes", () => {
  const p = teamProject("unblock");
  p.team(["add", "Module B", "--files", "src/b.js"]);
  const r = p.team(["start", "--only", "claude"], "needs-task");
  assert.equal(r.code, 0, r.out + r.err);
  const ts = p.tasks();
  const pre = ts.find((t) => t.title === "Add src/config.js"), b = ts.find((t) => t.title === "Module B");
  assert.equal(pre.status, "done"); assert.equal(b.status, "done");
  assert.ok(b.deps.includes(pre.id));
  const integ = p.git("branch", "--list", "meshal/integration-*").stdout.trim().replace(/^[*+ ]+/, "");
  assert.match(p.git("ls-tree", "-r", "--name-only", integ).stdout, /src\/b\.js[\s\S]*src\/config\.js|src\/config\.js[\s\S]*src\/b\.js/);
});

test("a worker's owner question: recorded, one pushback with a reversible default, stops only if asked again (real run, 2026-12-05)", () => {
  const p = teamProject("askowner");
  p.team(["add", "Module B", "--files", "src/b.js"]);
  p.team(["add", "Module C", "--files", "src/c.js"]);
  const r = p.team(["start", "--only", "claude"], "asks-owner");
  assert.equal(r.code, 0, r.out + r.err);
  const ts = p.tasks();
  const b = ts.find((x) => x.title === "Module B"), c = ts.find((x) => x.title === "Module C");
  assert.equal(c.status, "done", r.out);           // asked once, then finished with a default
  assert.equal(b.status, "needs-owner", r.out);    // asked again (credentials): stops for the owner
  const asked = ts.filter((x) => x.status === "needs-owner" && x.title.startsWith("Owner decision: ")).map((x) => x.title);
  assert.ok(asked.some((x) => /VAT rate/.test(x)), asked.join("\n"));
  assert.ok(asked.some((x) => /payment provider API key/.test(x)), asked.join("\n"));
  assert.equal(asked.filter((x) => /API key/.test(x)).length, 1); // not recorded twice
  const pr = p.team(["progress"]).out;
  assert.match(pr, /Decisions:\s+2 waiting for you/);
  assert.match(pr, /Readiness:\s+not ready: .*business decision\(s\) waiting for you/);
});

test("Claude's real 5-hour-limit message: recognised, cooldown until the stated reset, Codex plans and builds instead (real run, 2026-12-05)", () => {
  const p = teamProject("claudelimit");
  const r = p.team(["start", "Build modules"], "claude-limit");
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /planning with codex/, r.out);
  const calls = p.calls();
  assert.ok(calls.some((c) => c.agent === "codex" && c.role === "plan"));
  assert.ok(!calls.some((c) => c.agent === "claude" && c.role === "build"), "no retries against a limit");
  const rt = JSON.parse(fs.readFileSync(path.join(p.dir, ".git", "meshal-team", "state.json"), "utf8"));
  const until = new Date(rt.cooldown.claude);
  assert.equal(`${until.getUTCHours()}:${until.getUTCMinutes()}`, "21:10");
  assert.ok(p.tasks().filter((t) => t.status === "done" || t.status === "done-untested").length >= 1, r.out);
});

test("progress separates engineering, tested, reviewed, owner decisions and readiness", () => {
  const p = teamProject("report");
  p.team(["add", "Module A", "--files", "src/a.js", "--risk", "high"]);
  p.team(["add", "Module B", "--files", "src/b.js"]);
  const r = p.team(["start"], "happy");
  assert.equal(r.code, 0, r.out + r.err);
  const out = p.team(["progress"]).out;
  assert.match(out, /Engineering:\s+2\/2 task\(s\) built/);
  assert.match(out, /Tested:\s+2\/2/);
  assert.match(out, /Reviewed:\s+1\/2/);            // only the high-risk task needed a review
  assert.match(out, /Decisions:\s+none pending/);
  assert.match(out, /Readiness:\s+ready for you to review and merge/);
});

test("hard shutdown mid-run (power cut, container reclaimed): resume keeps finished work and redoes nothing", { skip: process.platform === "win32" && "process groups are POSIX-only here" }, async () => {
  const { spawn } = await import("node:child_process");
  const p = teamProject("crash");
  p.team(["add", "Module A", "--files", "src/a.js"]);
  p.team(["add", "Module B", "--files", "src/b.js"]);
  const a = p.tasks().find((t) => t.title === "Module A");
  p.team(["add", "Module C", "--files", "src/c.js", "--deps", a.id]);
  const env = cleanEnv(p.home, { MESHAL_CLAUDE_BIN: path.join(LIB, "tests/fixtures/fake-claude"), MESHAL_CODEX_BIN: path.join(LIB, "tests/fixtures/fake-codex"), FAKE_STATE: p.state, FAKE_SCENARIO: "happy", FAKE_DELAY: "1500" });
  const child = spawn(process.execPath, [TEAM_CLI, "start"], { cwd: p.dir, env, detached: true, stdio: "ignore" });
  // wait until the first task is merged, then kill the coordinator and every worker without warning
  for (let i = 0; i < 200 && !p.tasks().some((t) => t.status === "done"); i++) await new Promise((r) => setTimeout(r, 100));
  const doneBefore = p.tasks().filter((t) => t.status === "done").map((t) => t.id);
  assert.ok(doneBefore.length >= 1, "a task finished before the shutdown");
  process.kill(-child.pid, "SIGKILL");
  await new Promise((r) => setTimeout(r, 300));
  // restart: the stale run is detected, interrupted tasks are requeued, finished ones are kept
  const r = p.team(["start"]);
  assert.equal(r.code, 0, r.out + r.err);
  const ts = p.tasks();
  for (const t of ts) assert.equal(t.status, "done", `${t.title}: ${t.status} ${t.blocked || t.note || ""}\n${r.out}`);
  const builds = p.calls().filter((c) => c.role === "build" && !c.fix);
  for (const id of doneBefore) assert.equal(builds.filter((c) => c.task === id).length, 1, `${id} was not built again`);
  const integ = p.git("branch", "--list", "meshal/integration-*").stdout.trim().split("\n").map((b) => b.replace(/^[*+ ]+/, ""));
  assert.equal(integ.length, 1, "the same integration branch continues");
  assert.match(p.git("ls-tree", "-r", "--name-only", integ[0]).stdout, /src\/a\.js[\s\S]*src\/b\.js[\s\S]*src\/c\.js/);
});

test("interrupted between merge and status save: resume recovers the merged task instead of failing it (found by the shutdown test)", async () => {
  const B = await import("../plugins/meshal-team/lib/board.mjs");
  const p = teamProject("recover");
  p.team(["add", "Module A", "--files", "src/a.js"]);
  assert.equal(p.team(["start"]).code, 0);
  const [a] = p.tasks();
  assert.equal(a.status, "done");
  // simulate the lost status write: the merge is on the integration branch, the board still says "doing"
  B.update(p.dir, "test-crash", a.id, { status: "doing" });
  const r = p.team(["start"]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /already merged before the interruption; recovered/);
  assert.equal(p.tasks()[0].status, "done");
  assert.equal(p.calls().filter((c) => c.role === "build" && c.task === a.id).length, 1, "not built again");
});
