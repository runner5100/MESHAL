# security-guidance (MESHAL warnings-only build)

Source: anthropics/claude-plugins-official @ 0fbfda5, plugins/security-guidance 2.0.21, Apache-2.0 (LICENSE).

Copied unchanged: hooks/*.py and hooks/sg-python.sh.

Changed by MESHAL (Apache-2.0 section 4(b) notice):
- hooks/hooks.json is replaced. Only the PostToolUse pattern warnings on Edit/Write/MultiEdit/NotebookEdit remain, run with
  ENABLE_CODE_SECURITY_REVIEW=0, ENABLE_STOP_REVIEW=0 and ENABLE_COMMIT_REVIEW=0.
- Removed hooks: SessionStart (installs the Agent SDK), UserPromptSubmit (review baseline snapshot), Stop (model diff review),
  PostToolUse on git commit/push (agentic model review). Result: no model calls and no cost.
- Not copied: tests/.
