---
description: Emergency stop: deny every agent tool call in this project and end the team's workers
argument-hint: "[reason]"
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/cli/team.mjs" stop $ARGUMENTS`

Confirm to the owner that everything is stopped and that `meshal resume` (or /team-start after resume) continues the work; unfinished work stays on its meshal/task-* branch.
