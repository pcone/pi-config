#!/bin/bash
# One stress-set reviewer run of the 2026-12-18 level trial. Arms differ only in <level>.
# Usage: TRIAL_DIR=<dir> reviewer-stress-run-1218.sh <case> <kind> <level>
# Uses the original brief stress-1218/<case>-<kind>-brief.md with its worktree path rewritten to ~/Developer/wt/ds-stress-<case>,
# and the role's production prompt agents/<review-code|review-tests>.md (frontmatter stripped).
c=$1; k=$2; lvl=$3
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR}; PC=$(cd "$B/../../.." && pwd)
co=$HOME/Developer/wt/ds-stress-$c; [ -d "$co" ] || { echo "no checkout $co" >&2; exit 2; }
old=$(awk -F'\t' -v c="$c" -v k="$k" '$1==c && $5==k {print $11}' "$B/stress-1218/stress.tsv" | sed 's/ (.*)$//')
role=review-code; case "$k" in review-tests*) role=review-tests;; esac
mkdir -p "$D/stress" "$D/sessions/s$c-$k-$lvl"
awk 'NR==1&&/^---/{f=1;next} f&&/^---/{f=0;next} !f' "$PC/agents/$role.md" > "$D/stress/$role-prompt.md"
brief=$(sed "s#$old#$co#g" "$B/stress-1218/$c-$k-brief.md")
cd "$co" || exit 1; s=$(date +%s)
CHATD_SOCKET=/nonexistent/x.sock timeout ${TRIAL_TIMEOUT:-2400} pi -p -ne -e "$PC/extensions/spend-pace.ts" \
  --model "opencode-go/deepseek-v4.1-flash:$lvl" --tools read,grep,find,ls,bash \
  --session-dir "$D/sessions/s$c-$k-$lvl" --append-system-prompt "$D/stress/$role-prompt.md" \
  "$brief" > "$D/stress/$c-$k-$lvl.md" 2> "$D/stress/$c-$k-$lvl.err"
rc=$?; e=$(date +%s)
echo "s$c $k $lvl rc=$rc wall=$((e-s))s bytes=$(wc -c < "$D/stress/$c-$k-$lvl.md")" >> "$D/runlog.txt"
