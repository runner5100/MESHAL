# Changelog

## v1.2.0 (2026-12-03)

- **persistent-project-memory** (new, MESHAL-authored), on by default in every profile except `minimal`:
  - **Storage:** an append-only event log in the project's `.project-memory/` (one file per session, so there are no merge conflicts), with generated views: MEMORY_INDEX, HANDOFF, PROJECT, REQUIREMENTS, DECISIONS (including rejected and superseded), ARCHITECTURE, PROGRESS, TASKS, BUGS, PREFERENCES, IDEAS, CHANGELOG and ARCHIVE.
  - **Hooks:**
    - SessionStart (also after compaction) loads a bounded index and HANDOFF with a git reality check (cap 6,000 characters).
    - UserPromptSubmit recalls related items (cap 1,200 characters, only on a match).
    - PostToolUse and PostToolUseFailure journal edits and test results.
    - Stop, PreCompact and SessionEnd flush the journal and rewrite HANDOFF.
    - Stop reminds Claude, at most every 20 minutes, to record decisions and a fresh next step.
    - Journals of killed sessions are recovered at the next start.
  - **Tools:** a `memory` CLI and 8 commands (`/memory-status`, `save`, `resume`, `search`, `review`, `archive`, `doctor`, `forget`), hidden from the model to save tokens.
  - **Safety:** secrets and payment data are refused; memory from other projects is ignored; it is never created inside the MESHAL repository; no network or model calls.
- **meshal-core 1.2.0:** meshal-router routes memory work and restores the ponytail-audit, ponytail-help and ponytail-gain rows that were missing in v1.1.0.
- **CLI 1.2.0:** a rollback turns off plugins that do not exist in the target version, and an update turns them back on.
  - Profiles follow the library: on update, a project gets the plugins its profile gained (here, persistent-project-memory for dev, design, media, security, research and exec-ai); a plugin the owner turned off with `meshal off` is never re-added.
- **Tests:** 52/52 memory scenarios; real Claude Code sessions (continue, abrupt kill, `/compact`, second device, rejected decision, parallel sessions); lifecycle 14/14 against a mirror of GitHub (v1.1.0 → v1.2.0 update, off/on, rollback, re-update, exec-ai, memory-only, clean removal).

## v1.1.0 (2026-11-30)

13 plugins for EXEC AI and future projects, the `exec-ai` profile, and stronger safety rules. v1.0.0 is unchanged and still available.

- **New plugins**, each enabled on its own:
  - **Pinned to exact commits of their official sources:** context7, feature-dev, pr-review-toolkit, automation-recommender (Anthropic's claude-code-setup), typescript-lsp, ralph-loop, security-guidance, vercel, sentry.
  - **MESHAL wrappers** that change only a setting: supabase (MCP `read_only=true`, upstream skills unchanged), github (official `/mcp/readonly` endpoint), playwright (`@playwright/mcp` pinned to 0.0.85), serena (pinned to v2.1.0).
- **`exec-ai` profile** (21 plugins plus meshal-core). Profiles, opt-in plugins and requirements now ship with each library version in `catalog/meta.json`.
- **Opt-in plugin** (`--opt-in`): serena (tool conflict, token cost).
- **security-guidance**: MESHAL warnings-only build (2.0.21-meshal.1), in exec-ai. Every model review, the snapshot hook and the SDK install are removed; verified: no network calls and no review agent.
- **vercel**: MESHAL build (0.56.0-meshal.1). Telemetry is off in every hook (verified: no requests), and the session-start text injection (~3,200 tokens per session) is removed; that knowledge stays in `vercel:knowledge-update`.
- **Duplicates**: a same-named plugin enabled from another catalog (e.g. `vercel@synced`) is turned off in that project only and restored on `off` or `disable`; the account is untouched.
- **luxury-web-design** (new, MESHAL-authored): premium website and platform design with a Playwright visual audit; in the `exec-ai` and `design` profiles; meshal-router picks it for premium-site requests.
- **Tokens**: exec-ai always-on cost is about 10,700 + 220 tokens, about 3,000 less than before; find-skills and automation-recommender are now on demand.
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
