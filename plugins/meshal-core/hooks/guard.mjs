#!/usr/bin/env node
// MESHAL PreToolUse guard for Bash commands, active in every project that enables meshal-core.
// Exit 2 blocks the command and shows the reason to Claude; exit 0 lets it run.
import fs from "node:fs";
import path from "node:path";

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let input = {};
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const cmd = input?.tool_input?.command ?? "";
  const cwd = input?.cwd || process.cwd();
  const block = (why) => {
    process.stderr.write(`Blocked by MESHAL (meshal-core guard): ${why}\n`);
    process.exit(2);
  };

  // Is this the central MESHAL library itself? (its marketplace manifest is named "meshal")
  const isLibrary = (() => {
    let dir = cwd;
    for (let i = 0; i < 20; i++) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "marketplace.json"), "utf8"));
        if (m?.name === "meshal") return true;
      } catch {}
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    return false;
  })();
  const single = !/[;&|\n`]|\$\(/.test(cmd); // one command, nothing chained after it
  const centralInstall = single && (
    /^\s*(bash\s+|sh\s+)?(\.\/)?scripts\/safe-install-skill\.sh\b/.test(cmd) ||
    /^\s*(node\s+)?(\.\/)?bin\/meshal(\.mjs)?\s+add-skill\b/.test(cmd));

  // 1. Skills are added only in MESHAL, after a SkillSpector scan.
  if (/\bskills(@[\w.-]+)?\s+(add|install|i)\b/.test(cmd) && !(isLibrary && centralInstall)) {
    block(isLibrary
      ? "add skills with: node bin/meshal.mjs add-skill <owner/repo> <skill> (it scans with SkillSpector first)."
      : "skills are added centrally in the MESHAL repository (node bin/meshal.mjs add-skill), then enabled here with: npx -y github:runner5100/MESHAL on <skill>.");
  }
  // Plugins carry hooks and code: only MESHAL's own plugins may be installed directly.
  const pluginInstall = /\bclaude\s+plugins?\s+(install|i|marketplace\s+add)\b/.test(cmd);
  const meshalTarget = /@meshal\b|runner5100\/MESHAL\b/i.test(cmd);
  if (pluginInstall && !(single && meshalTarget)) {
    block("third-party plugins need a SkillSpector scan (skillspector scan <path> --no-llm) and the owner's approval; ask the owner to run the install. MESHAL plugins: npx -y github:runner5100/MESHAL on <skill>.");
  }
  // 2. Agent Reach stays logged out: no logins, no cookie import from local browsers, no keys.
  if (/\bagent-reach\s+(login|configure)\b/.test(cmd) || /\bagent-reach\s+browser\s+(use|profiles)\b/.test(cmd)) {
    block("Agent Reach logins, browser cookie reuse and key configuration are disabled.");
  }
  // 3. FreeLLMAPI is deferred: running or installing it (not text that mentions it).
  if (/\b(npx|npm|pnpm|yarn|bunx?|docker|podman)\b[^\n;&|]*\bfreellmapi\b/i.test(cmd) ||
      /freellmapi\.co\/install/i.test(cmd) ||
      /\bgit\s+clone\b[^\n;&|]*freellmapi/i.test(cmd) ||
      /(^|[;&|]\s*)freellmapi\b/i.test(cmd)) {
    block("FreeLLMAPI installation is deferred until the owner approves it (it changes model settings and API keys).");
  }
  process.exit(0);
});
