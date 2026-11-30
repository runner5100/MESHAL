#!/usr/bin/env bash
# Install the Agent Reach CLI (pinned release, pinned dependencies) and keep it logged out:
# `agent-reach logout <channel>` clears any saved session and marks the channel blocked, so no
# browser cookies are ever copied. Safe to run every session.
set -u
export PATH="$HOME/.local/bin:$PATH"
here=$(cd "$(dirname "$0")/.." && pwd)
AGENT_REACH_VERSION=v1.6.1
log() { echo "[meshal] $*"; }
if ! command -v agent-reach >/dev/null 2>&1; then
  command -v uv >/dev/null 2>&1 || { log "uv not found: install it from https://docs.astral.sh/uv/ to get Agent Reach"; exit 0; }
  log "installing Agent Reach $AGENT_REACH_VERSION"
  uv tool install --quiet -c "$here/constraints.txt" \
    "https://github.com/Panniantong/Agent-Reach/releases/download/${AGENT_REACH_VERSION}/agent-reach.zip" \
    || { log "Agent Reach install failed (network?)"; exit 0; }
  agent-reach setup >/dev/null 2>&1 || log "agent-reach setup reported a problem (run: agent-reach doctor)"
fi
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
exit 0
