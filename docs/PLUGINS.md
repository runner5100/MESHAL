# MESHAL plugins (v1.3.0)

Every plugin can be turned on or off per project (`meshal on|off <name> [--target claude|codex|both]`). Opt-in plugins need `--opt-in`. Which plugins work in Codex, and how: `docs/CODEX.md`.
"Always-on" is the context cost Claude Code projects for every session (`claude plugin details`). Skill bodies load only when used, and MCP tools load on demand (~0).

## The 13 plugins added in v1.1.0

| Plugin | What it does | Source (pinned) | Works right away? | Approval / cost | Always-on |
|---|---|---|---|---|---|
| supabase | Postgres and Supabase skills + Supabase MCP | MESHAL wrapper of supabase-community/supabase-plugin @ 2c6d02d (0.1.16) | Skills yes; MCP needs Supabase sign-in (OAuth) | MCP in **read-only** mode (`read_only=true`); `supabase db push/reset`, migrations, function deploys, secrets: **ask** | ~640 tok |
| vercel | 40 Vercel skills, 3 agents, 4 commands + Vercel MCP | MESHAL build of vercel/vercel-plugin @ 50af478 (0.56.0-meshal.1) | Skills yes; MCP needs Vercel sign-in (OAuth) | Deploys, env pull/changes, domains: **ask**. **Telemetry off** (verified: no requests). Session-start text injection removed (~3,200 tokens per session); that knowledge stays in `vercel:knowledge-update` | ~5,400 tok |
| context7 | Current library and framework docs | claude-plugins-official @ 0fbfda5 | Yes (free, rate limited) | Read-only; optional API key | ~0 |
| playwright | Browser automation and UI testing | MESHAL wrapper, `@playwright/mcp@0.0.85` | Yes (downloads a browser on first use) | None | ~0 |
| security-guidance | Security warnings while editing (XSS, injection, secrets, unsafe deserialization…) | MESHAL **warnings-only** build of claude-plugins-official @ 0fbfda5 (2.0.21-meshal.1) | Yes | **No cost:** every model review and the SDK install removed (verified: 0 network calls, no review agent) | ~0 (hooks) |
| feature-dev | `/feature-dev` guided feature workflow + 3 agents | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | None | ~240 tok |
| github | GitHub MCP (repos, issues, PRs, Actions) | MESHAL wrapper, official remote server `/mcp/readonly` | Needs `GITHUB_PERSONAL_ACCESS_TOKEN` (owner) | **Read-only endpoint**; `gh` merges, releases, secrets, workflow runs: **ask** | ~0 |
| sentry | 8 Sentry skills + Sentry MCP | getsentry/plugin-claude @ 73e5354 (1.4.0) | Skills yes; MCP needs Sentry sign-in (OAuth) | Any non-read Sentry tool, Seer analysis, alert creation: **ask** | ~1,070 tok |
| serena | Symbol-level code navigation and refactoring | MESHAL wrapper, Serena v2.1.0 (commit 5e4f5cd) via uvx | Needs uv | **Opt-in** (pushes its own tools over Read/Edit). Its shell tool is **blocked** | ~0 |
| pr-review-toolkit | `/review-pr` with 6 review agents | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | None | ~2,000 tok |
| typescript-lsp | TS/JS language server | claude-plugins-official @ 0fbfda5 (1.0.0) | Yes; MESHAL installs typescript-language-server 6.1.0 + TypeScript 6.0.3 | None | ~0 |
| automation-recommender | Anthropic's **claude-code-setup**: recommends Claude Code automations | claude-plugins-official @ 0fbfda5 (1.0.0) | Yes | Read-only, changes nothing | ~140 tok |
| ralph-loop | `/ralph-loop` repeats a task until done | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | **Capped by MESHAL:** 20 iterations, 200,000 output tokens, 120 minutes (owner can change in `.claude/meshal.json`) | ~90 tok |

## Added with v1.3.0: meshal-team (MESHAL-authored)

| Plugin | What it does | Works right away? | Approval / cost | Always-on |
|---|---|---|---|---|
| meshal-team | Claude Code and Codex as one team. It plans a goal into tasks (dependencies, file claims, critical path) and runs independent tasks in parallel in git worktrees. It picks the agent for each task from measured results, and the other agent reviews the work. Work is accepted only through an evidence-based quality gate (target 95/100, blockers, `done` vs `done-untested`), with bounded fix attempts and recovery on usage limits. Results are merged into a local integration branch and recorded in the shared memory. Commands: `meshal start`, `pause`, `resume`, `stop`, `progress`, `quality`, `usage`. Details: `docs/TEAM.md` | Needs git and the Claude Code and/or Codex CLI signed in with the owner's plan | Uses the owner's plans; **never** a paid API without `--approve-api` (the guard asks the owner). Never pushes, merges into the owner's branches or deploys. Usage figures come only from the CLIs' own reports | skill description only: 370 characters (the body loads when used); commands are listed only by name |

