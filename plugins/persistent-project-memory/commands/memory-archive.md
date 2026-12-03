---
description: Archive old, finished items so they stop loading at session start
disable-model-invocation: true
allowed-tools: Bash(node:*)
argument-hint: "[item ids] [--older-than 30]"
---
Archive with `node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" archive $ARGUMENTS` (no ids: done tasks, fixed bugs, met requirements and superseded decisions older than the limit). Archived items stay searchable with `search --all`. Report how many were archived.
