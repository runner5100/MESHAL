# persistent-project-memory: design and limits

## Layers

| Layer | Where | Loaded at start | Synced |
|---|---|---|---|
| Global (owner preferences allowed across projects) | `~/.claude/meshal-memory/global.jsonl` | last 8 lines | no (this machine; copy it yourself if wanted) |
| Project | `.project-memory/log/*.jsonl` → views | index only | yes, via the project's git |
| Session | `.project-memory/.local/journal-<session>.jsonl` | no | no (git-ignored); flushed into the log at every stop |
| Decision / Error / Task | event types in the project log (`decision`, `rejected`, `bug`, `task`, `next`, `current`) | top items in the index | yes |
| Claude Code auto memory | `~/.claude/projects/.../memory/MEMORY.md` | by Claude Code | no; not used by this plugin |
| CLAUDE.md | project / user | by Claude Code | as the owner decides; enforced rules only |

## Files

- `log/<date>_<session>.jsonl`: append-only events, one file per session. This is the source of truth.
- Views: `MEMORY_INDEX.md`, `HANDOFF.md`, `PROJECT.md`, `REQUIREMENTS.md`, `DECISIONS.md` (with rejected and superseded), `ARCHITECTURE.md` (architecture, integrations, important files), `PROGRESS.md` (percent from tasks, latest tests, recent changes), `TASKS.md`, `BUGS.md`, `PREFERENCES.md`, `IDEAS.md`, `CHANGELOG.md`, `archive/ARCHIVE.md`.
- `project.json`: project id (hash of the git remote, or of the path), used to reject events copied from another project.
- `config.json` (optional) overrides the limits: `maxStartChars` 6000, `maxPromptChars` 1200, `promptMinScore` 2, `indexOpenTasks` 10, `indexDecisions` 5, `nudge` true, `nudgeAfterFiles` 3, `nudgeEveryMinutes` 20, `archiveAfterDays` 30.

## Hooks

| Event | Work | Time |
|---|---|---|
| SessionStart (startup, resume, clear, compact) | init if needed, rebuild views, inject the bounded `<project-memory>` block (index, handoff, reality check, global preferences) | < 0.3 s |
| UserPromptSubmit | keyword recall: up to 4 related items (≤ 1,200 characters), only when at least 2 keywords match | < 0.2 s |
| PostToolUse (Edit/Write/MultiEdit/NotebookEdit, Bash) / PostToolUseFailure (Bash) | append the changed file or test result to the session journal | < 0.1 s |
| Stop | flush the journal into the log, rewrite views and HANDOFF.md; at most once per 20 minutes, if 3+ files changed (or a test failed) without a memory note, ask Claude to record decisions and tasks | < 0.3 s |
| PreCompact / SessionEnd | flush and rewrite HANDOFF.md | < 0.3 s |

## Conflicts

- **Sessions and devices** each write their own log file, so git merges never conflict on the log. Views use `merge=union` and are regenerated at the next session start.
- **The same item changed in two sessions:** the newest event wins; `doctor` lists every such item.
- **Contradictory decisions** (similar titles, no `--supersedes` link) and **duplicates** are reported by `doctor`; use `merge` or `--supersedes`.
- **Memory vs repository:** the reality check reports commits since the handoff, uncommitted changes, and recorded files that no longer exist.

## Limits (be honest about them)

- Hooks have no model, so they record **what** changed (files, tests, git), not **why**. The why comes from Claude through the CLI; the Stop reminder makes that likely, not certain.
- An abrupt kill (power loss, killed process) skips the final Stop and SessionEnd hooks. Everything up to the previous stop is saved, and edits are journalled as they happen.
- Cross-device sync is only as current as the last commit and push of `.project-memory/`. The plugin never pushes.
- Keyword recall is lexical (Arabic and English normalized), not semantic.
- Global preferences stay on one machine unless the owner copies the file.
