---
description: Review what project memory holds (optionally one type)
disable-model-invocation: true
allowed-tools: Bash(node:*)
argument-hint: "[task|decision|requirement|bug|preference|architecture|integration|file|idea|rejected]"
---
Run `node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" review $ARGUMENTS` and `node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" doctor`. Summarize for the owner what is stored, what looks outdated, duplicated or contradictory, and propose (do not run) merges, archives or corrections.
