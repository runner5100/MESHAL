#!/usr/bin/env bash
# Install the standalone CLIs this repository's skills rely on, and lock Agent Reach
# down to public, logged-out reading. Safe to run again: installed tools are skipped.
#   bash scripts/setup-tools.sh
# Never fails the session: a step that cannot run is reported and skipped.
set -u
export PATH="$HOME/.local/bin:$PATH"
log() { echo "[setup-tools] $*"; }

if ! command -v uv >/dev/null 2>&1; then
  log "uv not found: install it (https://docs.astral.sh/uv/) and run this script again"
  exit 0
fi

# 1. SkillSpector: mandatory scanner before any skill install (scripts/safe-install-skill.sh)
if command -v skillspector >/dev/null 2>&1; then
  log "skillspector present: $(skillspector --version 2>/dev/null)"
else
  log "installing SkillSpector"
  uv tool install --quiet --python 3.13 git+https://github.com/NVIDIA/skillspector.git \
    || log "SkillSpector install failed (network?)"
fi

# 2. Agent Reach CLI (the agent-reach skill in .agents/skills needs it)
if ! command -v agent-reach >/dev/null 2>&1; then
  log "installing Agent Reach"
  uv tool install --quiet https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip \
    || log "Agent Reach install failed (network?)"
fi

if command -v agent-reach >/dev/null 2>&1; then
  agent-reach setup >/dev/null 2>&1 || log "agent-reach setup reported a problem (run: agent-reach doctor)"
  # Block cookie and login reuse on every channel that supports logins:
  # logout clears any saved session and marks the channel blocked, so no browser cookies are copied.
  channels=$(agent-reach channels 2>/dev/null | python3 -I -c '
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
print(" ".join(c["name"] for c in data.get("channels", []) if c.get("login")))
')
  for c in $channels; do agent-reach logout "$c" >/dev/null 2>&1 || log "could not block $c"; done
  log "agent-reach ready; logins and cookie reuse blocked for: ${channels:-none}"
fi

# 3. FFmpeg 7+ is needed only to render Lemo-OpusCar films (report only; system software is the user's call)
if command -v ffmpeg >/dev/null 2>&1; then
  v=$(ffmpeg -version 2>/dev/null | sed -n '1s/^ffmpeg version n\{0,1\}\([0-9][0-9]*\)\..*/\1/p')
  [ -n "$v" ] && [ "$v" -lt 7 ] && log "ffmpeg $v.x found; Lemo-OpusCar rendering needs 7+ (docs/TOOLS-SETUP.md)"
else
  log "ffmpeg not found; Lemo-OpusCar rendering needs 7+"
fi

# FreeLLMAPI is deliberately not installed (deferred; needs the owner's approval).
exit 0
