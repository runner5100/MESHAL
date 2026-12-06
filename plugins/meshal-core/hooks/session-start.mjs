#!/usr/bin/env node
// SessionStart: give Claude the few MESHAL rules (kept short on purpose: skills load their full
// instructions only when used, MCP tools load on demand), and install pinned tools in the background:
// SkillSpector always, the TypeScript language server only when typescript-lsp@meshal is on here.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TSLS = "typescript-language-server@6.1.0";
const TS = "typescript@6.0.3";
const root = process.env.CLAUDE_PLUGIN_ROOT || path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
const cwd = input.cwd || process.cwd();
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd} || test -x "$HOME/.local/bin/${cmd}"`], { stdio: "ignore" }).status === 0;
const logDir = path.join(os.homedir(), ".cache", "meshal");
const background = (cmd, args, logName) => {
  fs.mkdirSync(logDir, { recursive: true });
  const out = fs.openSync(path.join(logDir, logName), "a");
  spawn(cmd, args, { detached: true, stdio: ["ignore", out, out] }).unref();
};
const enabledHere = (id) => [".claude/settings.json", ".claude/settings.local.json"].some((f) => {
  try { return JSON.parse(fs.readFileSync(path.join(cwd, f), "utf8"))?.enabledPlugins?.[id] === true; } catch { return false; }
});

if (!has("skillspector")) background("bash", [path.join(root, "scripts", "install-skillspector.sh")], "skillspector-install.log");
if (enabledHere("typescript-lsp@meshal") && !has("typescript-language-server") && has("npm")) {
  background("npm", ["install", "-g", "--no-fund", "--no-audit", TSLS, TS], "typescript-lsp-install.log");
}

const context = [
  "MESHAL library rules (from the meshal-core plugin; the project's own CLAUDE.md wins where it is stricter):",
  "- Pick skills and plugins by task; for the routing table invoke the meshal-router skill. Names are plugin:skill (e.g. ponytail-review:ponytail-review).",
  "- Never change model settings or API keys without the owner's explicit approval. Never bypass network or permission limits.",
  "- Supabase, Vercel, GitHub and Sentry start read-only: ask the owner before writing data, migrating a real database or deploying.",
  "- New skills are added only in the central MESHAL repository (scanned with SkillSpector); a hook blocks direct installs here.",
  "- Agent Reach is public reading only. FreeLLMAPI stays uninstalled. Lemo-OpusCar styles are non-commercial only.",
  "- Ralph loops are capped (iterations, output tokens, minutes). Start security-audit or ponytail-audit only after the owner approves.",
].join("\n");

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
