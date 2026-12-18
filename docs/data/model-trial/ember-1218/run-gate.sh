#!/bin/bash
# Ember reviewer arm on the 2026-12-18 gate: same prompt, brief, tools and checkout as reviewer-run-1218.sh; only the model differs.
B=$HOME/Developer/pi-config/docs/data/model-trial; PC=$HOME/Developer/pi-config; D=$HOME/Developer/notes/ember-trial/gate
one() { n=$1; co=$HOME/Developer/wt/tfd-trial-$n; mkdir -p "$D/sessions/$n"; cd "$co" || return; s=$(date +%s)
  CHATD_SOCKET=/nonexistent/x.sock timeout 1800 pi -p -ne -e "$PC/extensions/spend-pace.ts" \
    --model "opencode-go/muse-ember-1.1:high" --tools read,grep,find,ls,bash \
    --session-dir "$D/sessions/$n" --append-system-prompt "$B/review-code-trial-1218.md" \
    "$(cat "$B/reviewer-brief-$n.md")" > "$D/$n-ember.md" 2> "$D/$n-ember.err"
  rc=$?; e=$(date +%s); echo "$n ember rc=$rc wall=$((e-s))s bytes=$(wc -c < "$D/$n-ember.md")" >> "$D/runlog.txt"; }
for g in "1 2 3 4" "5 6 7 8" "9 10 11 12"; do for n in $g; do one $n </dev/null & done; wait; done
echo done
