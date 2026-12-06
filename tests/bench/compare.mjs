#!/usr/bin/env node
// Real comparison: the same goal on three identical copies of a project: Claude alone, Codex alone, both.
// Uses the owner's own signed-in CLIs (their plans' usage). No paid API: the run refuses an agent signed in with an API key
// unless team.json approves it. Not part of `node --test`; run by hand:
//   node tests/bench/compare.mjs <path-to-a-git-project> "<goal>" [--modes claude,codex,both]
// Writes bench-<date>.json and prints a table built only from recorded numbers (missing numbers print as "n/a").
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const [src, goal, ...rest] = process.argv.slice(2);
if (!src || !goal) { console.error('usage: node tests/bench/compare.mjs <git project> "<goal>" [--modes claude,codex,both]'); process.exit(2); }
const modes = (rest[rest.indexOf("--modes") + 1] || "claude,codex,both").split(",");
const TEAM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../plugins/meshal-team/cli/team.mjs");
const out = [];
for (const mode of modes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `meshal-bench-${mode}-`));
  spawnSync("git", ["clone", "-q", path.resolve(src), dir]);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [TEAM, "start", goal, ...(mode === "both" ? [] : ["--only", mode])], { cwd: dir, encoding: "utf8", timeout: 6 * 3600e3 });
  const minutes = (Date.now() - t0) / 60000;
  const runsDir = path.join(dir, ".project-memory", "team", "runs");
  const recs = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).flatMap((f) => fs.readFileSync(path.join(runsDir, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))) : [];
  const jobs = recs.filter((x) => x.type === "job"), gates = recs.filter((x) => x.type === "gate"), outcomes = recs.filter((x) => x.type === "outcome");
  const st = spawnSync(process.execPath, [TEAM, "progress"], { cwd: dir, encoding: "utf8" }).stdout;
  out.push({
    mode, dir, minutes: +minutes.toFixed(1), exit: r.status,
    tasksDone: outcomes.filter((o) => o.final === "done").length, tasksUntested: outcomes.filter((o) => o.final === "done-untested").length,
    tasksBlocked: outcomes.filter((o) => o.final === "blocked").length,
    firstTryPass: outcomes.length ? +(outcomes.filter((o) => o.firstTryPass).length / outcomes.length).toFixed(2) : null,
    fixAttempts: outcomes.reduce((s, o) => s + Math.max(0, (o.attempts || 1) - 1), 0),
    gateFailures: gates.filter((g) => g.status === "fail").length,
    avgFinalScore: (() => { const last = new Map(); for (const g of gates) last.set(g.task, g.score); const v = [...last.values()].filter((x) => typeof x === "number"); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; })(),
    tokens: { claude: jobs.filter((j) => j.agent === "claude").reduce((s, j) => s + (j.usage?.input || 0) + (j.usage?.output || 0), 0), codex: jobs.filter((j) => j.agent === "codex").reduce((s, j) => s + (j.usage?.input || 0) + (j.usage?.output || 0), 0) },
    claudeListPriceEstimateUsd: +jobs.reduce((s, j) => s + (j.costUsd || 0), 0).toFixed(2),
    ownerQuestions: Number((st.match(/Decisions:\s+(\d+)/) || [])[1] || 0),
    limitHits: jobs.filter((j) => j.limitHit).length,
    engineering: (st.match(/Engineering:\s+(.+)/) || [])[1] || null, tested: (st.match(/Tested:\s+(.+)/) || [])[1] || null,
    reviewed: (st.match(/Reviewed:\s+(.+)/) || [])[1] || null, readiness: (st.match(/Readiness:\s+(.+)/) || [])[1] || null,
  });
}
const file = `bench-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
fs.writeFileSync(file, JSON.stringify({ goal, results: out }, null, 2));
console.table(out.map(({ dir, tokens, ...r }) => ({ ...r, tokensClaude: tokens.claude, tokensCodex: tokens.codex })));
console.log(`saved ${file}. Each copy keeps its integration branch for inspection.`);
