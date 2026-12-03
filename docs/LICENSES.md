# Licences of redistributed components

Checked on 2026-11-30 against each upstream repository's licence file. Every plugin keeps its upstream licence in `plugins/<name>/LICENSE`. Skill files are redistributed unchanged.

| Plugin | Upstream | Licence | Notes |
|---|---|---|---|
| find-skills | vercel-labs/skills | MIT | |
| frontend-design | anthropics/skills | Apache-2.0 | licence file ships inside the skill |
| canvas-design | anthropics/skills | Apache-2.0 | bundled fonts keep their SIL OFL licence files in `canvas-fonts/` |
| ui-ux-pro-max | nextlevelbuilder/ui-ux-pro-max-skill | MIT | |
| writing-plans | obra/superpowers | MIT | |
| test-driven-development | obra/superpowers | MIT | |
| hyperframes | heygen-com/hyperframes | Apache-2.0 | the skill runs `npx hyperframes` (not pinned by the skill; telemetry can be turned off) |
| security-audit | cloudflare/security-audit-skill | MIT | |
| skill-inspector | NVIDIA/skillspector | Apache-2.0 | |
| ponytail, ponytail-audit, ponytail-debt, ponytail-gain, ponytail-help, ponytail-review | DietrichGebert/ponytail | MIT | |
| agent-reach | Panniantong/agent-reach | MIT | MESHAL adds its own install hook; the skill files are unchanged |
| meshal-core | runner5100/MESHAL | none chosen yet | the owner's own code; no licence file has been added |
| supabase (skills copied) | supabase-community/supabase-plugin (skills from supabase/agent-skills) | MIT | Copyright (c) 2026 Supabase; MESHAL changes only the MCP URL |
| security-guidance (hooks copied, warnings-only) | anthropics/claude-plugins-official @ 0fbfda5 | Apache-2.0 | hooks.json replaced by MESHAL (changes listed in UPSTREAM.md, as Apache-2.0 §4(b) requires) |
| vercel (copied, telemetry off) | vercel/vercel-plugin @ 50af478 | Apache-2.0 | Copyright 2026 Vercel, Inc.; hooks.json replaced by MESHAL (changes listed in UPSTREAM.md) |
| luxury-web-design | runner5100/MESHAL | none chosen yet | the owner's own skill |
| persistent-project-memory | runner5100/MESHAL | none chosen yet | the owner's own plugin |
| github, playwright, serena | MESHAL configuration only | n/a | no third-party files copied; Serena itself (run, not copied) is GPL-3.0-or-later; @playwright/mcp is Apache-2.0 |

## Referenced, not copied (installed from their official source at a pinned commit)

| Plugin | Source | Licence |
|---|---|---|
| context7, feature-dev, pr-review-toolkit, automation-recommender (claude-code-setup), typescript-lsp, ralph-loop | anthropics/claude-plugins-official @ 0fbfda5 | Apache-2.0 |
| sentry | getsentry/plugin-claude @ 73e5354 | MIT |

**Not redistributed:** Lemo-OpusCar (its Markdown, including every `STYLE.md`, is CC-BY-NC-4.0). It is referenced from its own marketplace only with `meshal enable --with-lemo`, for non-commercial projects.
