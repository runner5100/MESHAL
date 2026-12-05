// Usage ledger (section 13). Only numbers the CLIs report are recorded. Kept apart, never mixed:
//   tokens      from Claude Code's JSON result and Codex's turn.completed events
//   cost        Claude Code's total_cost_usd, a list-price ESTIMATE (on a subscription it is not what you pay);
//               Codex reports no cost, so none is shown
//   plan limits neither CLI exposes the remaining allowance to programs: read it yourself with /usage (Claude Code)
//               or /status and chatgpt.com/codex/settings/usage (Codex). MESHAL only sees "limit reached" errors.
import { runs } from "./board.mjs";

const isoWeek = (d) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
};
export const periodKey = (ts, period) => (period === "month" ? ts.slice(0, 7) : period === "week" ? isoWeek(new Date(ts)) : ts.slice(0, 10));

export function jobs(root) { return runs(root).filter((r) => r.type === "job"); }

export function report(root, period = "day", { now = new Date().toISOString(), all = false } = {}) {
  const key = periodKey(now, period);
  const rows = {};
  for (const j of jobs(root)) {
    const k = periodKey(j.ts, period);
    if (!all && k !== key) continue;
    const r = (rows[`${k}|${j.agent}`] ||= { period: k, agent: j.agent, jobs: 0, ok: 0, limitHits: 0, minutes: 0, input: 0, cached: 0, output: 0, costUsd: 0, costJobs: 0, roles: {} });
    r.jobs++; r.ok += j.ok ? 1 : 0; r.limitHits += j.limitHit ? 1 : 0; r.minutes += (j.durationMs || 0) / 60000;
    r.input += j.usage?.input || 0; r.cached += j.usage?.cached || 0; r.output += j.usage?.output || 0;
    if (typeof j.costUsd === "number") { r.costUsd += j.costUsd; r.costJobs++; }
    r.roles[j.role || "build"] = (r.roles[j.role || "build"] || 0) + 1;
  }
  return Object.values(rows).sort((a, b) => a.period.localeCompare(b.period) || a.agent.localeCompare(b.agent));
}

export function tokensSince(root, sinceIso) {
  return jobs(root).filter((j) => j.ts >= sinceIso).reduce((s, j) => s + (j.usage?.input || 0) + (j.usage?.output || 0), 0);
}
export function budget(root, cfg, { now = new Date().toISOString() } = {}) {
  const max = cfg.budgets?.maxTokensPerDay;
  if (!max) return { ok: true };
  const used = tokensSince(root, now.slice(0, 10));
  return used >= max ? { ok: false, why: `daily token budget reached (${used} of ${max}, team.json budgets.maxTokensPerDay)` } : { ok: true, used, max };
}

const n = (x) => Math.round(x).toLocaleString("en-US");
export function format(rows, period) {
  const L = [`Usage by ${period} (from the CLIs' own reports)`];
  if (!rows.length) L.push("  no MESHAL team jobs recorded in this period");
  for (const r of rows) {
    L.push(`  ${r.period}  ${r.agent.padEnd(6)} jobs ${r.jobs} (ok ${r.ok}${r.limitHits ? `, usage limit hit ${r.limitHits}x` : ""}), ${r.minutes.toFixed(1)} min`);
    L.push(`      tokens: input ${n(r.input)}, cached input ${n(r.cached)}, output ${n(r.output)}`);
    L.push(r.costJobs ? `      cost: ~$${r.costUsd.toFixed(2)} list-price ESTIMATE from Claude Code for ${r.costJobs} job(s); on a subscription this is not billed`
      : `      cost: not reported by ${r.agent === "codex" ? "Codex" : "the CLI"} (on a ChatGPT plan, usage counts against plan limits)`);
  }
  L.push("  Plan limits remaining: not readable by programs. Claude Code: /usage. Codex: /status or chatgpt.com/codex/settings/usage.");
  L.push("  Actual charges: only on your Anthropic / OpenAI billing pages. MESHAL never buys credits or switches to a paid API by itself.");
  return L.join("\n");
}
