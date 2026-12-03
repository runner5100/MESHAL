---
description: Save progress to project memory now and rewrite HANDOFF.md
disable-model-invocation: true
allowed-tools: Bash(node:*)
argument-hint: "[short note about the current task]"
---
Save the current state of this session to project memory with node "${CLAUDE_PLUGIN_ROOT}/bin/memory.mjs":

1. Record only what a future session needs and that is not already stored: decisions (`add decision "..." --why "..."`), tasks finished or added (`done <id>` / `add task "..."`), bugs with cause and fix, rejected ideas (`add rejected "..." --why "..."`), important files (`add file <path> --role "..."`).
2. Then run: `save --task "<current task>" --done "<a; b>" --pending "<c; d>" --next "<next step>"` (use the owner's note if given: $ARGUMENTS).
3. Never store secrets, passwords, tokens, .env contents, customer or payment data. Tell the owner in one line what was saved and whether memory files need committing.