Real run (Claude Code only, this container, 2026-12-05): goal "discount codes for a cart" on a small Node project. The planner produced 2 tasks with 9 recorded assumptions and 0 questions. The worker found a broken test script outside its files, so the team added a prerequisite task, then resumed. Result: 3/3 tasks done and verified, gate 100/100 each, 1 attempt each, 137 s wall time, 17 tests passing, the owner's `main` untouched. Usage: 5 jobs, 108,530 input + 986,123 cached input + 13,600 output tokens; Claude Code's list-price estimate was $1.34 (not billed on a subscription). Comparison Claude alone vs Codex alone vs both, with real Codex runs on the owner's ChatGPT plan: `docs/TEAM.md`, section «نتائج حقيقية».

## Added with v1.2.0: persistent-project-memory (MESHAL-authored)

| Plugin | What it does | Works right away? | Always-on |
|---|---|---|---|
| persistent-project-memory | Project memory across chats, sessions, compaction and devices: requirements, decisions (with reasons), rejected ideas, tasks and progress, bugs (cause and fix), architecture, integrations (no secrets), files, tests, changes, next step and handoff. It is stored in `.project-memory/` and synced with the project's git. | Yes. `.project-memory/` is created at the first session; commit it to share it | ~140 tokens (skill) plus a session-start block (measured ~750 tokens, capped at ~1,500); commands are hidden from the model |

Measured in a real session (same question, memory on vs off): +1,486 input tokens (~4%). With memory on, the answer was correct; with memory off, the answer was "I can't answer". Design, hooks and limits: `plugins/persistent-project-memory/skills/persistent-project-memory/references/design.md`.

## Added with v1.1.0: luxury-web-design (MESHAL-authored)

| Plugin | What it does | Works right away? | Always-on |
|---|---|---|---|
| luxury-web-design | A studio-in-a-skill for premium sites and platforms: three creative directions, a design system, Arabic/English RTL, motion, conversion, performance and accessibility gates, a Playwright visual audit (`scripts/visual-audit.mjs`) and a score out of 100. Coordinates frontend-design, ui-ux-pro-max, canvas-design, writing-plans, test-driven-development and hyperframes | Yes; the visual audit needs `playwright` (pinned 1.64.1) in the project | ~175 tok (the 7 reference files load only at their step) |

`claude-code-setup` is listed as `automation-recommender` because Claude Code reserves `claude-*` plugin names for Anthropic's own catalog. The content is the unchanged official plugin.

## Safety layers (meshal-core 1.1.0)

- **Before every command and service tool** (`guard.mjs`):
  - **block:** unscanned skill installs, third-party plugin installs, Agent Reach logins, FreeLLMAPI, Serena's shell tool.
  - **ask:** deploys, real-database migrations, secrets, GitHub publishing, and writes to Supabase, Vercel, GitHub or Sentry.
  - **allow:** everything else.
- **Ralph loops** (`ralph-guard.mjs`): the upstream default is unlimited. MESHAL clamps it, and stops the loop past the iteration, token or time limit. Stop hooks run side by side, so one extra iteration can start before the loop ends.
- **Read-only by default:** Supabase MCP (`read_only=true`) and GitHub MCP (`/mcp/readonly`). Vercel and Sentry have no read-only switch, so the guard asks before their write tools.

## Overlaps and which one to use

| When | Use | Not |
|---|---|---|
| New feature end to end | feature-dev | writing-plans for a spec-first plan; test-driven-development while coding |
| Review one change | ponytail-review | pr-review-toolkit for a whole PR; never both on the same diff |
| Security | security-audit (on request) | security-guidance is passive and paid; skill-inspector is for skills |
| Code intelligence | typescript-lsp | serena only for large refactors |
| Docs | context7 (libraries) | agent-reach (social and web pages) |
| Browser | playwright (testing) | hyperframes (video rendering) |

## Duplicates outside MESHAL

The same plugins also exist in Anthropic's official catalog, and some accounts sync them from claude.ai (this account syncs `vercel@synced`). When MESHAL turns a plugin on in a project, it turns an enabled same-named copy from another catalog **off in that project only**, with the official project-scope command. The account and other projects keep it. The copy is recorded in `.claude/meshal.json` (`silenced`) and follows your account setting again when the MESHAL copy is turned off or MESHAL is removed. A copy the project set explicitly is left alone. `meshal doctor` reports any duplicate that is still on.

## Token budget (exec-ai, measured with `claude plugin details`)

Always-on ≈ 10,700 tokens of skill and agent descriptions, plus ≈ 220 tokens of MESHAL session rules. MCP tools load on demand. That is about 3,000 tokens less than before these changes (Vercel injection removed; find-skills and automation-recommender moved to on demand). The largest items are vercel (~5,400) and pr-review-toolkit (~2,000); turn them off with `meshal off` in phases that do not need them.
