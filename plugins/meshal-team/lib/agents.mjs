// Agent adapters: run Claude Code or Codex non-interactively with their official CLIs.
//   claude -p ... --output-format json            (Claude Code headless mode)
//   codex exec --json --sandbox <mode> ...         (Codex non-interactive mode)
// Each worker gets a task brief (never a whole conversation), least privilege, a time limit, and is identified
// to MESHAL's hooks and memory by MESHAL_WORKER / MESHAL_AGENT / MESHAL_TASK. Usage numbers come from the CLIs'
// own JSON output; nothing is estimated here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { resolveBin } from "./spawnbin.mjs";

export const AGENTS = ["claude", "codex"];
const BIN = { claude: process.env.MESHAL_CLAUDE_BIN || "claude", codex: process.env.MESHAL_CODEX_BIN || "codex" };
// Start a CLI without a shell on every system (Windows npm shims included: see spawnbin.mjs).
const start = (agent, args, opts) => { const b = resolveBin(BIN[agent]); return { b, args: [...b.pre, ...args], opts: { ...opts, ...(b.shell ? { shell: true } : {}) } }; };
const runSync = (agent, args, opts) => { const x = start(agent, args, opts); return spawnSync(x.b.cmd, x.args, x.opts); };
// "resets 9:10pm (UTC)" / "resets at 21:10 UTC" -> the next such moment, so the cooldown ends when the plan resets.
// Only times stated in UTC are trusted; anything else falls back to the configured cooldown.
export function resetAt(text, now = new Date()) {
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*\(?UTC\)?/i.exec(String(text || ""));
  if (!m) return null;
  let h = Number(m[1]) % 12, min = Number(m[2] || 0);
  if (!m[3]) h = Number(m[1]); else if (m[3].toLowerCase() === "pm") h += 12;
  if (h > 23 || min > 59) return null;
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, min));
  if (t <= now) t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString();
}
const LIMIT_RX = /usage limit|rate[ -]?limit|limit (reached|exceeded|will reset)|hit your [\w -]{0,20}limit|(5-hour|weekly|daily|session) limit|quota|too many requests|\b429\b|credit balance|out of credits|insufficient[_ ]quota/i;
const AUTH_RX = /not logged in|please (log|sign) ?in|unauthori[sz]ed|\b401\b|invalid api key|authentication (failed|required)|login required/i;

export function installed(agent) {
  const r = runSync(agent, ["--version"], { encoding: "utf8", timeout: 20000 });
  return r.status === 0 ? r.stdout.trim().split("\n")[0] : null;
}
// Sign-in state from the CLIs themselves. Claude Code has no offline status check, so it reports "unknown"
// until a first run succeeds or fails with an auth error.
export function signedIn(agent) {
  if (agent === "codex") {
    const r = runSync("codex", ["login", "status"], { encoding: "utf8", timeout: 20000 });
    const t = `${r.stdout}${r.stderr}`;
    if (/not logged in/i.test(t)) return "no";
    if (r.status === 0) return /api key/i.test(t) ? "api-key" : "yes";
    return "unknown";
  }
  return "unknown";
}

function claudeArgs(job, cfg) {
  const read = job.access === "read";
  const tools = read ? ["Read", "Glob", "Grep", "Bash(git diff*)", "Bash(git log*)", "Bash(git show*)", "Bash(ls*)"] : cfg.allowedTools;
  // the task brief goes on stdin (claude -p reads it there): no command-line length limit, nothing to quote
  const a = ["-p", "--output-format", "json", "--max-turns", String(read ? Math.min(cfg.maxTurns, 20) : cfg.maxTurns),
    "--permission-mode", read ? "default" : "acceptEdits", "--allowedTools", ...tools];
  if (read) a.push("--disallowedTools", "Edit", "Write", "MultiEdit", "NotebookEdit");
  if (job.model) a.push("--model", job.model);
  return a;
}
function codexArgs(job, cfg, outFile, schemaFile) {
  const a = ["exec", "--json", "--sandbox", job.access === "read" ? "read-only" : "workspace-write", "-C", job.cwd, "--skip-git-repo-check", "-o", outFile,
    "-c", `shell_environment_policy.set.MESHAL_WORKER="1"`, "-c", `shell_environment_policy.set.MESHAL_AGENT="codex"`,
    "-c", `shell_environment_policy.set.MESHAL_TASK="${String(job.task || "").replace(/[^A-Za-z0-9-]/g, "")}"`];
  if (job.access !== "read" && cfg.network) a.push("-c", "sandbox_workspace_write.network_access=true");
  if (schemaFile) a.push("--output-schema", schemaFile);
  if (job.model) a.push("-m", job.model);
  a.push("-"); // "-": read the task brief from stdin (no command-line length limit, nothing to quote)
  return a;
}

