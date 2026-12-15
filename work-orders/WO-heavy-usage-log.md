# WO-heavy-usage-log: log each heavy job's use

Status: **stage 1 dispatched**, 2026-12-10. Integrator: vps-setup.

## Task Summary

Each heavy job appends one line to a usage log when it releases its slot: how long it waited, how long it held the slot, its CPU time and its largest process. The log is the evidence for redesigning how heavy jobs share the cores (owner 2026-12-10, via charlie's hand-off `~/Developer/notes/suite-time/heavy-sharing-handoff.md`: "Yeah let's design something better for heavy work sharing"). It changes no scheduling.

## Why log first

A full tfd suite runs 312 s on 2 of 8 cores, and nothing records heavy-job use (handoff § Measurements). Any sharing design (tokens per core, width at start) is judged by waits, wall time and CPU per job. The model proxy took the same path (`decisions/providers/002-model-proxy.md`, owner 2026-12-06: log first).

## Mechanism

- **One writer: `slot()`** in `bin/heavy_slot.py`. Every heavy job takes its slot there: `bin/heavy`, `bin/test` and `bin/cargo` through `bin/heavy`, and tfd's `run_tests.py` by importing the module. No other site writes the log.
- **When:** on leaving the with-block, on a normal exit and when the body raises. A body exception is re-raised after the line is written. A failure to write the line raises; it is never swallowed.
- **Not logged:** a nested `slot()` that takes no slot (`HEAVY_SLOT_HELD` set). Its use is inside the outer job's line.
- **Where:** `~/.cache/heavy-slots/usage-YYYY-MM.jsonl` (UTC month of the write; readers read the month files newest first), beside the lock files, so tests that set `HOME` isolate it with the locks. One JSON object per line, written with one `os.write` on an `O_APPEND` descriptor, so concurrent jobs do not interleave.
- **Fields:**

| field | value |
|---|---|
| `start` | epoch seconds when `slot()` was entered |
| `waited_s` | entry to acquiring the lock |
| `held_s` | acquiring to release |
| `user_s`, `sys_s` | the job's cgroup `cpu.stat` `user_usec`, `system_usec`, release minus acquire |
| `mem_peak_bytes` | the job's cgroup `memory.peak` at release |
| `slots` | `HEAVY_SLOTS` in force |
| `slot` | the index held |
| `load1` | 1-minute load average at acquire |
| `pid`, `cwd`, `command` | as in the holder's info file |
| `outcome` | `"ok"`; `"exit <n>"` for a `SystemExit` with an integer code (`"exit 1"` for any other code); `"raised"`; `"reaped"` on a reaped row |

A reaped row's `anon_peak_bytes` is `null`: the sampler died with the job's wrapper.

**The job's cgroup** is the scope `slot()` runs in: `bin/heavy` enters `heavy.slice` (`enter_slice`) before it takes the slot, as tfd's `run_tests.py` already does, so the wrapper and every descendant share one scope. The cgroup counts a descendant its parent never reaps; `getrusage(RUSAGE_CHILDREN)` does not (replanned 2026-12-10: charlie's tfd cross-run logged 282 s of CPU where `/usr/bin/time` measured 578 s). Where there is no cgroup file (macOS), `user_s`, `sys_s` and `mem_peak_bytes` are `null`. Where there is one, a missing `cpu.stat` or `memory.peak`, or a `slot()` outside `heavy.slice`, raises.

## Preparatory refactor

`none`: `slot()` is the one producer of a held slot (`rg -n 'def slot|slot\(' bin/ ` and tfd's `_heavy_slot`), and the log adds one write at its exit.

## Acceptance rows (`tests/heavy-slots.test.ts`)

1. A `bin/heavy -- <cmd>` run appends exactly one line with every field above; `outcome` is `ok`.
2. A run whose child burns CPU (`python3 -c` busy loop of ~0.3 s) logs `user_s` at least 0.2: the child's time is counted.
7. A run whose command leaves an orphaned grandchild burning ~0.4 s of CPU (`sh -c '(busy &); sleep 0.8'`) logs `user_s` at least 0.3: an unreaped descendant is counted.
8. A run whose child allocates ~200 MB logs `mem_peak_bytes` of at least 200 MB.
9. `slot()`'s cgroup lookup outside `heavy.slice` raises, naming the cgroup.
3. A second run that waited on a held slot logs `waited_s` at least the time it waited (hold for ~1.5 s, expect ≥ 1).
4. A nested run (`HEAVY_SLOT_HELD` set) appends no line.
5. A `slot()` whose body raises logs `outcome` `raised`, and the original exception reaches the caller (drive `slot()` from `python3 -c`).
6. An unwritable log (a directory at the current month's file) makes the run fail with an error naming the path. The error is printed to stderr. A run whose command exits non-zero keeps that status; a run that would exit 0 exits 1 (owner ruling 2026-12-15, Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`, #80).

Each row shows the revert or mutation that turns it red.

## Docs

- `README.md` § the `bin/heavy` line: one sentence naming the log and its fields' home (this order until a design doc exists).
- `decisions/external-tools/010-heavy-job-slots.md` § Later: one dated line.

## Stage 2 (not dispatched)

Written as `work-orders/WO-heavy-sharing.md` (2026-12-12), which carries the items below.

Status: stage 1 landed 2026-12-10 (`d4722d2`). Stage 2 builds the sharing the owner ruled on 2026-12-10 (`decisions/external-tools/010-heavy-job-slots.md` § Tokens per core, § A memory gate replaces the job count): one token per core, a fair share of 8 ÷ (jobs running), and a gate on the heavy jobs' memory in place of the job count. The memory threshold is set from the log (§ A memory gate, recorder's reading).

Carried into stage 2:
- `outcome` reads a `SystemExit` as `raised`, so a red tfd run (`run_tests.py` exits 1) looks like a crash (charlie, 2026-12-10). Record the exit status instead: `ok`, `exit <n>` for a `SystemExit`, `raised` for any other exception.
