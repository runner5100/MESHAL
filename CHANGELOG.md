# Changelog

## v1.3.0 (2026-12-06)

Claude Code and OpenAI Codex as one development team. Tested on Linux (cloud) and on the owner's Windows 11 machine (PowerShell 5.1, VS Code); evidence in `docs/evidence/`. Release notes: `docs/releases/v1.3.0.md`.

### Since the first v1.3.0 commit (real runs, pilot phase, Windows)

- meshal-team 1.0.1, fixes found by real runs (each with a test):
  - Codex token counts no longer double-count cached input and reasoning.
  - Parallel tasks needing the same fix share one prerequisite task; a task is never its own prerequisite.
  - Workers see every planner assumption and the questions already with the owner. A worker's question is recorded and the task continues once with a labelled, reversible default.
  - Claude's real usage-limit message ("You've hit your 5-hour limit · resets …") is recognised; the cooldown ends at the stated reset time; planning falls back to the other agent.
  - A read-only reviewer that cannot run a command marks the criterion `met: null` (noted as missing evidence) instead of failing it; the gate runs the tests itself.
- First real comparison (Claude alone, Codex alone, both): `docs/TEAM.md`; evidence kept in `docs/evidence/2026-12-team-comparison/` (sanitized).
- meshal-team 1.1.0, pilot adoption phase:
  - Automatic modes per task: Single Agent, Agent + Reviewer (sensitive, high-risk or complex), Parallel Team, Deep Collaboration (critical, or complex and sensitive), Automatic Fallback. Cross review is no longer applied to every task.
  - The router learns per agent, task kind and size (falls back to kind, then all); no fixed preference.
  - Gate: an unverified criterion (`met: null`) is never counted as passed; sensitive work (money, security, auth, data) is `done` only when an independent review confirms each criterion.
  - `meshal progress`: five separate measures (Engineering, Tested, Reviewed, Decisions, Readiness).
  - Resume: a task merged just before a crash is recovered from git on the next `meshal start`.
  - Windows: CLIs installed as npm `.cmd` shims start without a shell; prompts go through stdin (no command-line length limit); `taskkill /T` stops process trees; plugin folders are found correctly on Windows and in paths with spaces (meshal-core 1.3.1, persistent-project-memory 1.1.1, meshal-team 1.1.1); npm shims that point at a native `.exe` start it directly; memory stores file paths with `/` on every system; a run whose planning failed says so instead of pointing at an empty branch. `meshal enable` refuses the home folder, whose `.claude`/`.codex` settings would apply to every project. `meshal update --target codex` finishes an install that waited for Codex's "trust this project" (it used to answer "already on").
  - Windows acceptance test for the owner: `docs/WINDOWS-ACCEPTANCE.md` and `scripts/windows-acceptance.ps1`.

### First v1.3.0 commit (2026-12-05, never tagged)

Claude Code and OpenAI Codex as one development team. All 32 earlier plugins are kept; one new plugin (meshal-team), 33 in total.

At that commit Windows/PowerShell, the VS Code extensions and real Codex model runs were not yet tested; all three were tested before the tag (see above).

- **Codex support with one source of truth:**
  - Codex reads the same marketplace, plugin manifests, skills (`.agents/skills`) and memory. Nothing is duplicated.
  - `AGENTS.md` now holds the shared instructions (rules unchanged, word for word); `CLAUDE.md` imports it with `@AGENTS.md`.
  - `meshal enable|on|off|update|rollback|disable --target claude|codex|both`. For Codex it writes one managed block in `.codex/config.toml` (marketplace pinned to a tag, per-plugin `enabled`) and runs the official `codex plugin marketplace upgrade meshal`. It is project-scoped and leaves the rest of the file untouched.
  - Compatibility matrix in `docs/CODEX.md`: 15 fully compatible, 4 partial, 3 with a compatibility layer, 6 needing external permissions, 5 Claude-only (not enabled for Codex; `targets` in catalog/meta.json).
  - GitHub MCP for Codex reads `GITHUB_PERSONAL_ACCESS_TOKEN` through Codex's own `bearer_token_env_var`, read-only endpoint. No token is ever copied.
- **meshal-team 1.0.0** (new, MESHAL-authored; profiles `team`, `dev`, `exec-ai`):
  - **Planning and scheduling:**
    - One model call plans; plain code does the rest.
    - Dependencies, cycles refused, critical path, and file claims (no two tasks on the same files).
    - Parallel tasks in git worktrees.
  - **Routing:** a measured router (same neutral prior for both models; learns from real gate results per task kind, speed and tokens; respects plans, approvals and usage-limit cooldowns).
  - **Collaboration modes:** Single, Parallel, Cross Model Review, Maximum Quality, Technical Council, Recovery. Default: Quality First Adaptive.
  - **Quality gate:**
    - Evidence only: project tests, lint, types and build; code secret scan; completion scan; independent review.
    - Weights 20/20/20/15/10/10/5, target 95, scores only for measured categories.
    - Blockers: critical security, failing mandatory test or build, unmet core requirement, any open critical or high finding.
    - States: `done` vs `done-untested`.
  - **Repair and recovery:**
    - Bounded fix attempts, agent switch on no progress, and integration tests after every merge (merge undone on failure).
    - When one model hits its usage limit, the other continues the same worktree.
  - **Integration and controls:**
    - Work lands on a local `meshal/integration-*` branch only.
    - `pause`, `stop` (denies every tool call in every worktree for both models) and `resume`.
  - **Usage and progress:**
    - Usage ledger by day, week and month, keeping tokens, Claude's list-price estimate and "not reported" apart.
    - Progress by real status: done and verified, done not verified, in progress, blocked, needs the owner, not implemented.
  - **Commands:** `meshal start|pause|resume|stop|quality|usage|progress|tasks|task|mode|agent|team`, plus `/team-start`, `/team-status` and `/team-stop` in Claude Code.
- **meshal-core 1.3.0:**
  - In Codex and for unattended workers, "ask" becomes "deny", because Codex fails open on ask.
  - Guards `apply_patch` edits.
  - Emergency stop file shared by all worktrees.
  - Workers cannot commit, push, merge, rewrite history or control the team.
  - Switching a model to a paid API needs the owner.
  - meshal-router covers both platforms and meshal-team.
- **persistent-project-memory 1.1.0:**
  - Every event records the model, session and task.
  - Handles Codex `apply_patch` and its Bash results.
  - Handoff names who wrote it.
  - Progress counts only verified work, with `done-untested`, `review` and `needs-owner` states.
  - Team workers are recorded by the coordinator.
- **Library:**
  - The doctor treats claude.ai's new "bin/ folder" publishing warning as a note, since MESHAL is not published there.
  - `.codex/hooks.json` guards this repository in Codex too.
- **Tests:** `node --test tests/` covers memory, guard, team logic (stand-in CLIs), unit rules, and a real Codex CLI enable/toggle/rollback/update/disable lifecycle.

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
