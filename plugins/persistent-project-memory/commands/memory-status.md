---
description: Project memory status (progress, counts, handoff, health, start-up budget)
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" status`

Report this status to the owner briefly in their language. Do not load other memory files.
