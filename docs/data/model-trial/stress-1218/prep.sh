#!/bin/bash
# Make one detached checkout per stress case at its reviewed tip: ~/Developer/wt/ds-stress-<case>.
# A sha missing from the main clone is fetched from the sibling clones that hold it (stress.tsv notes).
set -e
D=$(cd "$(dirname "$0")" && pwd)
declare -A MAIN=([tfd]=$HOME/Developer/tfd-charlie [pi-config]=$HOME/Developer/pi-config [pi-memory]=$HOME/Developer/pi-memory)
SIBS="$HOME/Developer/tfd-theta $HOME/Developer/tfd-sigma $HOME/Developer/tfd-delta $HOME/Developer/tfd-jerry $HOME/Developer/tfd-triage"
tail -n +2 "$D/stress.tsv" | cut -f1,2,8 | sort -u | while IFS=$'\t' read -r c repo tip; do
  co=$HOME/Developer/wt/ds-stress-$c; m=${MAIN[$repo]}
  [ -d "$co" ] && continue
  if ! git -C "$m" cat-file -e "$tip^{commit}" 2>/dev/null; then
    for s in $SIBS; do git -C "$s" cat-file -e "$tip^{commit}" 2>/dev/null && { git -C "$m" fetch -q "$s" "$(git -C "$s" rev-parse "$tip^{commit}")"; break; }; done
  fi
  git -C "$m" worktree add -q --detach "$co" "$tip"
  echo "$c $repo $(git -C "$co" rev-parse --short=9 HEAD)"
done
# Node checkouts share the main clone's installed modules.
for co in $HOME/Developer/wt/ds-stress-*; do
  r=$(git -C "$co" rev-parse --git-common-dir)
  case "$r" in
    $HOME/Developer/pi-config/*) for nm in node_modules extensions/node_modules; do [ -e "$co/$nm" ] || ln -s "$HOME/Developer/pi-config/$nm" "$co/$nm"; done;;
    $HOME/Developer/pi-memory/*) [ -e "$co/node_modules" ] || ln -s "$HOME/Developer/pi-memory/node_modules" "$co/node_modules";;
  esac
done
