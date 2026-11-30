# Changelog

## v1.0.0 (2026-11-30)

First release of MESHAL as a central library (official Claude Code plugin marketplace `meshal`).

- 17 plugins: `meshal-core` (safety guard, short session rules, `meshal-router` skill, pinned SkillSpector installer) and one plugin per skill (16 skills), each at version 1.0.0 with its upstream licence.
- `meshal` CLI: `enable`, `on`, `off`, `status`, `update`, `rollback`, `versions`, `doctor`, `disable`; in the library: `add-skill`, `release`.
- Per-project version pinning through the marketplace `ref`, so each project updates or rolls back on its own.
- Pinned tools: SkillSpector at commit aadffa3 (v2.13.7) and Agent Reach v1.6.1, with constraints files for their dependencies.
- Lemo-OpusCar is optional (`--with-lemo`, non-commercial only).
