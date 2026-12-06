// Quality gate (section 9). A task is accepted on evidence only: the project's own checks (tests, lint, types,
// build, design/performance commands), a secret scan of the added lines, the completion scan of changed files and
// an independent review by the other agent. Each category is scored only when something actually measured it;
// unmeasured categories are listed, never guessed. Score = weighted mean of measured categories, where a category
// starts at 100 and loses a fixed amount per finding: critical 40, high 20, medium 8, low 3; a failed check scores 0
// (tests) or loses 30 (lint, types, build, design, performance). Pass = no blocker, no open critical/high finding,
// and score >= target (95 by default).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { M, sensitive } from "./config.mjs";
import { git } from "./board.mjs";
import { scan } from "./scan.mjs";

export const CATS = ["code", "security", "tests", "design", "performance", "maintainability", "docs"];
const DED = { critical: 40, high: 20, medium: 8, low: 3 };
const CAT_OF = { requirements: "code", logic: "code", quality: "code", duplication: "maintainability", complexity: "maintainability", scalability: "maintainability", ux: "design", accessibility: "design", data: "security" };
export const catOf = (c) => (CATS.includes(c) ? c : CAT_OF[c] || "code");

// The project's own check commands, detected from its files; team.json quality.checks overrides (null disables).
export function detectChecks(cwd, cfg = { quality: { checks: {} } }) {
  const c = {};
  let pkg = null; try { pkg = JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")); } catch {}
  if (pkg?.scripts) {
    const pm = fs.existsSync(path.join(cwd, "pnpm-lock.yaml")) ? "pnpm" : fs.existsSync(path.join(cwd, "yarn.lock")) ? "yarn" : "npm";
    const s = pkg.scripts;
    if (s.test && !/no test specified/.test(s.test)) c.test = `${pm} ${pm === "npm" ? "test" : "run test"}`;
    for (const name of ["lint"]) if (s[name]) c.lint = `${pm} run ${name}`;
    const tc = ["typecheck", "type-check", "check-types", "tsc"].find((n) => s[n]);
    if (tc) c.typecheck = `${pm} run ${tc}`;
    if (s.build) c.build = `${pm} run build`;
  }
  if (!c.test && ["pytest.ini", "pyproject.toml", "setup.cfg"].some((f) => fs.existsSync(path.join(cwd, f))) && fs.existsSync(path.join(cwd, "tests"))) c.test = "python -m pytest -q";
  for (const [k, v] of Object.entries(cfg.quality?.checks || {})) { if (v === null) delete c[k]; else c[k] = v; }
  return c;
}

export function runCheck(cmd, cwd, minutes = 15) {
  const t = Date.now();
  const r = spawnSync(cmd, { cwd, shell: true, encoding: "utf8", timeout: minutes * 60000, env: { ...process.env, CI: "1", FORCE_COLOR: "0" }, maxBuffer: 50e6 });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  return { command: cmd, result: r.status === 0 ? "pass" : r.error?.code === "ETIMEDOUT" ? "timeout" : "fail", exit: r.status, ms: Date.now() - t, tail: out.slice(-2500) };
}

// Lines added on this branch since `base` (or uncommitted ones when base is null).
export function addedLines(cwd, base) {
  const diff = git(cwd, "diff", "--no-color", "-U0", ...(base ? [base] : ["HEAD"]), "--", ".", ":(exclude).project-memory") || "";
  const out = []; let file = null;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) file = l.slice(6);
    else if (l.startsWith("+") && !l.startsWith("+++")) out.push({ file, text: l.slice(1) });
  }
  for (const f of (git(cwd, "ls-files", "-o", "--exclude-standard") || "").split("\n").filter((f) => f && !f.startsWith(".project-memory/"))) {
    try { if (fs.statSync(path.join(cwd, f)).size < 1e6) for (const text of fs.readFileSync(path.join(cwd, f), "utf8").split("\n")) out.push({ file: f, text }); } catch {}
  }
  return out;
}
export function changedFiles(cwd, base) {
  const a = git(cwd, "diff", "--name-only", ...(base ? [base] : ["HEAD"])) || "";
  const u = git(cwd, "ls-files", "-o", "--exclude-standard") || "";
  return [...new Set(`${a}\n${u}`.split("\n").filter((f) => f && !f.startsWith(".project-memory/")))];
}

