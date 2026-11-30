# Changelog

## v1.1.0 (2026-11-30)

13 plugins for EXEC AI and future projects, the `exec-ai` profile, and stronger safety rules. v1.0.0 is unchanged and still available.

- **New plugins**, each enabled on its own:
  - **Pinned to exact commits of their official sources:** context7, feature-dev, pr-review-toolkit, automation-recommender (Anthropic's claude-code-setup), typescript-lsp, ralph-loop, security-guidance, vercel, sentry.
  - **MESHAL wrappers** that change only a setting: supabase (MCP `read_only=true`, upstream skills unchanged), github (official `/mcp/readonly` endpoint), playwright (`@playwright/mcp` pinned to 0.0.85), serena (pinned to v2.1.0).
- **`exec-ai` profile** (21 plugins plus meshal-core). Profiles, opt-in plugins and requirements now ship with each library version in `catalog/meta.json`.
- **Opt-in plugins** (`--opt-in`): security-guidance (paid model reviews) and serena (tool conflict, token cost).
- **meshal-core 1.1.0:**
  - The guard **asks** before deploys, real-database migrations, secrets, GitHub publishing and writes through Supabase, Vercel, GitHub or Sentry tools.
  - It **blocks** Serena's shell tool.
  - A new Stop hook caps Ralph loops (20 iterations, 200k output tokens, 120 minutes by default).
  - The TypeScript language server is installed (pinned) only where typescript-lsp is on.
- **meshal-router** now covers all skills and plugins, with rules for overlaps.
- **CLI 1.1.0:**
  - `status` shows what each plugin needs to work.
  - `doctor` warns about the same plugin enabled from another catalog, checks external pins and profiles, and lists plugins that need an account link.
  - The list of new plugins after `update` is now accurate.
- **Docs:** `docs/PLUGINS.md`, updated usage guide, scan log and licences.

## v1.0.0 (2026-11-30)

First release of MESHAL as a central library (official Claude Code plugin marketplace `meshal`).

- 17 plugins: `meshal-core` (safety guard, short session rules, `meshal-router` skill, pinned SkillSpector installer) and one plugin per skill (16 skills), each at version 1.0.0 with its upstream licence.
- `meshal` CLI: `enable`, `on`, `off`, `status`, `update`, `rollback`, `versions`, `doctor`, `disable`; in the library: `add-skill`, `release`.
- Per-project version pinning through the marketplace `ref`, so each project updates or rolls back on its own.
- Pinned tools: SkillSpector at commit aadffa3 (v2.13.7) and Agent Reach v1.6.1, with constraints files for their dependencies.
- Lemo-OpusCar is optional (`--with-lemo`, non-commercial only).
