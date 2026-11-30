#!/usr/bin/env bash
# The only allowed way to add a skill to this repository: scan with SkillSpector first, install second.
#
#   scripts/safe-install-skill.sh <owner/repo | https://github.com/owner/repo> <skill-name | '*'> [--reviewed "why it is safe"]
#
# 1. Shallow-clones the source into a temporary folder (no code from it is run).
# 2. Scans each requested skill folder with `skillspector scan --no-llm` (static, no API key).
# 3. Installs only when every scan says SAFE. CAUTION or DO_NOT_INSTALL stops the install, unless the
#    findings were read line by line, judged false positives, and the reason is given with --reviewed.
# 4. Installs with the official skills CLI, then checks the installed files match what was scanned.
# 5. Keeps every existing skill and its skills-lock.json entry unchanged; only new entries are added.
# Every decision is appended to docs/skill-scans/LOG.md.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"

die() { echo "✗ $*" >&2; exit 1; }
[ $# -ge 2 ] || die "usage: $0 <owner/repo | github URL> <skill-name | '*'> [--reviewed \"reason\"]"
src=$1; want=$2; shift 2
reviewed=""
if [ "${1:-}" = "--reviewed" ]; then
  reviewed=${2:-}
  [ -n "$reviewed" ] || die "--reviewed needs a reason"
fi

repo_root=$(git rev-parse --show-toplevel 2>/dev/null) || die "run inside the repository"
cd "$repo_root"
command -v skillspector >/dev/null || die "SkillSpector is not installed: run bash scripts/setup-tools.sh"
command -v npx >/dev/null || die "npx (Node.js) is needed"

case "$src" in
  https://*|git@*) url=$src ;;
  */*) url="https://github.com/$src" ;;
  *) die "source must be owner/repo or a git URL" ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git clone --quiet --depth 1 "$url" "$work/src" || die "could not clone $url"
commit=$(git -C "$work/src" rev-parse --short HEAD)

# Find skill folders by the name in each SKILL.md front matter (test fixtures and vendored code are skipped).
mapfile -t found < <(find "$work/src" -name SKILL.md -not -path '*/.git/*' -not -path '*/node_modules/*' \
  -not -path '*/test*/*' -not -path '*/fixtures/*' | while read -r f; do
    n=$(sed -n '1,/^---$/{/^name:/{s/^name:[[:space:]]*//;s/["'\'']//g;p;q}}' "$f" | tr -d '\r')
    [ -n "$n" ] && printf '%s\t%s\n' "$n" "$(dirname "$f")"
  done | sort -u -t$'\t' -k1,1)

targets=()
for row in "${found[@]}"; do
  n=${row%%$'\t'*}
  if [ "$want" = "*" ] || [ "$want" = "$n" ]; then targets+=("$row"); fi
done
[ ${#targets[@]} -gt 0 ] || die "no skill named '$want' in $url (found: $(printf '%s ' "${found[@]%%$'\t'*}"))"

mkdir -p docs/skill-scans
log=docs/skill-scans/LOG.md
[ -f "$log" ] || printf '# SkillSpector scan log\n\n| Date (UTC) | Skill | Source @ commit | Score | Verdict | Decision |\n|---|---|---|---|---|---|\n' > "$log"
today=$(date -u +%Y-%m-%dT%H:%MZ)

blocked=0
for row in "${targets[@]}"; do
  n=${row%%$'\t'*}; dir=${row#*$'\t'}
  [ -e ".agents/skills/$n" ] && die "skill '$n' already exists; existing skills are never replaced"
  report="$work/$n.json"
  skillspector scan "$dir" --no-llm --format json --output "$report" >/dev/null 2>"$work/$n.err" \
    || [ -s "$report" ] || die "SkillSpector failed on $n: $(tail -2 "$work/$n.err")"
  read -r score rec < <(python3 -I -c 'import json,sys; r=json.load(open(sys.argv[1]))["risk_assessment"]; print(r["score"], r["recommendation"])' "$report")
  echo "• $n: score $score, $rec"
  if [ "$rec" != "SAFE" ]; then
    python3 -I -c '
import json, sys
for i in json.load(open(sys.argv[1]))["issues"]:
    loc = i.get("location") or {}
    where = "%s:%s" % (loc.get("file"), loc.get("start_line"))
    print("   [%s] %s %s %s" % (i.get("severity"), i.get("id"), where, str(i.get("finding"))[:90]))
' "$report" || true
    if [ -z "$reviewed" ]; then
      echo "| $today | $n | $src @ $commit | $score | $rec | blocked |" >> "$log"
      blocked=1
    else
      echo "| $today | $n | $src @ $commit | $score | $rec | installed after manual review: ${reviewed//|/\/} |" >> "$log"
    fi
  else
    echo "| $today | $n | $src @ $commit | $score | $rec | installed |" >> "$log"
  fi
done
[ $blocked -eq 0 ] || die "not installed: read every finding above in the source; if all are false positives, ask the owner, then re-run with --reviewed \"reason\""

# Install with the official skills CLI, keeping existing lock entries exactly as they are.
cp skills-lock.json "$work/lock-before.json" 2>/dev/null || echo '{"version":1,"skills":{}}' > "$work/lock-before.json"
for row in "${targets[@]}"; do
  n=${row%%$'\t'*}; dir=${row#*$'\t'}
  npx -y skills add "$url" --skill "$n" -y >/dev/null 2>&1 || die "skills CLI failed for $n"
  if ! diff -r "$dir" ".agents/skills/$n" >/dev/null; then
    rm -rf ".agents/skills/$n" ".claude/skills/$n"
    die "$n: installed files differ from the scanned copy (source changed between scan and install); removed it"
  fi
  [ -f ".claude/skills/$n/SKILL.md" ] || die "$n installed but not linked into .claude/skills"
  echo "✓ $n installed and linked"
done
python3 -I - "$work/lock-before.json" skills-lock.json <<'PY'
import json, sys
before = json.load(open(sys.argv[1])); after = json.load(open(sys.argv[2]))
skills = dict(before.get("skills", {}))
for name, entry in after.get("skills", {}).items():
    skills.setdefault(name, entry)          # existing entries stay exactly as they were
before["skills"] = dict(sorted(skills.items()))
open(sys.argv[2], "w").write(json.dumps(before, indent=2, ensure_ascii=False) + "\n")
PY
echo "Done. Review, then commit .agents/skills .claude/skills skills-lock.json $log"
