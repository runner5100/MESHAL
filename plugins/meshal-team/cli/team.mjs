#!/usr/bin/env node
// meshal-team CLI. Usually reached through `meshal <command>`; works on its own as `node team.mjs <command>`.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { M, MODES, load, save } from "../lib/config.mjs";
import * as B from "../lib/board.mjs";
import * as A from "../lib/agents.mjs";
import * as R from "../lib/router.mjs";
import * as G from "../lib/gate.mjs";
import * as U from "../lib/usage.mjs";
import * as S from "../lib/scan.mjs";
import * as RUN from "../lib/run.mjs";

const argv = process.argv.slice(2);
const cmd = argv.shift() || "help";
const flags = {}, args = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) { const [k, v] = a.slice(2).split("="); flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true); }
  else args.push(a);
}
const die = (m, code = 1) => { console.error(m); process.exit(code); };
const root = M.findRoot(process.cwd());
if (cmd !== "help" && M.isLibrary(root)) die("meshal-team works inside your projects, not inside the MESHAL library itself.", 2);
if (cmd !== "help" && !B.commonDir(root)) die("this folder is not a git repository; the team needs git (branches and worktrees).", 2);
const sid = M.sessionId();
Object.assign(M.ctx, M.detectAgent());

const STATUS_LABEL = {
  done: "done and verified", "done-untested": "done, not verified (checks missing)", doing: "in progress", review: "in review",
  blocked: "blocked", "needs-owner": "needs your decision", todo: "not implemented yet",
};

