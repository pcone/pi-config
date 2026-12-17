#!/bin/bash
# One reviewer run of the 2026-12-18 DeepSeek level trial (docs/investigations/deepseek-1214-trial-2026-12.md).
# Usage: TRIAL_DIR=<output dir> reviewer-run-1218.sh <case> <level> <checkout> <brief file>
# Arms differ only in <level> (high|low): same model, system prompt (review-code-trial-1218.md), tools, brief and checkout.
# Writes <case>-<level>.md and .err, the session under TRIAL_DIR/sessions/<case>-<level>/, and a runlog line.
case=$1; lvl=$2; co=$3; brief=$4
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR to the output directory}
PC=$(cd "$B/../../.." && pwd)
[ -f "$brief" ] && [ -d "$co" ] || { echo "missing brief or checkout" >&2; exit 2; }
mkdir -p "$D/sessions/$case-$lvl"; cd "$co" || exit 1
s=$(date +%s)
CHATD_SOCKET=/nonexistent/x.sock timeout ${TRIAL_TIMEOUT:-1800} pi -p -ne -e "$PC/extensions/spend-pace.ts" \
  --model "opencode-go/deepseek-v4.1-flash:$lvl" --tools read,grep,find,ls,bash \
  --session-dir "$D/sessions/$case-$lvl" --append-system-prompt "$B/review-code-trial-1218.md" \
  "$(cat "$brief")" > "$D/$case-$lvl.md" 2> "$D/$case-$lvl.err"
rc=$?; e=$(date +%s)
echo "$case $lvl rc=$rc wall=$((e-s))s bytes=$(wc -c < "$D/$case-$lvl.md")" >> "$D/runlog.txt"