// Secrets in code: the memory scanner's patterns, minus the two meant for prose (a variable named "token" is not a
// secret); a named secret counts only when it is assigned a quoted literal. Lock files and hashes are skipped.
const SKIP_SECRET_FILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock)$|\.(min\.js|min\.css|svg|map|snap)$/i;
export function codeSecrets({ file, text }) {
  if (SKIP_SECRET_FILES.test(file || "") || /\b(integrity|sha(256|384|512))\b/i.test(text)) return [];
  const why = M.scanSecrets(text).filter((w) => w !== "Secret assignment" && w !== "Password phrase");
  if (/\b\w*(secret|password|passwd|token|api_?key|private_?key)\w*["']?\s*[=:]\s*["'`]([^"'`\s]{8,})["'`]/i.test(text)) {
    const v = text.match(/[=:]\s*["'`]([^"'`\s]{8,})["'`]/)[1];
    if (!/^(process\.env|import\.meta|\$\{|<|your[-_]|xxx|example|placeholder|changeme|test|dummy|\*+$)/i.test(v)) why.push("secret assigned in code");
  }
  return [...new Set(why)];
}

const norm = (x) => String(x || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Reviewers restate criteria in their own words: most words in common counts as the same criterion.
function similar(a, b) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 2)), Bw = norm(b).split(" ").filter((w) => w.length > 2);
  return Bw.length > 0 && Bw.filter((w) => A.has(w)).length / Bw.length >= 0.6;
}

/**
 * Evaluate a change. `review` is the other agent's parsed report: { findings: [...], accept: [{criterion, met, evidence}] }.
 * Returns { status: "done" | "done-untested" | "fail", score, target, measured, notMeasured, blockers, findings, checks }.
 */
export function evaluate({ cwd, base, task = {}, cfg, review = null, checks: pre = null, minutes = 15 }) {
  const target = cfg.quality?.target ?? 95;
  const weights = cfg.quality?.weights || {};
  const cmds = detectChecks(cwd, cfg);
  const checks = pre || Object.fromEntries(Object.entries(cmds).map(([k, cmd]) => [k, runCheck(cmd, cwd, minutes)]));
  const cat = Object.fromEntries(CATS.map((c) => [c, { score: 100, measured: false, evidence: [] }]));
  const blockers = [], findings = [];
  const hit = (c, sev, issue, extra = {}) => {
    const k = cat[catOf(c)]; k.measured = true; k.score = Math.max(0, k.score - (DED[sev] || 0));
    findings.push({ category: catOf(c), severity: sev, issue, ...extra });
  };
  const ran = (c, name, r, failCost) => {
    if (!r) return; const k = cat[c]; k.measured = true; k.evidence.push(`${name}: ${r.result} (${r.command})`);
    if (r.result !== "pass") { k.score = failCost === "zero" ? 0 : Math.max(0, k.score - failCost); findings.push({ category: c, severity: "high", issue: `${name} ${r.result}`, evidence: r.tail.slice(-800), check: name }); }
  };

  // tests: mandatory when the project has them
  ran("tests", "tests", checks.test, "zero");
  if (checks.test && checks.test.result !== "pass") blockers.push(`mandatory tests ${checks.test.result}: ${checks.test.command}`);
  ran("code", "lint", checks.lint, 30); ran("code", "typecheck", checks.typecheck, 30);
  ran("maintainability", "build", checks.build, 30);
  if (checks.build && checks.build.result !== "pass") blockers.push(`build ${checks.build.result}`);
  ran("design", "design check", checks.design, 30); ran("performance", "performance check", checks.performance, 30);

  // security: always measured on the added lines
  cat.security.measured = true; cat.security.evidence.push("secret scan of added lines");
  for (const l of addedLines(cwd, base)) {
    const why = codeSecrets(l);
    if (why.length) { hit("security", "critical", `possible secret added (${why.join(", ")})`, { file: l.file }); blockers.push(`possible secret in ${l.file}`); }
  }
  // completion scan of the changed files: placeholders, dead buttons, mock data
  for (const f of scan(cwd, changedFiles(cwd, base))) if (f.severity !== "low") hit("code", f.severity, `${f.kind}: ${f.text}`, { file: f.file, line: f.line });

  // independent review by the other agent
  if (review) {
    for (const c of ["code", "security", "maintainability", "docs", "performance"]) { cat[c].measured = true; cat[c].evidence.push("independent review"); }
    if (task.kind === "ui") { cat.design.measured = true; cat.design.evidence.push("independent review (code-level, not visual)"); }
    for (const f of review.findings || []) {
      const sev = DED[f.severity] ? f.severity : "medium";
      hit(f.category, sev, f.issue, { file: f.file, line: f.line, evidence: f.evidence, fix: f.fix, by: review.agent });
      if (sev === "critical" && catOf(f.category) === "security") blockers.push(`critical security finding: ${f.issue} (${f.file || "?"})`);
      if (sev === "critical" && catOf(f.category) !== "security") blockers.push(`critical finding: ${f.issue} (${f.file || "?"})`);
    }
    for (const a of review.accept || []) if (a.met === false && task.core !== false) blockers.push(`core requirement not met: ${a.criterion}${a.evidence ? ` (${a.evidence})` : ""}`);
  }

  const measured = CATS.filter((c) => cat[c].measured);
  const wsum = measured.reduce((s, c) => s + (weights[c] ?? 0), 0);
  const score = wsum ? Math.round(measured.reduce((s, c) => s + (weights[c] ?? 0) * cat[c].score, 0) / wsum) : null;
  const notMeasured = CATS.filter((c) => !cat[c].measured);
  const testsOk = checks.test?.result === "pass";
  const designOk = task.kind !== "ui" || checks.design?.result === "pass";
  // critical and high findings must be fixed whatever the score: a high average must not hide one serious problem
  const mustFix = findings.filter((f) => f.severity === "critical" || f.severity === "high").length;
  const ok = !blockers.length && !mustFix && score !== null && score >= target;
  // Unverified is never "passed": a criterion the reviewer could only check by running it stays open, and sensitive
  // work (money, security, access, data) needs an independent review that confirms every acceptance criterion.
  const sens = sensitive(task);
  const unrun = (review?.accept || []).filter((a) => a.met === null);
  const confirmed = new Set((review?.accept || []).filter((a) => a.met === true).map((a) => norm(a.criterion)));
  const unconfirmed = review ? (task.accept || []).filter((c) => !confirmed.has(norm(c)) && !(review.accept || []).some((a) => a.met === true && similar(a.criterion, c))) : [];
  const verified = !unrun.length && (!sens || (!!review && !unconfirmed.length));
  const status = !ok ? "fail" : testsOk && designOk && verified ? "done" : "done-untested";
  const missing = [!checks.test && "no automated tests", task.kind === "ui" && !checks.design && "no visual/design check (set quality.checks.design)",
    sens && !review && "sensitive work (money, security, access or data) without an independent review",
    ...(sens ? unconfirmed.map((c) => `not confirmed by the review: ${String(c).slice(0, 120)}`) : []),
    ...unrun.map((a) => `reviewer could only check by running it: ${String(a.criterion).slice(0, 120)}`)].filter(Boolean);
  return { status, score, target, mustFix, sensitive: sens, tested: testsOk, reviewed: !!review, measured: Object.fromEntries(measured.map((c) => [c, cat[c]])), notMeasured, blockers, findings, checks, missing };
}

export function format(g) {
  const L = [`Quality gate: ${g.status.toUpperCase()}  score ${g.score ?? "n/a"}/100 (target ${g.target}, from measured categories only)`];
  for (const [c, v] of Object.entries(g.measured)) L.push(`  ${c.padEnd(15)} ${String(v.score).padStart(3)}  ${v.evidence.join("; ")}`);
  if (g.notMeasured.length) L.push(`  not measured: ${g.notMeasured.join(", ")}`);
  if (g.missing?.length) L.push(`  missing evidence: ${g.missing.join("; ")}`);
  for (const b of g.blockers) L.push(`  BLOCKER: ${b}`);
  if (g.mustFix) L.push(`  must fix: ${g.mustFix} critical/high finding(s)`);
  for (const f of g.findings.slice(0, 15)) L.push(`  - [${f.severity}] ${f.category}: ${f.issue}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ""})` : ""}`);
  if (g.findings.length > 15) L.push(`  … ${g.findings.length - 15} more`);
  return L.join("\n");
}
