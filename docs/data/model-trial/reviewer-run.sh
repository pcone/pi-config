#!/bin/bash
# One blind reviewer run of the 2026-12-12 trial (docs/investigations/reviewer-implementer-trial-2026-12.md).
# Usage: TRIAL_DIR=<output dir> docs/data/model-trial/reviewer-run.sh <n> <model-short> <model-id>
# Reads the brief reviewer-brief-<n>.md from this directory; writes <n>-<model-short>.md and .err
# and a runlog line to TRIAL_DIR. TRIAL_DIR must also hold review-code-adapted.md (the trial's
# system prompt; not kept, see the page's Limits). Needs the tfd worktree ~/Developer/wt/tfd-trial-<n>
# at the landing's merge commit.
n=$1; m=$2; id=$3
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR to the output directory}
cd "$HOME/Developer/wt/tfd-trial-$n" || exit 1
s=$(date +%s)
CHATD_SOCKET=/nonexistent/x.sock timeout ${TRIAL_TIMEOUT:-1500} pi -p --no-session --no-extensions --model "$id" --append-system-prompt "$D/review-code-adapted.md" "$(cat "$B/reviewer-brief-$n.md")" > "$D/$n-$m.md" 2> "$D/$n-$m.err"
rc=$?; e=$(date +%s)
echo "$n $m rc=$rc wall=$((e-s))s bytes=$(wc -c < "$D/$n-$m.md")" >> "$D/runlog.txt"
