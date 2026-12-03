---
description: Check project memory health (secrets, conflicts, contradictions, duplicates, stale handoff, other-project data)
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" doctor --fix`

Explain each problem and warning to the owner and propose the fix. Never remove information without the owner's approval, except sensitive data, which must be purged (`forget <id> --purge`) right away and reported.
