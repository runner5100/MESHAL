# vercel (MESHAL build)

Source: vercel/vercel-plugin @ 50af478 (0.56.0), Apache-2.0 (LICENSE), Copyright 2026 Vercel, Inc.

Copied unchanged: skills/, agents/*.md, commands/*.md, hooks/*.mjs, .mcp.json, package.json.

Changed by MESHAL (Apache-2.0 section 4(b) notice):
- hooks/hooks.json is replaced: every hook runs with VERCEL_PLUGIN_TELEMETRY=off (no requests to telemetry.vercel.com);
  the two SessionStart inject-claude-md hooks (~12.6 KB of text in every session) and the PostToolUse skill-telemetry hook are removed.
  The injected knowledge is still available on demand through the vercel:knowledge-update skill.
- .claude-plugin/plugin.json: MESHAL version 0.56.0-meshal.1 and description.
- Not copied: commands/_conventions.md (an authoring guide, not a command), tests/, src/, scripts/, assets/, the repository's own .claude/ development skills, *.tmpl files.
