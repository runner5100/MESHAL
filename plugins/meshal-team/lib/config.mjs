// meshal-team configuration: modes, plans, budgets and quality weights. Stored in .project-memory/team.json
// (shared with the project through git; never holds secrets). Defaults are conservative: no paid API, no push.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// persistent-project-memory is a dependency. Find its library in the repo layout (plugins/<name>/) or in the
// documented install caches of Claude Code and Codex (<cache>/<marketplace>/<plugin>/<version>/).
export function memoryLibPath() {
  const candidates = [path.resolve(HERE, "../../persistent-project-memory/lib/core.mjs")];
  const caches = [
    path.resolve(HERE, "../../../persistent-project-memory"), // sibling plugin in the same marketplace cache
    path.join(os.homedir(), ".claude", "plugins", "cache", "meshal", "persistent-project-memory"),
    path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "plugins", "cache", "meshal", "persistent-project-memory"),
  ];
  for (const c of caches) {
    try {
      const versions = fs.readdirSync(c).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of versions) candidates.push(path.join(c, v, "lib", "core.mjs"));
    } catch {}
  }
  const found = candidates.find((f) => fs.existsSync(f));
  if (!found) throw new Error("meshal-team needs the persistent-project-memory plugin: meshal on persistent-project-memory");
  return found;
}
export const M = await import(pathToFileURL(memoryLibPath()).href);

// Execution modes (section 15). Collaboration per task is chosen from these limits by the router.
export const MODES = {
  economy:     { parallel: 1, crossReview: "critical", maxReviewRounds: 1, maxFixAttempts: 2, council: false, explore: false },
  balanced:    { parallel: 2, crossReview: "high",     maxReviewRounds: 2, maxFixAttempts: 3, council: false, explore: true },
  performance: { parallel: 3, crossReview: "high",     maxReviewRounds: 1, maxFixAttempts: 3, council: false, explore: true },
  "max-quality": { parallel: 2, crossReview: "all",    maxReviewRounds: 3, maxFixAttempts: 3, council: true,  explore: true },
  adaptive:    { parallel: 2, crossReview: "high",   maxReviewRounds: 2, maxFixAttempts: 3, council: true,  explore: true },
};
export const RISK_ORDER = ["low", "normal", "high", "critical"];

// Sensitive work (money, security, access, personal data): always independently reviewed when a second agent is
// available, and never accepted as "done" on unverified criteria. Detected from the task, not trusted to the plan alone.
const SENSITIVE_RX = /\b(pay(ment)?s?|price|pricing|money|monetary|discount|coupon|tax(es)?|vat|invoice|billing|refund|checkout|wallet|currency|balance|auth\w*|login|password|passcode|token|secret|credential|permission|role|session|encrypt\w*|security|personal data|pii|gdpr)\b|دفع|سعر|أسعار|خصم|ضريب|فاتور|مال|رصيد|كلمة المرور|صلاحي|تشفير|بيانات شخصية/i;
export function sensitive(task = {}) {
  return ["high", "critical"].includes(task.risk) || task.kind === "security" || SENSITIVE_RX.test(`${task.title || ""} ${(task.accept || []).join(" ")}`);
}
// Size of a task, for routing and learning: simple, medium or complex.
export function complexity(task = {}) {
  const w = Number(task.weight) || 1, files = (task.files || []).filter((f) => f !== ".none").length;
  return w >= 3 || files >= 5 || task.kind === "architecture" ? "complex" : w <= 1 && files <= 2 ? "simple" : "medium";
}

export const DEFAULTS = {
  mode: "adaptive", // Quality First Adaptive
  agents: {
    // plan: what the owner pays for. "api" is never used unless apiApproved is true (owner's explicit approval).
    claude: { enabled: true, plan: "subscription", apiApproved: false, maxTurns: 40, allowedTools: [
      "Read", "Edit", "Write", "MultiEdit", "Glob", "Grep",
      // package runners use --no-install: the project's own installed version, never a fresh registry download
      "Bash(npm run *)", "Bash(npm test*)", "Bash(npm ci*)", "Bash(npm install*)", "Bash(npx --no-install *)",
      "Bash(pnpm *)", "Bash(yarn *)", "Bash(node *)", "Bash(python* -m pytest*)", "Bash(pytest*)", "Bash(git status*)", "Bash(git diff*)", "Bash(git log*)", "Bash(ls*)",
    ] },
    codex: { enabled: true, plan: "subscription", apiApproved: false, network: false },
  },
  budgets: { maxTaskMinutes: 30, maxRunHours: 6, maxTokensPerTask: 2_000_000, maxTokensPerDay: null, limitCooldownMinutes: 60 },
  quality: {
    target: 95,
    weights: { code: 20, security: 20, tests: 20, design: 15, performance: 10, maintainability: 10, docs: 5 },
    checks: {}, // override detected commands: { test, lint, typecheck, build, design, performance }
  },
  parallel: null, // null = from mode
};

const file = (root) => path.join(M.memDir(root), "team.json");
function merge(a, b) {
  if (Array.isArray(b) || typeof b !== "object" || b === null) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in (a || {}) ? merge(a[k], v) : v;
  return out;
}
export function load(root) {
  let user = {};
  try { user = JSON.parse(fs.readFileSync(file(root), "utf8")); } catch {}
  const c = merge(DEFAULTS, user);
  if (!MODES[c.mode]) c.mode = "adaptive";
  return { ...c, limits: { ...MODES[c.mode], ...(c.parallel ? { parallel: c.parallel } : {}) } };
}
export function save(root, patch) {
  let user = {};
  try { user = JSON.parse(fs.readFileSync(file(root), "utf8")); } catch {}
  const next = merge(user, patch);
  const text = JSON.stringify(next, null, 2);
  if (M.scanSecrets(text).length) throw new Error("refused: team.json must not contain secrets");
  fs.mkdirSync(M.memDir(root), { recursive: true });
  fs.writeFileSync(file(root), text + "\n");
  return load(root);
}
