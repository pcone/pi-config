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
- **Where:** `~/.cache/heavy-slots/usage.jsonl`, beside the lock files, so tests that set `HOME` isolate it with the locks. One JSON object per line, written with one `os.write` on an `O_APPEND` descriptor, so concurrent jobs do not interleave.
- **Fields:**

| field | value |
|---|---|
| `start` | epoch seconds when `slot()` was entered |
| `waited_s` | entry to acquiring the lock |
| `held_s` | acquiring to release |
| `user_s`, `sys_s` | `getrusage` `RUSAGE_SELF` plus `RUSAGE_CHILDREN`, release minus acquire |
| `max_rss_kb` | `RUSAGE_CHILDREN` `ru_maxrss` at release: the largest single reaped child over the process's life, not the job's total |
| `slots` | `HEAVY_SLOTS` in force |
| `slot` | the index held |
| `load1` | 1-minute load average at acquire |
| `pid`, `cwd`, `command` | as in the holder's info file |
| `outcome` | `"ok"` or `"raised"` |

`max_rss_kb` is a lower bound on the job's memory. A total needs the job's cgroup, which `bin/heavy`'s parent process is outside; that is stage 2's question if the sharing design needs a memory guard.

## Preparatory refactor

`none`: `slot()` is the one producer of a held slot (`rg -n 'def slot|slot\(' bin/ ` and tfd's `_heavy_slot`), and the log adds one write at its exit.

## Acceptance rows (`tests/heavy-slots.test.ts`)

1. A `bin/heavy -- <cmd>` run appends exactly one line with every field above; `outcome` is `ok`.
2. A run whose child burns CPU (`python3 -c` busy loop of ~0.3 s) logs `user_s` at least 0.2: the child's time is counted.
3. A second run that waited on a held slot logs `waited_s` at least the time it waited (hold for ~1.5 s, expect ≥ 1).
4. A nested run (`HEAVY_SLOT_HELD` set) appends no line.
5. A `slot()` whose body raises logs `outcome` `raised`, and the original exception reaches the caller (drive `slot()` from `python3 -c`).
6. An unwritable log (a directory at `usage.jsonl`) makes the run fail with an error naming the path.

Each row shows the revert or mutation that turns it red.

## Docs

- `README.md` § the `bin/heavy` line: one sentence naming the log and its fields' home (this order until a design doc exists).
- `decisions/external-tools/010-heavy-job-slots.md` § Later: one dated line.

## Stage 2 (not dispatched)

The sharing design, from the owner's answer on tokens per core, width at start, or no cap.
