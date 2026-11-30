---
name: meshal-router
description: Pick the right MESHAL skill for a task. Use at the start of any non-trivial task (design, video, planning, coding, review, audit, research, adding skills) when it is unclear which installed skill fits, or when the user asks which skills exist.
---

# MESHAL skill routing

Use only skills that are enabled in this project (`meshal status` lists them; see docs/USAGE.md in runner5100/MESHAL). Plugin skills are named `plugin:skill`.

| Task | Skill | Notes |
|---|---|---|
| Find a skill for a new capability | `find-skills:find-skills` | Adding it happens in the MESHAL repository, never here |
| Is a skill or skill folder safe? | `skill-inspector:skill-inspector` + `skillspector scan <path> --no-llm` | No LLM mode: no API key is approved |
| New UI, page or component | `frontend-design:frontend-design`, then `ui-ux-pro-max:ui-ux-pro-max` | Direction first, then palettes, fonts, UX and stack rules |
| Static poster or art (PNG/PDF) | `canvas-design:canvas-design` | |
| Video from HTML (launch, explainer, charts, captions) | `hyperframes:hyperframes` | Runs `npx hyperframes`, which sends telemetry (opt-out exists) |
| Short film in a Lemo-OpusCar style | `lemo-opuscar` (optional plugin) | **Non-commercial only.** Ask if the project is commercial; if it is, use hyperframes. Needs ffmpeg 7+ |
| Multi-step plan from a spec | `writing-plans:writing-plans` | Before writing code |
| Implement a feature or fix a bug | `test-driven-development:test-driven-development` + `ponytail:ponytail` | Test first, then the simplest change that works |
| Review a change, commit or PR | `ponytail-review:ponytail-review` | |
| Quality audit of a whole repository | `ponytail-audit:ponytail-audit` | Only after the owner approves |
| Security review or pen test | `security-audit:security-audit` | Only after the owner approves |
| List deferred shortcuts | `ponytail-debt:ponytail-debt` | |
| Read X, Reddit, YouTube, GitHub, V2EX or Bilibili when built-in reading fails | `agent-reach:agent-reach` | Public reading only; login channels are blocked |
| Ponytail help or measured impact | `ponytail-help:ponytail-help`, `ponytail-gain:ponytail-gain` | |

If no listed skill fits, work without one; do not install anything to fill the gap.
