#!/usr/bin/env bash
# Install SkillSpector at a pinned commit with pinned dependencies. Skips when already installed.
set -u
export PATH="$HOME/.local/bin:$PATH"
here=$(cd "$(dirname "$0")" && pwd)
SKILLSPECTOR_COMMIT=aadffa3c4284877924df1b63e559ec3e8318281c   # v2.13.7
if command -v skillspector >/dev/null 2>&1; then echo "[meshal] skillspector present: $(skillspector --version 2>/dev/null)"; exit 0; fi
command -v uv >/dev/null 2>&1 || { echo "[meshal] uv not found: install it from https://docs.astral.sh/uv/ to get SkillSpector"; exit 0; }
echo "[meshal] installing SkillSpector @ ${SKILLSPECTOR_COMMIT:0:7}"
uv tool install --quiet --python 3.13 -c "$here/skillspector-constraints.txt" \
  "git+https://github.com/NVIDIA/skillspector.git@${SKILLSPECTOR_COMMIT}" \
  || echo "[meshal] SkillSpector install failed (network?)"
exit 0
