---
description: Run Claude Code and Codex as one team on a goal (plans, builds in parallel, reviews, gates, merges locally)
argument-hint: "\"goal\" [--mode adaptive|economy|balanced|performance|max-quality] [--only claude|codex]"
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/cli/team.mjs" doctor`

If the checks above are fine, start the run in the background with `node "${CLAUDE_PLUGIN_ROOT}/cli/team.mjs" start $ARGUMENTS --detach`, then follow it with `status` and report progress to the owner in their language. Stop and ask only for business decisions, extra cost or sensitive operations.
