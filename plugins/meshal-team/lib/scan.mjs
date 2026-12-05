// Completion scan (section 11): finds signs of unfinished work in source files. Pattern-based and honest about it:
// each hit is a lead to check, with file and line, never a verdict on its own.
import fs from "node:fs";
import path from "node:path";
import { git } from "./board.mjs";

const SRC = /\.(m?[jt]sx?|cjs|vue|svelte|astro|html?|py|rb|go|php|java|kt|swift|cs|dart|rs)$/i;
const SKIP = /(^|\/)(node_modules|dist|build|out|\.next|\.nuxt|coverage|vendor|\.git|\.project-memory|__snapshots__)(\/|$)|\.min\.|(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?|__mocks__|stories)(\/|$)|\.(test|spec|stories)\.[a-z]+$/i;

export const RULES = [
  { kind: "not-implemented", severity: "high", rx: /throw new Error\(\s*["'`]not implemented|NotImplementedError|raise NotImplementedError|unimplemented!\(|todo!\(/i },
  { kind: "dead-button", severity: "high", rx: /on(Click|Press|Submit)=\{\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\}|onclick=["']\s*["']/i },
  { kind: "dead-link", severity: "medium", rx: /href=["'](#|javascript:void\(0\);?)?["']/i },
  { kind: "placeholder-text", severity: "medium", rx: /lorem ipsum|coming soon|under construction|قريبًا|قريبا|قيد الإنشاء/i },
  { kind: "mock-data", severity: "medium", rx: /\b(mock|fake|dummy|sample)_?(data|users?|items?|products?|orders?|customers?|response)\b/i },
  { kind: "hardcoded-localhost", severity: "medium", rx: /https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i },
  { kind: "todo", severity: "low", rx: /\b(TODO|FIXME|XXX|HACK)\b/ },
];

export function sourceFiles(root) {
  const tracked = git(root, "ls-files") || "", untracked = git(root, "ls-files", "-o", "--exclude-standard") || "";
  return [...new Set(`${tracked}\n${untracked}`.split("\n").filter(Boolean))].filter((f) => SRC.test(f) && !SKIP.test(f));
}

export function scan(root, files = sourceFiles(root), { max = 400 } = {}) {
  const out = [];
  for (const f of files) {
    if (!SRC.test(f) || SKIP.test(f)) continue;
    const abs = path.join(root, f);
    let text; try { const st = fs.statSync(abs); if (st.size > 512000) continue; text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    text.split("\n").forEach((line, i) => {
      for (const r of RULES) if (r.rx.test(line)) { out.push({ file: f, line: i + 1, kind: r.kind, severity: r.severity, text: line.trim().slice(0, 140) }); break; }
    });
    if (out.length >= max) break;
  }
  return out;
}

export function summary(findings) {
  const by = {};
  for (const f of findings) by[f.kind] = (by[f.kind] || 0) + 1;
  return by;
}
