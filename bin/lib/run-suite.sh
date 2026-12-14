#!/bin/sh
# Runs the tfd suite in ~/Developer/tfd inside heavy.slice; writes ~/suite.log and ~/suite.done (rc, wall seconds).
# heavy.slice is sized to this box (high 85%, max 92% of RAM): tfd-box's 16G cap throttles a bigger box's lanes.
export PATH=$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.bun/bin:$PATH LLVM_SYS_211_PREFIX=/usr/lib/llvm-22 TFD_NO_HEAVY_SLOT=1
kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
systemctl --user set-property --runtime heavy.slice MemoryHigh=$((kb * 85 / 100))K MemoryMax=$((kb * 92 / 100))K
rm -f ~/suite.done; cd ~/Developer/tfd; start=$(date +%s)
systemd-run --user --scope --slice=heavy.slice -q python3 tests/run_tests.py </dev/null > ~/suite.log 2>&1
echo rc=$? wall=$(( $(date +%s) - start ))s > ~/suite.done
