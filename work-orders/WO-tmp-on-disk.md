# WO-tmp-on-disk: /tmp moves to disk and becomes the one scratch dir

**Ruling** (owner 2026-12-08, `$7u0xzl3ntDdnX3c5i17hPdl60vbh10hB-2fxAtyOYV0`: "Recommended sounds good as long as both tmp dirs get merged", to vps-setup's options for taking /tmp out of RAM; the recommendation was "mask tmp.mount and reboot, so /tmp is a plain directory on the root disk; extend the scratch sweep to our /tmp entries untouched for 24 hours").

**Recorder's reading:** "both tmp dirs" are `/tmp` and the heavy scratch dir `~/Developer/scratch/tmp` (README § heavy.slice). Once `/tmp` is on disk the second dir has no reason to exist, so heavy work uses `/tmp` and one sweep covers it.

**Holding now:** waiting on the owner's root step (O1).

## Why

`/tmp` on tfd-box is tmpfs, capped at 12 GB of the box's 22 GB RAM. On 2026-12-08 it reached 91% (chatd `#ops` alert), almost all of it seat work dirs written straight to `/tmp/wo*` and old probes, none touched for a day. `bin/heavy` already moves test and build scratch to disk, but only for commands it runs.

## Stages

- **O1 (owner, root).** `sudo systemctl mask tmp.mount`, then reboot. A reboot ends every pi seat and Claude Code session; vps-setup restarts the seats afterwards.
- **S1 (after O1).** One scratch dir:
  - `heavy_slot.scratch_path()` defaults to `/tmp`. `HEAVY_SCRATCH` stays as the tests' redirect.
  - On Linux, `bin/heavy` and `heavy_slot`'s slice entry refuse to run when `/tmp` is a tmpfs mount (read `/proc/self/mounts`), naming this order. Without the refusal a box that lost the mask would put every suite's scratch back in RAM.
  - `bin/scratch-sweep`'s `/tmp` target removes a top-level entry owned by this user, other than a socket or FIFO, when nothing within 3 levels below it changed for 24 hours. The `any_entry`, depth-0 target on the old dir goes.
  - Remove `~/Developer/scratch/tmp` once S1 lands.
  - Docs: APPEND_SYSTEM § Scratch locations (`/tmp` is disk-backed on the Debian box and swept after 24 hours; it still holds only what you can lose today), README § heavy.slice, and supersession notes on decisions settings/005 and settings/011.
  - Tests: the refusal (a fake mounts file with tmpfs on `/tmp`, red when the check is removed), the sweep's owner, type and depth rules against a temp dir, and the default path.
- **S2.** Cross-repo: tfd's harness loads `heavy_slot.py` (`tests/run_tests.py` `_load_heavy_slot`). Run tfd's suite on the S1 tip before pushing.

## Preparatory refactor

none: the sweep is already table-driven (`TARGETS` in `bin/scratch-sweep`), so the `/tmp` target is one row with its own match function.
