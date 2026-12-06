// The shared task board. Tasks are persistent-project-memory "task" items (one memory, both agents);
// this module adds what a team needs: dependencies, file claims, critical path, run records and runtime state.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { M } from "./config.mjs";

// Task status (section 12):
//   todo (not implemented) · doing · review · done (finished and verified) · done-untested (finished, checks missing)
//   blocked (waiting on an obstacle, with the reason) · needs-owner (business decision / approval) · dropped
export const OPEN = ["todo", "doing", "review", "blocked", "needs-owner"];
export const FINISHED = ["done", "done-untested"];
export const KINDS = ["feature", "bugfix", "ui", "refactor", "test", "docs", "security", "infra", "architecture", "research"];

export function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.replace(/\s+$/, "") : null;
}
export const commonDir = (root) => git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");

export function tasks(root) {
  return M.state(root).active.filter((i) => i.type === "task" && i.status !== "dropped");
}
const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(/\s*[;,]\s*/) : []).map((s) => String(s).trim()).filter(Boolean);

export function addTask(root, sid, t) {
  const ev = M.append(root, sid, {
    type: "task", id: M.newId("task"), title: String(t.title).trim(), status: t.status || "todo",
    weight: Number(t.weight) || 1, kind: KINDS.includes(t.kind) ? t.kind : "feature", risk: ["low", "normal", "high", "critical"].includes(t.risk) ? t.risk : "normal",
    files: list(t.files), deps: list(t.deps), accept: list(t.accept), core: t.core !== false, owner: t.owner || null, ...(t.prereq ? { prereq: true } : {}),
  });
  return ev;
}
export function update(root, sid, id, fields) {
  return M.append(root, sid, { type: "update", id, fields });
}

// Plan validation: unknown dependencies and cycles are refused before anything runs.
export function validate(all) {
  const ids = new Set(all.map((t) => t.id));
  const problems = [];
  for (const t of all) for (const d of t.deps || []) if (!ids.has(d)) problems.push(`${t.id} depends on unknown ${d}`);
  const state = new Map();
  const visit = (id, stack) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { problems.push(`dependency cycle: ${[...stack, id].join(" → ")}`); return; }
    state.set(id, 1);
    for (const d of all.find((t) => t.id === id)?.deps || []) if (ids.has(d)) visit(d, [...stack, id]);
    state.set(id, 2);
  };
  for (const t of all) visit(t.id, []);
  return problems;
}

// Remaining critical path: the longest chain of unfinished work (by weight) through the dependency graph.
export function criticalPath(all) {
  const open = new Map(all.filter((t) => !FINISHED.includes(t.status)).map((t) => [t.id, t]));
  const memo = new Map();
  const longest = (id) => { // longest chain that ends at id
    if (memo.has(id)) return memo.get(id);
    const t = open.get(id);
    let best = { len: 0, path: [] };
    for (const d of t.deps || []) if (open.has(d)) { const r = longest(d); if (r.len > best.len) best = r; }
    const out = { len: best.len + (Number(t.weight) || 1), path: [...best.path, id] };
    memo.set(id, out); return out;
  };
  let top = { len: 0, path: [] };
  for (const id of open.keys()) { const r = longest(id); if (r.len > top.len) top = r; }
  // Priority of a task = weight of the longest chain that starts at it (what waits behind it).
  const rest = new Map();
  const after = (id) => {
    if (rest.has(id)) return rest.get(id);
    const kids = [...open.values()].filter((t) => (t.deps || []).includes(id));
    const v = (Number(open.get(id).weight) || 1) + Math.max(0, ...kids.map((k) => after(k.id)));
    rest.set(id, v); return v;
  };
  for (const id of open.keys()) after(id);
  return { length: top.len, path: top.path, priority: rest };
}

// File claims: two tasks may run at the same time only when their declared files do not overlap.
// A task with no declared files could touch anything, so it runs alone.
const norm = (f) => f.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\*\*?.*$/, "").replace(/\/$/, "");
export function overlap(a, b) {
  const fa = (a.files || []).map(norm), fb = (b.files || []).map(norm);
  if (!fa.length || !fb.length) return true;
  return fa.some((x) => fb.some((y) => x === y || x.startsWith(y + "/") || y.startsWith(x + "/") || !x || !y));
}

// Ready = open "todo" task whose dependencies are all finished, ordered by critical-path priority.
export function ready(all) {
  const done = new Set(all.filter((t) => FINISHED.includes(t.status)).map((t) => t.id));
  const cp = criticalPath(all);
  return all.filter((t) => t.status === "todo" && (t.deps || []).every((d) => done.has(d)))
    .sort((a, b) => (cp.priority.get(b.id) || 0) - (cp.priority.get(a.id) || 0) || RISKW(b) - RISKW(a) || (a.created || "").localeCompare(b.created || ""));
}
const RISKW = (t) => ({ low: 0, normal: 1, high: 2, critical: 3 })[t.risk] ?? 1;

