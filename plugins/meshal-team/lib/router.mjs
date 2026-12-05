// Model router (section 5) and collaboration choice (section 6). Plain rules plus measured results:
// no model is assumed better. Every agent starts from the same neutral prior and moves only with recorded
// outcomes of real runs (first-try quality-gate pass, fix attempts, minutes, tokens) for that kind of task.
import { RISK_ORDER } from "./config.mjs";

const MODE_WEIGHTS = {
  economy: { q: 0.4, s: 0.1, c: 0.5 }, balanced: { q: 0.5, s: 0.25, c: 0.25 }, performance: { q: 0.45, s: 0.45, c: 0.1 },
  "max-quality": { q: 0.85, s: 0.1, c: 0.05 }, adaptive: { q: 0.6, s: 0.25, c: 0.15 },
};

// Performance record per agent and task kind, from "outcome" run records.
export function perf(runs) {
  const table = {};
  for (const r of runs.filter((r) => r.type === "outcome" && r.agent)) {
    for (const key of [`${r.agent}|${r.taskKind || "feature"}`, `${r.agent}|*`]) {
      const p = (table[key] ||= { n: 0, firstPass: 0, done: 0, attempts: 0, minutes: 0, tokens: 0 });
      p.n++; p.firstPass += r.firstTryPass ? 1 : 0; p.done += r.final === "done" ? 1 : 0;
      p.attempts += r.attempts || 1; p.minutes += r.minutes || 0; p.tokens += r.tokens || 0;
    }
  }
  return table;
}
function stats(table, agent, kind) {
  const k = table[`${agent}|${kind}`], all = table[`${agent}|*`];
  const src = k && k.n >= 2 ? k : all || k; // fall back to the agent's overall record while a kind has little data
  if (!src) return { n: 0, quality: 0.5, minutes: null, tokens: null };
  return { n: k?.n || 0, quality: (src.firstPass + 1) / (src.n + 2), minutes: src.minutes / src.n, tokens: src.tokens / src.n };
}

// Who can work right now: installed, enabled, signed in (or unknown), not cooling down after a usage limit,
// and allowed by the owner's plan (a paid API only with explicit approval).
export function availability(cfg, probe, runtime, now = Date.now()) {
  const out = {};
  for (const a of ["claude", "codex"]) {
    const c = cfg.agents[a] || {}, p = probe[a] || {};
    const cooldown = runtime.cooldown?.[a] && Date.parse(runtime.cooldown[a]) > now ? runtime.cooldown[a] : null;
    const why = !c.enabled ? (c.onlyOff ? "not selected for this run (--only)" : "disabled in team.json") : c.plan === "none" ? "plan: none" : (c.plan === "api" && !c.apiApproved) ? "paid API not approved by the owner"
      : !p.installed ? "CLI not installed" : p.signedIn === "no" ? "not signed in" : (p.signedIn === "api-key" && !c.apiApproved) ? "signed in with an API key (paid) without the owner's approval"
      : cooldown ? `usage limit: cooling down until ${cooldown}` : null;
    out[a] = { ok: !why, why };
  }
  return out;
}

export function choose(task, cfg, { table, avail, load = {} }) {
  const w = MODE_WEIGHTS[cfg.mode] || MODE_WEIGHTS.adaptive;
  const kind = task.kind || "feature";
  const cands = Object.keys(avail).filter((a) => avail[a].ok);
  if (!cands.length) return null;
  const scored = cands.map((a) => {
    const s = stats(table, a, kind);
    const speed = s.minutes == null ? 0.5 : 1 / (1 + s.minutes / 15);
    const cost = s.tokens == null ? 0.5 : 1 / (1 + s.tokens / 500000);
    let score = w.q * s.quality + w.s * speed + w.c * cost;
    const reasons = [`quality ${s.quality.toFixed(2)} from ${s.n} ${kind} run(s)`];
    if (cfg.limits.explore && s.n < 2) { score += 0.05; reasons.push("few results for this kind yet: collecting evidence"); }
    if (load[a]) { score -= 0.1 * load[a]; reasons.push(`${load[a]} task(s) already running`); }
    if (task.owner === a) { score += 1; reasons.push("assigned by the plan"); }
    if (task.avoid === a) { score -= 0.5; reasons.push("failed this task before"); }
    return { agent: a, score, reasons };
  }).sort((x, y) => y.score - x.score || x.agent.localeCompare(y.agent));
  return scored[0];
}

// How the two agents work on one task (section 6). Default mode is Quality First Adaptive.
export function collaboration(task, cfg, avail, builder) {
  const others = Object.keys(avail).filter((a) => avail[a].ok && a !== builder);
  const rank = RISK_ORDER.indexOf(task.risk || "normal");
  const need = { all: 0, normal: 1, high: 2, critical: 3 }[cfg.limits.crossReview] ?? 1;
  const reviewer = others.length && (rank >= need || ["security", "architecture"].includes(task.kind)) ? others[0] : null;
  const council = cfg.limits.council && others.length > 0 && task.kind === "architecture";
  const mode = !others.length ? (Object.values(avail).some((v) => !v.ok) ? "single (the other agent is unavailable)" : "single")
    : council ? "technical-council" : rank >= 2 && reviewer ? "maximum-quality" : reviewer ? "cross-model-review" : "single";
  return { mode, reviewer, council, rounds: cfg.limits.maxReviewRounds, fixAttempts: cfg.limits.maxFixAttempts };
}
