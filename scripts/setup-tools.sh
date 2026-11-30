#!/usr/bin/env bash
# Install the standalone CLIs MESHAL's skills rely on (pinned versions), and lock Agent Reach down to
# public, logged-out reading. Used by the MESHAL cloud environment's setup script; projects that enable
# MESHAL get the same installers through the plugins' SessionStart hooks.
#   bash scripts/setup-tools.sh
# Never fails the session: a step that cannot run is reported and skipped.
set -u
here=$(cd "$(dirname "$0")/.." && pwd)
bash "$here/plugins/meshal-core/scripts/install-skillspector.sh"
bash "$here/plugins/agent-reach/scripts/install-agent-reach.sh"

# FFmpeg 7+ is needed only to render Lemo-OpusCar films (report only; system software is the owner's call)
if command -v ffmpeg >/dev/null 2>&1; then
  v=$(ffmpeg -version 2>/dev/null | sed -n '1s/^ffmpeg version n\{0,1\}\([0-9][0-9]*\)\..*/\1/p')
  [ -n "$v" ] && [ "$v" -lt 7 ] && echo "[meshal] ffmpeg $v.x found; Lemo-OpusCar rendering needs 7+ (docs/TOOLS-SETUP.md)"
else
  echo "[meshal] ffmpeg not found; Lemo-OpusCar rendering needs 7+"
fi
# FreeLLMAPI is deliberately not installed (deferred; needs the owner's approval).
exit 0
