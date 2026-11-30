#!/usr/bin/env node
// PreToolUse guard for Bash commands in this repository (see CLAUDE.md, "Rules that are enforced").
// Exit 2 blocks the command and shows the reason to Claude; exit 0 lets it run.
let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let cmd = "";
  try {
    cmd = JSON.parse(raw)?.tool_input?.command ?? "";
  } catch {
    process.exit(0);
  }
  const block = (why) => {
    process.stderr.write(`Blocked by .claude/hooks/guard.mjs: ${why}\n`);
    process.exit(2);
  };
  // The wrapper counts only as a single command: no chaining another install after it.
  const viaWrapper = /^\s*(bash\s+|sh\s+)?(\.\/)?scripts\/safe-install-skill\.sh\b/.test(cmd) && !/[;&|\n`]|\$\(/.test(cmd);

  // 1. Every skill goes through the SkillSpector scan first.
  if (!viaWrapper && /\bskills(@[\w.-]+)?\s+(add|install|i)\b/.test(cmd)) {
    block("install skills only with scripts/safe-install-skill.sh <source> <skill>, which scans them with SkillSpector first.");
  }
  // Plugins and marketplaces carry hooks and code: scan them, then the owner approves and installs.
  if (/\bclaude\s+plugin\s+(install|i|marketplace\s+add)\b/.test(cmd)) {
    block("plugins need a SkillSpector scan (skillspector scan <path> --no-llm) and the owner's approval; ask the owner to run the install.");
  }
  // 2. Agent Reach stays logged out: no logins, no cookie import from local browsers, no keys.
  if (/\bagent-reach\s+(login|configure)\b/.test(cmd) || /\bagent-reach\s+browser\s+(use|profiles)\b/.test(cmd)) {
    block("Agent Reach logins, browser cookie reuse and key configuration are disabled in this repository.");
  }
  // 3. FreeLLMAPI is deferred: it changes model endpoints and needs API keys.
  // Matches running or installing it (npx/npm/docker/git clone/its installer, or the CLI itself), not text mentioning it.
  if (/\b(npx|npm|pnpm|yarn|bunx?|docker|podman)\b[^\n;&|]*\bfreellmapi\b/i.test(cmd) ||
      /freellmapi\.co\/install/i.test(cmd) ||
      /\bgit\s+clone\b[^\n;&|]*freellmapi/i.test(cmd) ||
      /(^|[;&|]\s*)freellmapi\b/i.test(cmd)) {
    block("FreeLLMAPI installation is deferred until the owner approves it (it changes model settings and API keys).");
  }
  process.exit(0);
});
