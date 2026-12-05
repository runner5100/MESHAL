---
description: Team run state, agents' availability, real progress and blocked tasks
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/cli/team.mjs" status`

Summarise for the owner: what is done and verified, done but not verified, in progress, blocked (why), not started, and what needs their decision.
