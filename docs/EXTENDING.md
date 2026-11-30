# Extending MESHAL: skills, plugins, agents and MCP servers

MESHAL is an official Claude Code plugin marketplace. Every capability ships as a plugin under `plugins/<name>/`, so any component a Claude Code plugin supports can be added the same way. Projects enable each plugin separately with `meshal on <name>`.

## Rules for every addition

1. **Scan first:** `skillspector scan <path> --no-llm`. Anything not `SAFE` needs a line-by-line review and the owner's approval. Log it in `docs/skill-scans/LOG.md`.
2. **Licence:** the upstream licence must allow redistribution (MIT, Apache-2.0, BSD, ISC, MPL-2.0…), and its file is copied to `plugins/<name>/LICENSE`. Non-commercial or missing licences are not redistributed.
3. **No model or key settings:** a plugin never sets `model`, `env`, `apiKeyHelper` or `permissions`, and an MCP server never embeds a secret. Keys go through the user's own environment, with the owner's approval.
4. **Pin versions:** pin any tool a plugin installs (commit SHA or release tag, plus a constraints file) and any `npx` package it runs (`pkg@x.y.z`).
5. **Validate and version:** `claude plugin validate plugins/<name> --strict`, then `node scripts/build-catalog.mjs` and `node bin/meshal.mjs doctor`. Bump `version` in `plugin.json` on every change, then `meshal release`.

## Skills

Use `node bin/meshal.mjs add-skill <owner/repo> <skill> [--category name]`. It scans, checks the licence, packages the skill as `plugins/<skill>/` and rebuilds the catalog.

## Agents (subagents)

Put Markdown agent files in `plugins/<name>/agents/<agent>.md`, with front matter `name`, `description` and optional `tools` and `model`. Leave `model` out unless the owner approved one. Agents load only when used.

## MCP servers

Add `plugins/<name>/.mcp.json`:

```json
{ "mcpServers": { "example": { "command": "npx", "args": ["-y", "example-mcp@1.2.3"] } } }
```

Pin the package version. Never put tokens in the file; reference `${ENV_VAR}` instead and document the variable. The owner sets the value, never the library.

## Hooks

Add `plugins/<name>/hooks/hooks.json` and refer to scripts with `${CLAUDE_PLUGIN_ROOT}`. Keep SessionStart output short (it costs tokens every session); PreToolUse hooks cost none.

## Third-party plugins

**Preferred: reference, don't copy.** Add an entry to `catalog/external.json` with the official source pinned to a full commit SHA:
- `{"source":"git-subdir","url":...,"path":...,"ref":...,"sha":...}` for a plugin inside a larger repository.
- `{"source":"url","url":...,"sha":...}` for a plugin repository.

Then run `node scripts/build-catalog.mjs` and `node bin/meshal.mjs doctor`. To change only a setting (for example a read-only URL or a pinned package version), make a small wrapper in `plugins/<name>/` containing just that file, and explain it in `UPSTREAM.md`. Third-party catalogs may not use `claude-*` names, so list such plugins under a descriptive name.

Profiles, opt-in plugins (cost, conflict, licence) and what each plugin needs live in `catalog/meta.json`. A profile may not include an opt-in plugin.


Prefer referencing the author's own marketplace (like `--with-lemo` does) over copying it. If you copy it, the licence must allow redistribution and every file must be scanned.
