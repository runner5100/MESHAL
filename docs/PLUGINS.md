# MESHAL plugins (v1.1.0)

Every plugin can be turned on or off per project (`meshal on|off <name>`). Opt-in plugins need `--opt-in`.
"Always-on" is the context cost Claude Code projects for every session (`claude plugin details`). Skill bodies load only when used, and MCP tools load on demand (~0).

## The 13 plugins added in v1.1.0

| Plugin | What it does | Source (pinned) | Works right away? | Approval / cost | Always-on |
|---|---|---|---|---|---|
| supabase | Postgres and Supabase skills + Supabase MCP | MESHAL wrapper of supabase-community/supabase-plugin @ 2c6d02d (0.1.16) | Skills yes; MCP needs Supabase sign-in (OAuth) | MCP in **read-only** mode (`read_only=true`); `supabase db push/reset`, migrations, function deploys, secrets: **ask** | ~640 tok |
| vercel | 40 Vercel skills, 3 agents, 4 commands + Vercel MCP | vercel/vercel-plugin @ 50af478 (0.56.0) | Skills yes; MCP needs Vercel sign-in (OAuth) | Deploys, env pull/changes, domains: **ask**. Telemetry on unless `VERCEL_PLUGIN_TELEMETRY=off`. Domain purchases cost money (ask) | ~5,400 tok |
| context7 | Current library and framework docs | claude-plugins-official @ 0fbfda5 | Yes (free, rate limited) | Read-only; optional API key | ~0 |
| playwright | Browser automation and UI testing | MESHAL wrapper, `@playwright/mcp@0.0.85` | Yes (downloads a browser on first use) | None | ~0 |
| security-guidance | Security warnings on edits + model reviews of diffs and commits | claude-plugins-official @ 0fbfda5 (2.0.21) | Yes, with the owner's Claude sign-in | **Opt-in, costs money:** Opus reviews on every turn and commit. Pattern warnings only: `ENABLE_CODE_SECURITY_REVIEW=0` (owner's choice) | ~0 (hooks) |
| feature-dev | `/feature-dev` guided feature workflow + 3 agents | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | None | ~240 tok |
| github | GitHub MCP (repos, issues, PRs, Actions) | MESHAL wrapper, official remote server `/mcp/readonly` | Needs `GITHUB_PERSONAL_ACCESS_TOKEN` (owner) | **Read-only endpoint**; `gh` merges, releases, secrets, workflow runs: **ask** | ~0 |
| sentry | 8 Sentry skills + Sentry MCP | getsentry/plugin-claude @ 73e5354 (1.4.0) | Skills yes; MCP needs Sentry sign-in (OAuth) | Any non-read Sentry tool, Seer analysis, alert creation: **ask** | ~1,070 tok |
| serena | Symbol-level code navigation and refactoring | MESHAL wrapper, Serena v2.1.0 (commit 5e4f5cd) via uvx | Needs uv | **Opt-in** (pushes its own tools over Read/Edit). Its shell tool is **blocked** | ~0 |
| pr-review-toolkit | `/review-pr` with 6 review agents | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | None | ~2,000 tok |
| typescript-lsp | TS/JS language server | claude-plugins-official @ 0fbfda5 (1.0.0) | Yes; MESHAL installs typescript-language-server 6.1.0 + TypeScript 6.0.3 | None | ~0 |
| automation-recommender | Anthropic's **claude-code-setup**: recommends Claude Code automations | claude-plugins-official @ 0fbfda5 (1.0.0) | Yes | Read-only, changes nothing | ~140 tok |
| ralph-loop | `/ralph-loop` repeats a task until done | claude-plugins-official @ 0fbfda5 (1.0.1) | Yes | **Capped by MESHAL:** 20 iterations, 200,000 output tokens, 120 minutes (owner can change in `.claude/meshal.json`) | ~90 tok |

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

The same plugins also exist in Anthropic's official catalog, and some accounts sync them from claude.ai (this cloud environment syncs `vercel@synced`). If both copies are on, their skills and tools load twice. `meshal doctor` warns about this; turn one copy off.
