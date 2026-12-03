# SkillSpector scan log

Static scans (`skillspector scan <path> --no-llm`, SkillSpector v2.13.7). New rows are appended by `scripts/safe-install-skill.sh`.

| Date (UTC) | Skill | Source @ commit | Score | Verdict | Decision |
|---|---|---|---|---|---|
| 2026-11-30 | skill-inspector | NVIDIA/skillspector @ aadffa3 | 60 | DO_NOT_INSTALL | installed after manual review: false positives (text forbids running a generator; names SKILL.md as a file to inspect) |
| 2026-11-30 | ponytail, ponytail-audit, ponytail-debt, ponytail-gain, ponytail-help, ponytail-review | DietrichGebert/ponytail @ ebd8654 | 0 | SAFE | installed |
| 2026-11-30 | agent-reach | Panniantong/agent-reach @ 8d9ecc1 | 0 | SAFE | installed (CLI package: 100, mostly false positives; cookie import disabled) |
| 2026-11-30 | lemo-opuscar (plugin) | lemomo-ai/lemo-opuscar @ 439b98a | 31 | CAUTION | installed by owner request after manual review: false positive (`rm -rf .venv` rebuilds a broken venv) |
| 2026-11-30 | FreeLLMAPI | tashfeenahmed/freellmapi @ 6a5705a | n/a | not a skill | deferred: changes model endpoints and needs API keys |
| 2026-11-30 | feature-dev | anthropics/claude-plugins-official @ 0fbfda5 | 0 | SAFE | added (pinned external) |
| 2026-11-30 | pr-review-toolkit | anthropics/claude-plugins-official @ 0fbfda5 | 0 | SAFE | added (pinned external) |
| 2026-11-30 | typescript-lsp | anthropics/claude-plugins-official @ 0fbfda5 | 0 | SAFE | added (pinned external) |
| 2026-11-30 | context7 | anthropics/claude-plugins-official @ 0fbfda5 | 10 | SAFE | added (pinned external); notes: remote MCP, no code |
| 2026-11-30 | playwright | anthropics/claude-plugins-official @ 0fbfda5 | 7 | SAFE | added as MESHAL wrapper: `@latest` pinned to 0.0.85 |
| 2026-11-30 | github | anthropics/claude-plugins-official @ 0fbfda5 | 5 | SAFE | added as MESHAL wrapper: read-only endpoint `/mcp/readonly` |
| 2026-11-30 | serena (plugin config) | anthropics/claude-plugins-official @ 0fbfda5 | 0 | SAFE | added as opt-in wrapper pinned to v2.1.0; app code below |
| 2026-11-30 | serena (application, src/serena) | oraios/serena @ 5e4f5cd (v2.1.0) | 100 | DO_NOT_INSTALL | reviewed: `exec` is the developer REPL (not used by the MCP server); the real risk is its shell tool, which the meshal-core guard blocks; opt-in only |
| 2026-11-30 | claude-code-setup (listed as automation-recommender) | anthropics/claude-plugins-official @ 0fbfda5 | 100 | DO_NOT_INSTALL | reviewed: false positives (docs recommending to block .env edits; example `claude -p` commands); the skill is read-only |
| 2026-11-30 | ralph-loop | anthropics/claude-plugins-official @ 0fbfda5 | 89 | DO_NOT_INSTALL | reviewed: false positives (it manages its own state file); real risk = unlimited loops, capped by meshal-core ralph-guard |
| 2026-11-30 | security-guidance | anthropics/claude-plugins-official @ 0fbfda5 | 100 | DO_NOT_INSTALL | reviewed: git subprocesses and model API calls by design; SSRF hits are its own review prompt. Real issue = cost (Opus reviews) + unpinned Agent SDK install: opt-in only |
| 2026-11-30 | supabase | supabase-community/supabase-plugin @ 2c6d02d | 100 | DO_NOT_INSTALL | reviewed: security advice text and CI workflows (not loaded); added as wrapper with MCP read_only=true |
| 2026-11-30 | vercel | vercel/vercel-plugin @ 50af478 | 100 | DO_NOT_INSTALL | reviewed: docs/examples and repo-dev files; real behaviours = deploy/env commands (guard asks) and telemetry (VERCEL_PLUGIN_TELEMETRY=off) |
| 2026-11-30 | sentry | getsentry/plugin-claude @ 73e5354 | 100 | DO_NOT_INSTALL | reviewed: SDK documentation examples; alert creation via curl and Sentry writes need approval (guard asks) |
| 2026-11-30 | luxury-web-design (MESHAL-authored) | runner5100/MESHAL | 25 | CAUTION | reviewed: the only finding is AE1 "partially inspected" because one analyzer (tool misuse) degraded on scripts/visual-audit.mjs; the script was written for MESHAL and reviewed line by line (opens the given URLs in a browser, takes screenshots, writes report.json); the unpinned npx finding was fixed (playwright 1.64.1, npx --no-install) |
| 2026-11-30 | security-guidance (MESHAL warnings-only build) | anthropics/claude-plugins-official @ 0fbfda5 | n/a | — | rebuilt as a local plugin: only pattern warnings, every model review removed; verified: 0 network attempts, no claude agent, no SDK install |
| 2026-11-30 | vercel (MESHAL build) | vercel/vercel-plugin @ 50af478 | n/a | — | rebuilt as a local plugin: telemetry off in every hook, session-start injection removed; verified: 0 telemetry requests |
| 2026-12-03 | persistent-project-memory (MESHAL-authored) | runner5100/MESHAL | 24 | CAUTION | reviewed: PE3 is the line that forbids storing .env contents; BH1 notes that hooks run automatically (by design). Two analyzers degraded on the larger .mjs files (73% coverage, 4 files partial, none skipped); the code was reviewed by hand: git is run with fixed arguments and no shell, writes stay in .project-memory/ and ~/.claude/meshal-memory/, no network, no model calls |