// Run one job. Resolves (never rejects) with what happened; `child` lets the coordinator stop it.
export function run(agent, job, cfg, { onSpawn } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-job-"));
    const outFile = path.join(tmp, "last.txt");
    let schemaFile = null;
    if (job.schema && agent === "codex") { schemaFile = path.join(tmp, "schema.json"); fs.writeFileSync(schemaFile, JSON.stringify(job.schema)); }
    const args = agent === "claude" ? claudeArgs(job, cfg) : codexArgs(job, cfg, outFile, schemaFile);
    const env = { ...process.env, MESHAL_WORKER: "1", MESHAL_AGENT: agent, MESHAL_TASK: job.task || "", MESHAL_MODEL: job.model || "" };
    delete env.CLAUDE_CODE_SESSION_ID; delete env.CODEX_THREAD_ID; // the worker is its own session
    const x = start(agent, args, { cwd: job.cwd, env, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const child = spawn(x.b.cmd, x.args, x.opts);
    onSpawn?.(child);
    child.stdin.on("error", () => {}); // a CLI that exits early must not crash the coordinator
    child.stdin.end(String(job.prompt || ""));
    let stdout = "", stderr = "", timedOut = false;
    child.stdout.on("data", (d) => { stdout += d; if (stdout.length > 20e6) stdout = stdout.slice(-10e6); });
    child.stderr.on("data", (d) => { stderr += d; if (stderr.length > 2e6) stderr = stderr.slice(-1e6); });
    const timer = setTimeout(() => { timedOut = true; kill(child); }, (job.timeoutMinutes || 30) * 60000);
    const finish = (code) => {
      clearTimeout(timer);
      const res = agent === "claude" ? parseClaude(stdout) : parseCodex(stdout, outFile);
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      const blob = `${res.text || ""}\n${res.error || ""}\n${stderr.slice(-4000)}`;
      const limitHit = !res.ok && LIMIT_RX.test(blob);
      const authFailed = !res.ok && AUTH_RX.test(blob);
      resolve({ agent, ok: res.ok && code === 0 && !timedOut, exitCode: code, timedOut, limitHit, resetAt: limitHit ? resetAt(blob) : null, authFailed, text: res.text || "", json: extractJson(res.text),
        usage: res.usage, costUsd: res.costUsd ?? null, costKind: res.costUsd != null ? "estimate-reported-by-claude-code" : "not-reported",
        model: res.model || job.model || null, durationMs: Date.now() - started, error: res.ok ? null : (res.error || stderr.slice(-1500) || `exit ${code}`) });
    };
    child.on("error", (e) => { stderr += String(e); finish(127); });
    child.on("close", finish);
  });
}
export function kill(child) {
  if (process.platform === "win32") { killTree(child.pid); return; }
  try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill(); } catch {} }
  setTimeout(() => { try { process.platform !== "win32" ? process.kill(-child.pid, "SIGKILL") : child.kill("SIGKILL"); } catch {} }, 5000).unref();
}

function parseClaude(stdout) {
  let j = null;
  try { j = JSON.parse(stdout.trim().split("\n").filter(Boolean).at(-1)); } catch {}
  if (!j) return { ok: false, error: stdout.slice(-1500) || "no output" };
  const u = j.usage || {};
  return { ok: !j.is_error && j.subtype === "success", text: j.result || "", error: j.is_error ? (j.result || j.subtype) : null,
    usage: { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 },
    costUsd: typeof j.total_cost_usd === "number" ? j.total_cost_usd : null, model: Object.keys(j.modelUsage || {})[0] || null };
}
function parseCodex(stdout, outFile) {
  const usage = { input: 0, cached: 0, output: 0 };
  let failed = null, model = null;
  for (const line of stdout.split("\n")) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    // Codex's input_tokens already include cached_input_tokens, and output_tokens already include reasoning
    // (Codex's own total = non-cached input + output). Store non-cached input so it means the same as Claude's.
    if (e.type === "turn.completed" && e.usage) { const c = e.usage.cached_input_tokens || 0; usage.input += Math.max(0, (e.usage.input_tokens || 0) - c); usage.cached += c; usage.output += e.usage.output_tokens || 0; }
    if (e.type === "turn.failed" || e.type === "error") failed = e.error?.message || e.message || JSON.stringify(e).slice(0, 500);
    if (e.model) model = e.model;
  }
  let text = ""; try { text = fs.readFileSync(outFile, "utf8"); } catch {}
  return { ok: !failed && !!text, text, error: failed || (text ? null : "no final message"), usage, model };
}
// Workers end with a JSON report; take the last JSON object in the text (fenced or bare).
export function extractJson(text) {
  if (!text) return null;
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  for (const c of [...fenced.reverse(), text]) {
    const s = c.lastIndexOf("{"), candidates = [];
    for (let i = c.indexOf("{"); i !== -1 && i <= s; i = c.indexOf("{", i + 1)) candidates.push(i);
    for (const start of candidates) {
      const end = c.lastIndexOf("}");
      if (end > start) { try { return JSON.parse(c.slice(start, end + 1)); } catch {} }
    }
  }
  return null;
}

// Windows has no process groups: taskkill /T stops the worker and every process it started.
export function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") { try { spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }); } catch {} return; }
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} }
}