const commands = {
  help() {
    console.log(`meshal team commands (run inside a project):
  start ["goal"]      plan (when a goal is given) and run the team until done, paused, stopped or out of budget
       --mode economy|balanced|performance|max-quality|adaptive   --only claude|codex   --detach
  add "title"         add a task  --files a,b --deps T-1,T-2 --accept "x; y" --kind ui --risk high --weight 3 --owner codex
  tasks               the task board with dependencies, file claims and the critical path
  status              run state, agents, progress
  progress [--scan]   progress from real tasks; --scan also lists signs of unfinished work in the code
  quality [--base REF] [--kind ui]   run the quality gate on the current changes (no model calls unless --review)
  usage [day|week|month] [--all]     tokens and reported costs, from the CLIs' own output
  pause | resume | stop ["reason"]   pause after running tasks finish · clear a stop · stop everything now
  mode <name>         set the default mode       agent <claude|codex> [on|off] [--plan subscription|free|api|none]
  doctor              check CLIs, sign-in, hooks and configuration`);
  },

  async start() {
    const goal = flags.goal || args.join(" ").trim() || null;
    if (flags.detach) {
      const self = fileURLToPath(import.meta.url);
      const rest = process.argv.slice(3).filter((a) => a !== "--detach");
      const out = fs.openSync(path.join(B.runtimeDir(root), "run.log"), "a");
      const child = spawn(process.execPath, [self, "start", ...rest, "--quiet"], { cwd: process.cwd(), detached: true, stdio: ["ignore", out, out], windowsHide: true });
      child.unref();
      console.log(`team run started in the background (pid ${child.pid}). Follow it: meshal status · log: ${path.join(B.runtimeDir(root), "run.log")}`);
      return;
    }
    const r = await RUN.start(root, { goal, mode: flags.mode, only: flags.only, quiet: !!flags.quiet });
    process.exitCode = r.status === "idle" || r.status === "paused" ? 0 : 3;
  },

  add() {
    const title = args.join(" ").trim() || die('usage: meshal add "task title" [--files ...]');
    const ev = B.addTask(root, sid, { title, files: flags.files, deps: flags.deps, accept: flags.accept, kind: flags.kind, risk: flags.risk, weight: flags.weight, core: flags.core !== "false", owner: flags.owner });
    const problems = B.validate(B.tasks(root));
    M.rebuild(root, sid);
    console.log(`✓ ${ev.id} ${ev.title}${problems.length ? `\n⚠ ${problems.join("\n⚠ ")}` : ""}`);
  },

  tasks() {
    const all = B.tasks(root);
    const cp = B.criticalPath(all);
    const ready = new Set(B.ready(all).map((t) => t.id));
    for (const t of all) console.log(`${cp.path.includes(t.id) ? "★" : " "} ${t.id} [${t.status}${ready.has(t.id) ? ", ready" : ""}] ${t.title}${t.owner ? ` · ${t.owner}` : ""}${t.deps?.length ? ` · after ${t.deps.join(",")}` : ""}${t.files?.length ? ` · files ${t.files.join(",")}` : ""}${t.blocked ? `\n     blocked: ${t.blocked}` : ""}${t.question ? `\n     question: ${t.question}` : ""}`);
    if (!all.length) console.log('no tasks yet: meshal start "goal" or meshal add "title"');
    else console.log(`critical path (★): ${cp.path.join(" → ") || "none"} · remaining weight ${cp.length}`);
    const pr = B.validate(all); if (pr.length) console.log(`⚠ ${pr.join("\n⚠ ")}`);
  },

  status() {
    const cfg = load(root), rt = B.runtime(root);
    const alive = rt.pid ? (() => { try { process.kill(rt.pid, 0); return true; } catch { return false; } })() : false;
    const stopped = fs.existsSync(B.stopFile(root));
    console.log(`Team: ${stopped ? "STOPPED (meshal resume to clear)" : rt.status === "running" && !alive ? "not running (last run ended unexpectedly; meshal start continues it)" : rt.status}${rt.pauseRequested ? " · pause requested" : ""} · mode ${cfg.mode}`);
    if (rt.integration) console.log(`Integration branch: ${rt.integration.branch}`);
    const probe = RUN.probe(cfg), av = R.availability(cfg, probe, rt);
    for (const a of A.AGENTS) console.log(`  ${a.padEnd(6)} ${av[a].ok ? "ready" : av[a].why}${probe[a].installed ? "" : ""} · plan ${cfg.agents[a].plan}`);
    for (const [k, pid] of Object.entries(rt.running || {})) console.log(`  running: ${k} (pid ${pid})`);
    commands.progress();
    if (rt.lastRun) console.log(`Last run: ${rt.lastRun.ended} · ${rt.lastRun.reason} · ${rt.lastRun.done?.length || 0} task(s) finished`);
  },

  progress() {
    const st = M.state(root), pr = M.progress(st);
    const all = B.tasks(root);
    for (const l of B.formatReport(B.report(root))) console.log(l);
    console.log("Tasks:");
    for (const s of ["done", "done-untested", "doing", "review", "blocked", "needs-owner", "todo"]) {
      const list = all.filter((t) => t.status === s);
      if (list.length) console.log(`  ${STATUS_LABEL[s].padEnd(36)} ${list.length}${s !== "done" ? `: ${list.slice(0, 6).map((t) => t.id).join(", ")}${list.length > 6 ? " …" : ""}` : ""}`);
    }
    if (pr.untested) console.log("  100% is never reported while tasks are unverified or core checks are missing.");
    if (flags.scan) {
      const f = S.scan(root);
      console.log(`Code scan (leads to check, not verdicts): ${f.length ? Object.entries(S.summary(f)).map(([k, n]) => `${k} ${n}`).join(", ") : "nothing found"}`);
      for (const x of f.filter((x) => x.severity !== "low").slice(0, 25)) console.log(`  ${x.file}:${x.line} ${x.kind}: ${x.text}`);
    }
  },

  async quality() {
    const cfg = load(root);
    const base = flags.base || null;
    let review = null;
    if (flags.review) {
      const who = typeof flags.review === "string" ? flags.review : "codex";
      const diff = M.git(root, "diff", ...(base ? [`${base}...HEAD`] : ["HEAD"])) || "";
      const res = await A.run(who, { cwd: root, access: "read", task: "quality", prompt: `Review this change as an independent reviewer. Report only problems with evidence, no scores. Reply with JSON {"findings":[{"file","line","severity","category","issue","evidence","fix"}],"accept":[]}\n\n${diff.slice(0, 60000)}` }, cfg.agents[who]);
      B.record(root, sid, { type: "job", role: "review", task: null, agent: who, ok: res.ok, usage: res.usage, costUsd: res.costUsd, costKind: res.costKind, durationMs: res.durationMs, limitHit: res.limitHit });
      review = res.json && Array.isArray(res.json.findings) ? { agent: who, findings: res.json.findings, accept: [] } : null;
      if (!review) console.log(`(review by ${who} unavailable: ${res.error || "no JSON"})`);
    }
    const g = G.evaluate({ cwd: root, base, task: { kind: flags.kind || "feature" }, cfg, review });
    console.log(G.format(g));
    process.exitCode = g.status === "fail" ? 1 : 0;
  },

  usage() {
    const period = ["day", "week", "month"].includes(args[0]) ? args[0] : "day";
    console.log(U.format(U.report(root, period, { all: !!flags.all }), period));
  },

  pause() { RUN.pause(root); console.log("pause requested: running tasks finish, nothing new starts. Continue later with: meshal start"); },
  stop() { RUN.stop(root, args.join(" ") || "owner"); console.log("STOPPED: every agent tool call in this project is now denied and workers were told to end. Resume with: meshal resume"); },
  resume() { RUN.resume(root); console.log("stop cleared. Continue the work with: meshal start"); },

  mode() {
    const m = args[0];
    if (!MODES[m]) die(`modes: ${Object.keys(MODES).join(", ")} (adaptive = Quality First Adaptive, the default)`);
    save(root, { mode: m }); console.log(`✓ mode ${m}`);
  },
  agent() {
    const a = args[0]; if (!A.AGENTS.includes(a)) die("usage: meshal agent <claude|codex> [on|off] [--plan subscription|free|api|none] [--approve-api]");
    const patch = {};
    if (args[1] === "on" || args[1] === "off") patch.enabled = args[1] === "on";
    if (flags.plan) { if (!["subscription", "free", "api", "none"].includes(flags.plan)) die("plans: subscription, free, api, none"); patch.plan = flags.plan; }
    if (flags["approve-api"]) patch.apiApproved = true; // the meshal-core hook asks the owner before any agent can run this
    if (flags["revoke-api"]) patch.apiApproved = false;
    const c = save(root, { agents: { [a]: patch } });
    console.log(`✓ ${a}: ${JSON.stringify({ enabled: c.agents[a].enabled, plan: c.agents[a].plan, apiApproved: c.agents[a].apiApproved })}`);
  },

  doctor() {
    const cfg = load(root);
    let bad = 0;
    const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) bad++; };
    for (const a of A.AGENTS) {
      const v = A.installed(a), s = A.signedIn(a);
      ok(!!v || !cfg.agents[a].enabled, `${a}: ${v ? `installed (${v})` : "not installed"} · signed in: ${s}${cfg.agents[a].enabled ? "" : " · disabled"}`);
    }
    ok(M.isInitialized(root), "project memory initialised (.project-memory)");
    const gi = M.git(root, "check-ignore", "-q", ".project-memory/.local/x") !== null;
    ok(gi, ".project-memory/.local is git-ignored");
    const checks = G.detectChecks(root, cfg);
    ok(!!checks.test, `test command: ${checks.test || "none found (tasks can only reach 'done, not verified'; set quality.checks.test in .project-memory/team.json)"}`);
    console.log(`  other checks: ${Object.entries(checks).filter(([k]) => k !== "test").map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`);
    ok(!fs.existsSync(B.stopFile(root)), "no emergency stop active");
    console.log(`  worktrees: ${RUN.wtBase(root)}`);
    process.exitCode = bad ? 1 : 0;
  },
};

const fn = commands[cmd];
if (!fn) die(`unknown command: ${cmd} (meshal help)`);
await fn();
