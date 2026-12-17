#!/bin/bash
# One blind DeepSeek review of a Hy4 implementation, 2026-12-12 trial.
# Usage: TRIAL_DIR=<output dir> docs/data/model-trial/implementer-review.sh <n> <role>
# role is code or tests (agents/review-<role>.md). The brief is implementer-review-<n>-<role>-brief.md
# in this directory. Needs the tfd worktree ~/Developer/wt/tfd-impl-<n> holding the implementation.
n=$1; role=$2
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR to the output directory}
cd "$HOME/Developer/wt/tfd-impl-$n" || exit 1
sys=$HOME/Developer/pi-config/agents/review-$role.md
s=$(date +%s)
CHATD_SOCKET=/nonexistent/x.sock timeout 5400 pi -p --no-session --no-extensions --model opencode-go/deepseek-v4.1-flash --append-system-prompt "$sys" "$(cat "$B/implementer-review-$n-$role-brief.md")" > "$D/$n-ds-review-$role.md" 2> "$D/$n-ds-review-$role.err"
echo "$n ds-review-$role rc=$? wall=$(( $(date +%s)-s ))s bytes=$(wc -c < "$D/$n-ds-review-$role.md")" >> "$D/runlog.txt"
