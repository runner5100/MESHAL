---
description: Remove an item from active project memory (optionally purge its content)
disable-model-invocation: true
allowed-tools: Bash(node:*)
argument-hint: "<item id> [--purge]"
---
Show the owner the item first (`node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" search <id>`). Then run `node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs" forget $ARGUMENTS`. Use --purge only for sensitive data stored by mistake (it rewrites the log; if the memory was already pushed, tell the owner the git history still contains it).
