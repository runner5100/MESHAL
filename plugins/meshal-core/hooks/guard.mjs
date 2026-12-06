#!/usr/bin/env node
// MESHAL PreToolUse guard, active in every project that enables meshal-core.
// Bash commands and MCP tool calls are checked before they run:
//   block (exit 2)  - never allowed here (unscanned installs, Agent Reach logins, FreeLLMAPI, Serena's shell)
//   ask (JSON)      - needs the owner's approval each time (deploys, production data, writes to linked services)
//   allow (exit 0)  - everything else
// Works in Claude Code and in Codex (same hook contract). Codex has no "ask": it runs the tool when a hook
// returns ask (fails open), so in Codex, and for unattended MESHAL workers (MESHAL_WORKER=1), ask becomes deny.
// Emergency stop: while <git common dir>/meshal-stop exists (meshal stop), every command, edit and service call is denied.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let input = {};
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const tool = input?.tool_name || "Bash";
  const cmd = input?.tool_input?.command ?? "";
  const cwd = input?.cwd || process.cwd();
  const block = (why) => {
    process.stderr.write(`Blocked by MESHAL (meshal-core guard): ${why}\n`);
    process.exit(2);
  };
  const codex = typeof input?.turn_id === "string" || !!process.env.PLUGIN_ROOT;
  const worker = process.env.MESHAL_WORKER === "1";
  const ask = (why) => {
    if (codex || worker) {
      const where = worker ? "Unattended MESHAL workers cannot ask the owner" : "Codex hooks cannot ask the owner (an ask would let it run)";
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `MESHAL: ${why} ${where}, so it is denied. Report it to the owner; they run it or approve it in Claude Code.` },
      }));
      process.exit(0);
    }
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: `MESHAL: ${why} Needs the owner's approval.` },
    }));
    process.exit(0);
  };

  // ---------- emergency stop (meshal stop): shared by every worktree through the git common dir ----------
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, encoding: "utf8" });
  const stopFile = common.status === 0 ? path.join(common.stdout.trim(), "meshal-stop") : null;
  // The owner's own session may still look and resume (one plain command, no chaining); workers may not.
  const ownerControl = !worker && tool === "Bash" && /\b(meshal|team)(\.mjs)?\s+(resume|status|progress|usage)\b/.test(String(input?.tool_input?.command || "")) && !/[;&|`<>]|\$\(/.test(String(input?.tool_input?.command || ""));
  if (stopFile && fs.existsSync(stopFile) && !ownerControl) {
    let why = ""; try { why = fs.readFileSync(stopFile, "utf8").trim().slice(0, 200); } catch {}
    block(`the owner stopped all work in this project (meshal stop${why ? `: ${why}` : ""}). Do nothing else; resume with: meshal resume.`);
  }

  // ---------- MCP tools of linked services ----------
  if (tool.startsWith("mcp__")) {
    const [, server = "", name = ""] = tool.split("__");
    const svc = (server.match(/(supabase|vercel|github|sentry|serena)$/) || [])[1];
    if (!svc) process.exit(0);
    if (svc === "serena") {
      if (/shell|execute|command/i.test(name)) block("Serena's shell tool bypasses the command checks; use the Bash tool instead.");
      process.exit(0); // Serena's symbol tools only read or edit files in the project, like Read/Edit
    }
    if (svc === "github" && (name === "issue_read" || name === "pull_request_read")) {
      // The GitHub server multiplexes these reads under method arguments.
      const methods = name === "issue_read"
        ? ["get", "get_comments", "get_sub_issues"]
        : ["get", "get_diff", "get_files", "get_commits", "get_comments", "get_review_comments", "get_reviews"];
      if (!methods.includes(input?.tool_input?.method)) ask(`"${name}" on github has an unrecognized method.`);
      process.exit(0);
    }
    const readOnly = /^(list|get|search|fetch|read|find|describe|show|retrieve|view|lookup|check|whoami|count|explain|resolve|query_docs|search_docs)(_|$)/i;
    if (!readOnly.test(name)) ask(`"${name}" on ${svc} may change data, deploy, or spend money.`);
    process.exit(0);
  }
  if (tool !== "Bash") process.exit(0);

  // ---------- unattended workers: git history and publishing belong to the coordinator and the owner ----------
  if (worker && /\bgit\s+(push|merge|rebase|reset\s+--hard|clean\s+-\w*f|branch\s+-D|tag|commit|checkout\s+(main|master)\b|switch\s+(main|master)\b|worktree|filter-branch|update-ref)\b/.test(cmd)) {
    block("MESHAL workers do not commit, push, merge or rewrite git history: the coordinator commits your work after review and the quality gate.");
  }

  // ---------- paid API and team stop controls are the owner's ----------
  if (/\b(meshal|team)(\.mjs)?\b[^\n;&|]*--approve-api\b/.test(cmd) || /--plan[ =]api\b/.test(cmd) && /\b(meshal|team)(\.mjs)?\s+agent\b/.test(cmd)) {
    ask("Switching an agent to a paid API (billed per token) changes cost.");
  }
  if (worker && /\b(meshal|team)(\.mjs)?\s+(resume|start|mode|agent)\b/.test(cmd)) block("MESHAL workers do not control the team run.");

  // ---------- Bash ----------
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
      : "skills are added centrally in the MESHAL repository (node bin/meshal.mjs add-skill), then enabled here with: meshal on <skill> (docs/USAGE.md in runner5100/MESHAL).");
  }
  // Plugins carry hooks and code: only MESHAL's own plugins may be installed directly.
  const pluginInstall = /\bclaude\s+plugins?\s+(install|i|marketplace\s+add)\b/.test(cmd);
  const meshalTarget = /@meshal\b|runner5100\/MESHAL\b/i.test(cmd);
  if (pluginInstall && !(single && meshalTarget)) {
    block("third-party plugins need a SkillSpector scan (skillspector scan <path> --no-llm) and the owner's approval; ask the owner to run the install. MESHAL plugins: meshal on <skill>.");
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
  // 4. Deploys, production data and account changes need the owner's approval.
  const askRules = [
    [/(^|[;&|]\s*)(npx\s+|bunx\s+)?vercel(\s+(--prod|--yes|-y|--prebuilt|\.))*\s*($|[;&|])/, "a bare `vercel` command deploys."],
    [/\bvercel\s+(deploy|promote|rollback|redeploy|remove|rm|alias|domains|dns|certs|link|teams|env\s+(add|rm|remove|update|pull)|project\s+(add|rm|remove)|integration\s+add|blob\s+(put|del)|flags\s+(create|set|enable|disable|rollout|archive|rm))\b/, "this Vercel command deploys, pulls secrets or changes the account."],
    [/\bsupabase\s+(db\s+(push|reset)|migration\s+(up|repair|squash)|functions\s+(deploy|delete)|secrets\s+(set|unset)|projects\s+(create|delete)|branches\s+(create|delete)|storage\s+(rm|cp|mv)|link)\b/, "this Supabase command changes a real database, functions or secrets."],
    [/\b(prisma\s+(migrate\s+(deploy|reset|resolve)|db\s+(push|execute))|drizzle-kit\s+(push|migrate)|knex\s+migrate|sequelize(-cli)?\s+db:migrate)\b/, "this command migrates a database."],
    [/\bgh\s+(pr\s+merge|release\s+(create|delete|edit|upload)|repo\s+(create|delete|edit|rename|archive)|secret\s+(set|delete)|variable\s+(set|delete)|workflow\s+(run|enable|disable))\b/, "this GitHub command publishes or changes the repository."],
    [/\bgh\s+api\b[^\n;&|]*(-X|--method)\s*(POST|PUT|PATCH|DELETE)\b/i, "this GitHub API call writes."],
    [/\bcurl\b[^\n;&|]*((-X|--request)\s*(POST|PUT|PATCH|DELETE)|\s(-d|--data[\w-]*)\s)[^\n;&|]*(sentry\.io|api\.vercel\.com|supabase\.(co|com)|api\.github\.com)/i, "this request writes to Sentry, Vercel, Supabase or GitHub."],
  ];
  for (const [re, why] of askRules) if (re.test(cmd)) ask(why);
  process.exit(0);
});
