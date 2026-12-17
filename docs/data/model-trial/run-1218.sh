#!/bin/bash
# Driver for the 2026-12-18 reviewer level trial. Each case runs its high and low arms side by side, so
# time of day and provider load fall on both arms alike. tfd checkouts drop target/ after their case.
# Usage: TRIAL_DIR=<dir> run-1218.sh gate|stress
B=$(cd "$(dirname "$0")" && pwd); D=${TRIAL_DIR:?set TRIAL_DIR}; mkdir -p "$D"
if [ "$1" = gate ]; then
  for n in $(seq 1 12); do
    for l in high low; do "$B/reviewer-run-1218.sh" "$n" "$l" "$HOME/Developer/wt/tfd-trial-$n" "$B/reviewer-brief-$n.md" </dev/null & done; wait
  done
else
  tail -n +2 "$B/stress-1218/stress.tsv" | cut -f1,5 | while IFS=$'\t' read -r c k; do
    for l in high low; do "$B/reviewer-stress-run-1218.sh" "$c" "$k" "$l" </dev/null & done; wait
    co=$HOME/Developer/wt/ds-stress-$c; [ -f "$co/Cargo.toml" ] && rm -rf "$co/target"
  done
fi
