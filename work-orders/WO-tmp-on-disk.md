# WO-tmp-on-disk: /tmp moves to disk and becomes the one scratch dir

**Ruling** (owner 2026-12-08, `$7u0xzl3ntDdnX3c5i17hPdl60vbh10hB-2fxAtyOYV0`: "Recommended sounds good as long as both tmp dirs get merged", to vps-setup's options for taking /tmp out of RAM; the recommendation was "mask tmp.mount and reboot, so /tmp is a plain directory on the root disk; extend the scratch sweep to our /tmp entries untouched for 24 hours"; the sweep rule below replaces the 24 hours).

**Sweep rule** (owner 2026-12-08, `$aP6sCH2NBN85zo-xe22aAyvFVK-q6ziGWwdmxBWRzQc`: "Ttl of 12 hrs on files inside it instead actually?", revised in `$ihi2wzR8GFwi8vT4htYi2GBhKAU0VTdh-nqVVr6hXBU`: "delete after 12 hrs of no changes to a file, or 72 hrs since creation, whichever comes first?"). This replaces the 24-hour rule on top-level entries above. Superseded by the tool ruling below.

**Tool** (owner 2026-12-08, `$KM6NUtZcORRKo-Z58PoyS0l8Q4Kc0SbyGYvXSO871j4`: "Yeah built-in tool sounds good", to the recommendation to clean /tmp with systemd-tmpfiles (`q /tmp 1777 root root cm:12h`, timer hourly) and drop the 72-hour creation cap, which one tmpfiles line cannot express). **Holding rule:** a file in `/tmp` goes 12 hours after its last change (mtime or ctime), within the hour. Reads do not count, so the 12 hours is exact under `relatime`.

**Recorder's reading:** "both tmp dirs" are `/tmp` and the heavy scratch dir `~/Developer/scratch/tmp` (README § heavy.slice). Once `/tmp` is on disk the second dir has no reason to exist, so heavy work uses `/tmp` and one sweep covers it.

**Holding now:** waiting on the owner's root steps (O1).

## Why

`/tmp` on tfd-box is tmpfs, capped at 12 GB of the box's 22 GB RAM. On 2026-12-08 it reached 91% (chatd `#ops` alert), almost all of it seat work dirs written straight to `/tmp/wo*` and old probes, none touched for a day. `bin/heavy` already moves test and build scratch to disk, but only for commands it runs.

## Stages

- **O1 (owner, root).**
  - `sudo systemctl mask tmp.mount`.
  - `/etc/tmpfiles.d/tmp.conf` holding `q /tmp 1777 root root cm:12h` and `q /var/tmp 1777 root root 30d`. It replaces `/usr/lib/tmpfiles.d/tmp.conf` whole, so it repeats that file's `/var/tmp` line unchanged.
  - The steps are scripted: `sudo sh ~/Developer/notes/vps-setup/tmp-on-disk-o1.sh`.
    The script's timer override (`tmp-on-disk-o1.sh:21-23`) omits `OnBootSec=15min`, so the installed timer never ran. § O1 repair holds the fix.
  - `sudo systemctl edit systemd-tmpfiles-clean.timer` with `[Timer]`, `OnUnitActiveSec=`, `OnBootSec=15min`, `OnUnitActiveSec=1h`. The empty reset clears all timers, so the vendor `OnBootSec=15min` is restated after it.
  - Reboot. A reboot ends every pi seat and Claude Code session; vps-setup restarts the seats afterwards.
- **S1 (after O1).** One scratch dir:
  - `heavy_slot.scratch_path()` defaults to `/tmp`. `HEAVY_SCRATCH` stays as the tests' redirect.
  - On Linux, `bin/heavy` and `heavy_slot`'s slice entry refuse to run when `/tmp` is a tmpfs mount (read `/proc/self/mounts`), naming this order. Without the refusal a box that lost the mask would put every suite's scratch back in RAM.
  - `bin/scratch-sweep` drops its scratch-dir target: tmpfiles owns `/tmp`. Its other targets (cargo, request log) keep their rules.
  - Remove `~/Developer/scratch/tmp` once S1 lands.
  - Docs: APPEND_SYSTEM § Scratch locations (`/tmp` is disk-backed on the Debian box; systemd-tmpfiles deletes a file 12 hours after its last change, so a clone or worktree kept there loses files piecemeal; checkouts belong under `~/Developer/wt`), README § heavy.slice, and supersession notes on decisions settings/005 and settings/011.
  - Tests: the refusal (a fake mounts file with tmpfs on `/tmp`, red when the check is removed) and the default path.
- **S2.** Cross-repo: tfd's harness loads `heavy_slot.py` (`tests/run_tests.py` `_load_heavy_slot`). Run tfd's suite on the S1 tip before pushing.

## Preparatory refactor

none: S1 removes a sweep row and changes one default; the `/tmp` rule lives in the platform's tmpfiles config.

## O1 repair: the timer never ran

The tool ruling (`cm:12h`, owner 2026-12-08) is in force but unexecuted. `ExecMainStartTimestamp` of `systemd-tmpfiles-clean.service` is empty since the 2026-12-12 boot, and `/tmp` grew to 14.8 GB (`docs/investigations/tmp-timer-2026-12.md`). The override's empty `OnUnitActiveSec=` clears the vendor's `OnBootSec=15min` too, and nothing restores it, so the timer has no first trigger.

**Owner step** (root; the agent has no sudo):

```
printf '[Timer]\nOnUnitActiveSec=\nOnBootSec=15min\nOnUnitActiveSec=1h\n' | sudo tee /etc/systemd/system/systemd-tmpfiles-clean.timer.d/override.conf
sudo systemctl daemon-reload
sudo systemctl restart systemd-tmpfiles-clean.timer
sudo systemctl start systemd-tmpfiles-clean.service
```

**Check** (no sudo), by whoever sees the owner's confirmation:

```
systemctl cat systemd-tmpfiles-clean.timer | rg OnBootSec                  # two lines: vendor and override
systemctl show systemd-tmpfiles-clean.service -p ExecMainStartTimestamp    # non-empty
du -xs /tmp 2>/dev/null                                                    # falls by about 8 GB
```

Before the step the first command prints one line (the vendor's) and the second prints `ExecMainStartTimestamp=`; both observed 2026-12-25.

## S2: stopped-timer guard (waits on Q3)

Q3 is open: the owner's 2026-12-25 reply covered the root step, not a guard bound. S2 does not start until it is answered.

- A. **Warn when `/tmp` is above 5 GB and `systemd-tmpfiles-clean.service` has not started in 3 hours, recommended.** `/tmp` was 0.1 GB after the last sweep and 3.5 GB a week into the drift; 5 GB flags a stopped timer without alarming on a big build. The hourly reaper pass (`extensions/subagent-async/reap-pass.ts`) reads `systemctl show ... -p ExecMainStartTimestamp` and adds a `problems` entry; it deletes nothing.
- B. No guard; rely on the 80% disk alarm (`settings/011`), which fires after the cost.

Acceptance, if A (`tests/reap-pass.test.ts`): a fake `systemctl show` through the existing `CommandRunner` seam returns an empty timestamp. With `/tmp` at 6 GB (sparse files) the pass records one `problems` entry; with a timestamp 1 h old, or `/tmp` under 5 GB, none. Mutation: remove the check, red.
