#!/usr/bin/env node
// SessionStart: give Claude the few MESHAL rules (kept short on purpose: skills load their full
// instructions only when used), and install SkillSpector in the background if it is missing.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.env.CLAUDE_PLUGIN_ROOT || path.dirname(path.dirname(new URL(import.meta.url).pathname));
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd} || test -x "$HOME/.local/bin/${cmd}"`], { stdio: "ignore" }).status === 0;

if (!has("skillspector")) {
  const log = path.join(os.homedir(), ".cache", "meshal", "skillspector-install.log");
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, "a");
  spawn("bash", [path.join(root, "scripts", "install-skillspector.sh")], { detached: true, stdio: ["ignore", out, out] }).unref();
}

const context = [
  "MESHAL library rules (from the meshal-core plugin; the project's own CLAUDE.md wins where it is stricter):",
  "- Pick skills by task; for the routing table invoke the meshal-router skill. Skill names are plugin:skill (e.g. ponytail:ponytail-review).",
  "- Never change model settings or API keys without the owner's explicit approval. Never bypass network or permission limits.",
  "- New skills are added only in the central MESHAL repository (scanned with SkillSpector); a hook blocks direct installs here.",
  "- Agent Reach is public reading only: no login, no browser cookies, no keys. FreeLLMAPI stays uninstalled until the owner approves.",
  "- Lemo-OpusCar styles are non-commercial (CC-BY-NC-4.0): never use them in commercial projects; ask if unsure.",
  "- Start security-audit or ponytail-audit on a project only after the owner approves.",
].join("\n");

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