// ---------- run records: append-only, one file per session, shared through git like the memory log ----------
const runsDir = (root) => path.join(M.memDir(root), "team", "runs");
export function record(root, sid, rec) {
  const text = JSON.stringify({ v: 1, ts: new Date().toISOString(), sid: String(sid).slice(0, 36), project: M.identity(root)?.id, ...rec });
  if (M.scanSecrets(text).length) return null; // never store anything that looks like a secret
  fs.mkdirSync(runsDir(root), { recursive: true });
  const s = String(sid).replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "manual";
  fs.appendFileSync(path.join(runsDir(root), `${new Date().toISOString().slice(0, 10)}_${s}.jsonl`), text + "\n");
  return JSON.parse(text);
}
export function runs(root) {
  const dir = runsDir(root), pid = M.identity(root)?.id;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().flatMap((f) =>
    fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }))
    .filter((r) => !pid || !r.project || r.project === pid);
}

// ---------- runtime state: machine-local, shared by every worktree of the repository, never committed ----------
export function runtimeDir(root) { const c = commonDir(root); const d = path.join(c || path.join(M.memDir(root), ".local"), "meshal-team"); fs.mkdirSync(d, { recursive: true }); return d; }
export function runtime(root) { try { return JSON.parse(fs.readFileSync(path.join(runtimeDir(root), "state.json"), "utf8")); } catch { return { status: "idle", running: {}, cooldown: {} }; } }
export function setRuntime(root, patch) {
  const next = { ...runtime(root), ...patch, updated: new Date().toISOString() };
  const f = path.join(runtimeDir(root), "state.json");
  fs.writeFileSync(f + ".tmp", JSON.stringify(next, null, 2)); fs.renameSync(f + ".tmp", f);
  return next;
}
export const stopFile = (root) => path.join(commonDir(root) || runtimeDir(root), "meshal-stop");

// Progress in five separate measures, from the task board only (no estimates):
//   engineering   tasks built and merged into the integration branch
//   tested        of those, the project's tests ran and passed in the quality gate
//   reviewed      of those, the other agent's review covered the final version
//   decisions     business decisions waiting for the owner
//   readiness     ready for the owner to review and merge only when all of the above hold; deploying stays the owner's call
export function report(root) {
  const all = tasks(root);
  // a question for the owner is a decision; a build task waiting on that answer stays unfinished engineering
  const isDecision = (t) => t.status === "needs-owner" && (/^Owner decision: /.test(t.title) || (t.files || []).join() === ".none");
  const owner = all.filter(isDecision);
  const eng = all.filter((t) => !isDecision(t));
  const built = eng.filter((t) => t.status === "done" || t.status === "done-untested");
  const tested = built.filter((t) => t.tested ?? t.status === "done");
  const reviewed = built.filter((t) => t.reviewed);
  const sensOpen = built.filter((t) => t.sensitive && t.status !== "done");
  const blocked = eng.filter((t) => t.status === "blocked");
  const w = (l) => l.reduce((s, t) => s + (Number(t.weight) || 1), 0);
  const why = [];
  const waiting = eng.filter((t) => t.status === "needs-owner").length;
  if (!eng.length) why.push("no tasks yet: nothing has been planned or built");
  if (built.length < eng.length) why.push(`${eng.length - built.length} engineering task(s) not finished${blocked.length ? ` (${blocked.length} blocked)` : ""}${waiting ? ` (${waiting} waiting for your answer)` : ""}`);
  if (tested.length < built.length) why.push(`${built.length - tested.length} finished task(s) without passing tests`);
  if (sensOpen.length) why.push(`${sensOpen.length} sensitive task(s) (money, security, access, data) not fully verified: ${sensOpen.map((t) => t.id).join(", ")}`);
  if (owner.length) why.push(`${owner.length} business decision(s) waiting for you`);
  return {
    engineering: { done: built.length, total: eng.length, pct: w(eng) ? Math.round((100 * w(built)) / w(eng)) : 0 },
    tested: { n: tested.length, of: built.length }, reviewed: { n: reviewed.length, of: built.length },
    decisions: owner.map((t) => ({ id: t.id, title: t.title.replace(/^Owner decision: /, "") })),
    blocked: blocked.map((t) => t.id), ready: eng.length > 0 && !why.length, why,
  };
}
export function formatReport(r) {
  return [
    `Engineering:  ${r.engineering.done}/${r.engineering.total} task(s) built and merged (${r.engineering.pct}% by weight)`,
    `Tested:       ${r.tested.n}/${r.tested.of} of the built tasks passed the project's tests`,
    `Reviewed:     ${r.reviewed.n}/${r.reviewed.of} reviewed by the other agent (only sensitive, high-risk or complex work needs it)`,
    `Decisions:    ${r.decisions.length ? `${r.decisions.length} waiting for you: ${r.decisions.slice(0, 4).map((d) => d.id).join(", ")}${r.decisions.length > 4 ? " …" : ""}` : "none pending"}`,
    `Readiness:    ${r.ready ? "ready for you to review and merge (deploying stays your decision)" : `not ready: ${r.why.join("; ")}`}`,
  ];
}
