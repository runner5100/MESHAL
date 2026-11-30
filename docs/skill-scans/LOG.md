# SkillSpector scan log

Static scans (`skillspector scan <path> --no-llm`, SkillSpector v2.13.7). New rows are appended by `scripts/safe-install-skill.sh`.

| Date (UTC) | Skill | Source @ commit | Score | Verdict | Decision |
|---|---|---|---|---|---|
| 2026-11-30 | skill-inspector | NVIDIA/skillspector @ aadffa3 | 60 | DO_NOT_INSTALL | installed after manual review: false positives (text forbids running a generator; names SKILL.md as a file to inspect) |
| 2026-11-30 | ponytail, ponytail-audit, ponytail-debt, ponytail-gain, ponytail-help, ponytail-review | DietrichGebert/ponytail @ ebd8654 | 0 | SAFE | installed |
| 2026-11-30 | agent-reach | Panniantong/agent-reach @ 8d9ecc1 | 0 | SAFE | installed (CLI package: 100, mostly false positives; cookie import disabled) |
| 2026-11-30 | lemo-opuscar (plugin) | lemomo-ai/lemo-opuscar @ 439b98a | 31 | CAUTION | installed by owner request after manual review: false positive (`rm -rf .venv` rebuilds a broken venv) |
| 2026-11-30 | FreeLLMAPI | tashfeenahmed/freellmapi @ 6a5705a | n/a | not a skill | deferred: changes model endpoints and needs API keys |
