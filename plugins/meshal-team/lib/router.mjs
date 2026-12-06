// Model router (section 5) and collaboration choice (section 6). Plain rules plus measured results:
// no model is assumed better. Every agent starts from the same neutral prior and moves only with recorded
// outcomes of real runs (first-try quality-gate pass, fix attempts, minutes, tokens) for that kind of task.
import { RISK_ORDER, sensitive, complexity } from "./config.mjs";

const MODE_WEIGHTS = {
  economy: { q: 0.4, s: 0.1, c: 0.5 }, balanced: { q: 0.5, s: 0.25, c: 0.25 }, performance: { q: 0.45, s: 0.45, c: 0.1 },
  "max-quality": { q: 0.85, s: 0.1, c: 0.05 }, adaptive: { q: 0.6, s: 0.25, c: 0.15 },
};

// Performance record per agent, task kind and task size, from "outcome" run records.
export function perf(runs) {
  const table = {};
  for (const r of runs.filter((r) => r.type === "outcome" && r.agent)) {
    const kind = r.taskKind || "feature";
    for (const key of [...(r.taskSize ? [`${r.agent}|${kind}|${r.taskSize}`] : []), `${r.agent}|${kind}`, `${r.agent}|*`]) {
      const p = (table[key] ||= { n: 0, firstPass: 0, done: 0, attempts: 0, minutes: 0, tokens: 0 });
      p.n++; p.firstPass += r.firstTryPass ? 1 : 0; p.done += r.final === "done" ? 1 : 0;
      p.attempts += r.attempts || 1; p.minutes += r.minutes || 0; p.tokens += r.tokens || 0;
    }
  }
  return table;
}
// Most specific record with enough data: kind and size, then kind, then the agent overall.
function stats(table, agent, kind, size) {
  const ks = size && table[`${agent}|${kind}|${size}`], k = table[`${agent}|${kind}`], all = table[`${agent}|*`];
  const src = ks && ks.n >= 2 ? ks : k && k.n >= 2 ? k : all || k;
  if (!src) return { n: 0, quality: 0.5, minutes: null, tokens: null, basis: "no results yet" };
  const basis = src === ks ? `${kind}/${size}` : src === k ? kind : "all kinds";
  return { n: ks?.n || k?.n || 0, quality: (src.firstPass + 1) / (src.n + 2), minutes: src.minutes / src.n, tokens: src.tokens / src.n, basis };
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
  const kind = task.kind || "feature", size = complexity(task);
  const cands = Object.keys(avail).filter((a) => avail[a].ok);
  if (!cands.length) return null;
  const scored = cands.map((a) => {
    const s = stats(table, a, kind, size);
    const speed = s.minutes == null ? 0.5 : 1 / (1 + s.minutes / 15);
    const cost = s.tokens == null ? 0.5 : 1 / (1 + s.tokens / 500000);
    let score = w.q * s.quality + w.s * speed + w.c * cost;
    const reasons = [`quality ${s.quality.toFixed(2)} (${s.basis}; ${s.n} ${kind}/${size} run(s))`];
    if (cfg.limits.explore && s.n < 2) { score += 0.05; reasons.push("few results for this kind yet: collecting evidence"); }
    if (load[a]) { score -= 0.1 * load[a]; reasons.push(`${load[a]} task(s) already running`); }
    if (task.owner === a) { score += 1; reasons.push("assigned by the plan"); }
    if (task.avoid === a) { score -= 0.5; reasons.push("failed this task before"); }
    return { agent: a, score, reasons };
  }).sort((x, y) => y.score - x.score || x.agent.localeCompare(y.agent));
  return scored[0];
}

// How the two agents work on one task. Default (adaptive) = Quality First: review where it pays, not everywhere.
//   single           one agent: simple or ordinary work that is not sensitive (the gate still runs the project's checks)
//   agent+reviewer   the other agent reviews: sensitive work (money, security, access, data), high risk, or complex work
//   deep             review rounds plus a design council: critical risk, or complex work that is sensitive or architectural
// Parallel Team (independent tasks on both agents at once) is decided by the scheduler; Automatic Fallback
// (usage limit, sign-in problem, time-out: the other agent continues the same worktree) by the task runner.
export function collaboration(task, cfg, avail, builder) {
  const others = Object.keys(avail).filter((a) => avail[a].ok && a !== builder);
  const rank = RISK_ORDER.indexOf(task.risk || "normal"), size = complexity(task), sens = sensitive(task);
  const need = { all: 0, normal: 1, high: 2, critical: 3 }[cfg.limits.crossReview] ?? 2;
  const base = { sensitive: sens, size, fixAttempts: cfg.limits.maxFixAttempts };
  if (!others.length) {
    const why = Object.values(avail).some((v) => !v.ok) ? " (the other agent is unavailable)" : "";
    return { ...base, mode: `single${why}`, reviewer: null, council: false, rounds: 0 };
  }
  const deep = rank >= 3 || (size === "complex" && (sens || rank >= 2 || task.kind === "architecture"));
  const reviewed = deep || sens || rank >= need || size === "complex" || ["security", "architecture"].includes(task.kind);
  if (!reviewed) return { ...base, mode: "single", reviewer: null, council: false, rounds: 0 };
  return { ...base, mode: deep ? "deep-collaboration" : "agent+reviewer", reviewer: others[0],
    council: deep && !!cfg.limits.council && (task.kind === "architecture" || size === "complex"),
    rounds: deep ? cfg.limits.maxReviewRounds : Math.min(1, cfg.limits.maxReviewRounds) };
}
