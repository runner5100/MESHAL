---
name: meshal-router
description: Pick the right MESHAL skill, plugin, command or agent for a task. Use at the start of any non-trivial task (UI, database, deployment, AI features, planning, coding, testing, review, security, monitoring, research, adding skills) when it is unclear which installed capability fits, or when the user asks which skills or plugins exist.
---

# MESHAL routing

Use only what is enabled in this project (`meshal status` lists it). Skills are named `plugin:skill`; plugin commands are `/plugin:command`. Load a skill only when the task needs it, and use one capability per need. Do not load several overlapping ones "just in case".

## By task

| Task | Use | Notes |
|---|---|---|
| Resume work, or record a requirement, decision, rejected idea, finished task, bug or next step | `persistent-project-memory:persistent-project-memory` (CLI `memory`, commands `/memory-status`, `/memory-save`, `/memory-resume`…) | Its hooks load the index and handoff by themselves; record the *why* with the CLI. Project state lives here, enforced rules in CLAUDE.md, and nothing is copied into auto memory |
| Premium, luxury or award-level website, landing page or platform (or a redesign to that level) | `luxury-web-design:luxury-web-design` | Leads the work and calls frontend-design, ui-ux-pro-max, canvas-design, writing-plans, test-driven-development and hyperframes itself |
| An ordinary UI, page or component | `frontend-design:frontend-design`, then `ui-ux-pro-max:ui-ux-pro-max` | Direction first, then palettes, fonts, UX and stack rules |
| Test a UI in a real browser, screenshots, end-to-end checks | `playwright` MCP tools | Downloads a browser on first use |
| Video from HTML / static poster | `hyperframes:hyperframes` / `canvas-design:canvas-design` | Lemo-OpusCar films: non-commercial projects only |
| Database schema, SQL, RLS, Postgres performance | `supabase:supabase-postgres-best-practices`, `supabase:supabase` | MCP is read-only. Migrations and data writes need the owner's approval |
| Deploy, env vars, logs, Vercel platform features | `vercel:*` skills (e.g. `vercel:deployments-cicd`, `vercel:env-vars`) | Every deploy, env or domain change needs the owner's approval |
| AI features and agents (AI SDK, gateway, agent frameworks) | `vercel:ai-sdk`, `vercel:ai-gateway`, `vercel:build-agents` | No model or API key changes without approval |
| Up-to-date library or framework docs | `context7` MCP tools | Before relying on memory for an API |
| Plan from a spec | `writing-plans:writing-plans` | Before writing code |
| Build a whole feature end to end (explore, design, build, review) | `/feature-dev:feature-dev` | Its agents: code-explorer, code-architect, code-reviewer |
| Implement or fix with tests | `test-driven-development:test-driven-development` + `ponytail:ponytail` | Test first, then the simplest change that works |
| Repeat a well-defined task until done | `/ralph-loop:ralph-loop "<task>" --max-iterations N --completion-promise DONE` | MESHAL caps it (default 20 iterations, 200k output tokens, 120 minutes). Cancel: `/ralph-loop:cancel-ralph` |
| Code navigation and type errors (TS/JS) | `typescript-lsp` (automatic) | Language server installed by MESHAL |
| Large symbol-level refactor in a big codebase | `serena` MCP tools (opt-in) | Its shell tool is blocked; use Bash instead |
| Quick review of one change | `ponytail-review:ponytail-review` | |
| Full pull request review | `/pr-review-toolkit:review-pr` | Agents for comments, tests, silent failures, types, simplification |
| Performance and simplification | `ponytail-review:ponytail-review`, pr-review-toolkit's code-simplifier, `vercel:react-best-practices` | |
| Deferred shortcuts in the code | `ponytail-debt:ponytail-debt` | |
| Quality audit of a whole repository (bugs, load, risky untested code, what to delete) | `ponytail-audit:ponytail-audit` | Only after the owner approves; changes nothing |
| Security review of a project | `security-audit:security-audit` | Only after the owner approves |
| Passive security warnings while editing | `security-guidance` (opt-in) | Costs money (model reviews); only if the owner enabled it |
| Is a skill or plugin safe? | `skill-inspector:skill-inspector` + `skillspector scan <path> --no-llm` | |
| Production errors, stack traces, alerts | `sentry:sentry-debug-issue`, `sentry:sentry-fix-stack-traces` | Sentry changes and Seer analysis need approval |
| Add Sentry to an app | `sentry:sentry-get-started`, `sentry:sentry-instrument` | |
| GitHub issues, PRs, Actions (read) | `github` MCP tools | Read-only; `gh` writes need approval |
| Which Claude Code automations fit this repo | `automation-recommender:claude-automation-recommender` | Recommends only; changes nothing |
| Find a new skill | `find-skills:find-skills` | Adding it happens in the MESHAL repository, never here |
| Social sites or web pages built-in reading cannot get | `agent-reach:agent-reach` | Public reading only |
| Ponytail levels and commands, or its measured savings | `ponytail-help:ponytail-help`, `ponytail-gain:ponytail-gain` | One-shot displays |

## When two fit

- **Feature work:** `/feature-dev` for a new feature end to end; `writing-plans` for a plan from a written spec; `test-driven-development` while implementing.
- **Design:** `luxury-web-design` for a whole premium site or platform; `frontend-design` alone for one ordinary component. Do not load both for the same small task.
- **Review:** `ponytail-review` for one change; `/pr-review-toolkit:review-pr` for a full PR. Do not run both on the same diff.
- **Security:** `security-audit` audits on request; `security-guidance` warns while editing (paid, opt-in); `skill-inspector` vets skills.
- **Code intelligence:** `typescript-lsp` by default; `serena` only for large refactors.
- **Memory:** `persistent-project-memory` for project state shared through git. CLAUDE.md is for rules to enforce, and Claude Code's auto memory is for its own local notes. If the account's `productivity:memory-management` is also on, keep project state in one of them only.
- **Docs:** `context7` for libraries; `agent-reach` for social or general web content.

If nothing fits, work without a skill; do not install anything to fill the gap.
