#!/usr/bin/env bash
# R3: tfd debug rebuild time with the incremental cache on and off, through pi-config's cargo
# wrapper (sccache on, target/ in the worktree). The profile sets incremental: sccache refuses
# CARGO_INCREMENTAL=1. Usage: bin/heavy -- docs/data/r3_incremental.sh <tfd worktree>
set -euo pipefail
W=$1; cd "$W"
LOG=${R3_LOG:-/tmp/r3-build.log}; : > "$LOG"
export RUSTUP_HOME=/home/agent/.rustup CARGO_HOME=/home/agent/.cargo
t() { local s=$EPOCHREALTIME; "$@" >>"$LOG" 2>&1 || { echo "cargo failed, see $LOG" >&2; exit 1; }; awk -v a="$s" -v b="$EPOCHREALTIME" 'BEGIN{printf "%.1f", b-a}'; }
for mode in true false; do
  rm -rf "$W/target"
  export CARGO_PROFILE_DEV_INCREMENTAL=$mode CARGO_PROFILE_TEST_INCREMENTAL=$mode
  cold=$(t cargo test --workspace --no-run)
  noop=$(t cargo test --workspace --no-run)
  echo '// r3 probe' >> codegen/src/error.rs; leaf=$(t cargo test --workspace --no-run)
  git restore codegen/src/error.rs; leaf2=$(t cargo test --workspace --no-run)
  echo '// r3 probe' >> common/src/lib.rs; root=$(t cargo test --workspace --no-run)
  git restore common/src/lib.rs; root2=$(t cargo test --workspace --no-run)
  size=$(du -sb target | cut -f1); inc=$(du -sbc target/debug/incremental 2>/dev/null | tail -1 | cut -f1)
  echo "incremental=$mode cold=$cold noop=$noop leaf_edit=$leaf leaf_revert=$leaf2 root_edit=$root root_revert=$root2 target_bytes=$size incremental_bytes=$inc"
done
