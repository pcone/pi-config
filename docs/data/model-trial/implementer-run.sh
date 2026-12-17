#!/bin/bash
# One implementer run of the 2026-12-12 trial (docs/investigations/reviewer-implementer-trial-2026-12.md).
# Usage: TRIAL_DIR=<output dir> [IMPL_TIMEOUT=<seconds>] docs/data/model-trial/implementer-run.sh <n>
# n is the WO number (571, 584 or 589). Reads implementer-brief-<n>.md from this directory and
# needs the tfd worktree ~/Developer/wt/tfd-impl-<n> at the dispatch commit. Output: <n>-hy4.md and .err,
# and a runlog line in TRIAL_DIR. The default cap is 3600 s; see the page's Data for the retries.
n=$1
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR to the output directory}
cd "$HOME/Developer/wt/tfd-impl-$n" || exit 1
base=$(git rev-parse HEAD); s=$(date +%s)
CHATD_SOCKET=/nonexistent/x.sock timeout ${IMPL_TIMEOUT:-3600} pi -p --no-session --no-extensions --model opencode-go/hy4-flash "$(cat "$B/implementer-brief-$n.md")" > "$D/$n-hy4.md" 2> "$D/$n-hy4.err"
rc=$?; e=$(date +%s)
echo "$n hy4 rc=$rc wall=$((e-s))s bytes=$(wc -c < "$D/$n-hy4.md") commits=$(git rev-list --count "$base..HEAD") dirty=$(git status -s | wc -l)" >> "$D/runlog.txt"
