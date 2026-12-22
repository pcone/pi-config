---
title: "Heavy jobs take a machine-wide slot"
type: decision
status: accepted
date: 2026-11-05
---

# Heavy jobs take a machine-wide slot (external-tools/010)

**Ruling (owner, 2026-11-05, in Claude session 8f90746f).** On 2026-11-05 the box (6 cores, 8 GB)
reached a 1-minute load of ~280 with five full suites and builds running at once, and timings and
gates went bad together. Asked what kind of job queue to build, Scott picked "Slot lock in the
harness (Recommended)".

What it settles, in the recorder's reading of the option he picked:
- A machine-wide semaphore: `flock` on lock files under `~/.cache/heavy-slots/`. The kernel releases
  a lock when its holder dies, so a lock never goes stale.
- The tools that start heavy work take a slot themselves, so no agent has to cooperate: tfd's
  `tests/run_tests.py` (a full suite and its release build) holds one for its run.
- A `heavy -- <cmd>` wrapper covers every other heavy command (a cargo build, a bun suite, a
  benchmark). A waiter prints who holds the slot (pid, command, start time, cwd).
- One slot to start with. A process that already holds one (an env var marks it) does not wait
  again, so a wrapped `run_tests.py` does not deadlock on itself.
- The tool lives in pi-config, so every repo shares it.

**Rejected:** a queue daemon with priorities (a long-lived process and more machinery); policy only,
with load checks in briefs (agents did not follow it reliably on 2026-11-05).

Carrier: [WO-2026-079](../../work-orders/WO-2026-079-heavy-job-slots.md).

## Outcome (landed 2026-11-05, order WO-2026-079)

On two commits:

- `819c263` — `bin/heavy` (the CLI), `bin/heavy_slot.py` (`slot()`, the importable form), and
  `tests/heavy-slots.test.ts` (one test per order row). `.gitignore` un-ignores the two scripts;
  `bin/` stays ignored for the binary tools.
- `8deeda1` — the README line.

Waiting polls the slots with `LOCK_EX | LOCK_NB` every 0.5 s, not one blocking `flock`: a waiter
over N slots must wake when any slot frees, and must print the holder every 60 s. The kernel still
releases each lock when its holder dies.

**Superseded in part (owner ruling 2026-12-15, Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #75):** the first wait line prints at the first refusal, not after 60 s. Every wait line ends with the waiter's seconds waited.

**Superseded in part (owner ruling 2026-12-15, Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`, #78):** a run from outside `heavy.slice` refuses (exit 2, naming the unit) when the unit is not loaded. With no unit file, `systemd-run --slice=<name>` makes an uncapped slice (checked on `heavytest.slice`).

**Accepted (owner ruling 2026-12-15, Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`, #79):** when `bin/heavy` is SIGKILLed, its direct child dies too (`PR_SET_PDEATHSIG`, Linux only). The child's own descendants run on without a slot until the next admission reaps their scope.

## Slots per machine — three on the box (owner, 2026-11-27, Claude session 6af3ba2a)

The one-slot line above was written for the 6-core Mac. tfd-box has 8 vCPU and 22 GB, and under
`HEAVY_SLOTS=2` two concurrent jobs each used all 8 cores: measured bursts of 36–41 runnable threads,
33–37 % system time, no I/O wait. Asked to pick between 3 slots of 4 cores and 2 slots of 6, Scott
chose **3x4** ("yeah lets do 3x4").

Applied in the box's `~/.zshenv`, not in any tracked file: `HEAVY_SLOTS=3`, `CARGO_BUILD_JOBS=4`,
`RUST_TEST_THREADS=4`. The two Rust vars are what caps a *single* job at 4 cores, which is the half of
the ruling `bin/heavy` cannot enforce.

`bin/heavy_slot.py` keeps its `HEAVY_SLOTS=1` default: a machine states its width in its own
environment, and a repo default of 3 would over-subscribe a 2-core CI runner. A running pi seat picks
the new value up on restart, since the env is read at process start.

**Superseded in part (owner ruling 2026-12-15, Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #58):** the width-1 default is gone for `HEAVY_CORES`. Unset, it refuses the run and names the variable, so a process tree that does not read `~/.zshenv` fails instead of taking one core.

**Superseded in part (owner ruling 2026-12-15, Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #65):** a take never creates a `core-<i>.lock`. `bin/setup` creates the files for `HEAVY_CORES`; a missing one refuses the run, naming the path. A box whose `HEAVY_CORES` grows reruns `bin/setup`.

## Tokens per core (owner, 2026-12-10, DM to vps-setup)

**Superseded in part:** the fixed slot width above, and its 3x4 split on the box. charlie handed the owner's request to vps-setup (`$Gbcg1qm5ZMTesYVq6KmBu-HwbX4_90wxDkHq7ABcdHU`: "Yeah let's design something better for heavy work sharing"). A full tfd suite ran 312 s on 2 of 8 cores on an idle box, CPU-bound (`~/Developer/notes/suite-time/heavy-sharing-handoff.md`). vps-setup offered three options, recommending the first:

- "**A: a token per core (recommended).** The 3 slots become 8 one-core tokens, kept in the same lock files. A job starts with one token and takes free ones as it widens. tfd's test runner asks before each extra worker and hands tokens back as it runs out of rows. A lone suite gets all 8 cores, and overlapping ones split them. The memory cap on heavy jobs stays. This supersedes your 3x4 ruling and tfd R110 (suite width = one slot's share)."
- "**B: width fixed at start.**" A job keeps the tokens free at its start until it ends.
- "**C: no cap.**" The kernel splits the cores.

The owner (`$UYUBig_mRM85vFJ0QEjW-xBQWA82gxrq1fjzSs-loqo`): "Yeah a sounds good. Explain in more detail how this works when multiple jobs are looking for CPU space?"

**Recorder's reading** (vps-setup, as explained to him in reply, not yet answered): two limits. At most 3 heavy jobs run at once, bounding memory. Separately there are 8 core tokens. Each job holds one token while it runs, and takes an extra token per additional worker only while it holds fewer than 8 ÷ (jobs running), returning it when that work ends. cargo takes its fair share at start. The usage log comes first (`work-orders/WO-heavy-usage-log.md`). Mechanism details are the order's, for review.

## A memory gate replaces the job count (owner, 2026-12-10, DM to vps-setup)

**Superseded in part:** the 3-job limit in the reading above. The owner (`$yQMS4KvYfkIKbn_GE0tjB2-14H27FneLP7cUIMrKT5U`): "We should relax the 3 job limit. Currently a lot of our memory is taken up by the tmp ramdisk which we want to get rid of". vps-setup offered:

- "**A: a memory gate (recommended).** No fixed job count. A new heavy job starts only while the heavy jobs' own memory (not counting file cache) is under a threshold, say 12 GB, and otherwise waits. Running jobs are never stopped. Cores are still shared by the 8 tokens."
- "**B: a bigger fixed count,** e.g. 6 jobs."
- "**C: no limit.**"

The owner (`$tHOZjAzCPYR6ffzmidwCv6oZ1_fMWI1e1jcyrpt6gF0`): "Yeah a sounds good."

**Recorder's reading:** the 12 GB figure was an example ("say"); the threshold is set from the usage log. Removing the `/tmp` RAM disk is the owner's own root step (`systemctl mask tmp.mount`).

## The gate is per job kind (owner, 2026-12-12, DM to vps-setup)

**Superseded in part:** the single threshold in the section above. The owner (`$54YPueOA-F7mhhINMgTeTgHqEu73QNth0jC3M4wmJHM`): "Rather than having to assume any heavy job could use 10gb, can we look into unique identification of jobs and remembering peak memory usage for them". The logged peak (`memory.peak`) counts page cache, so it overstated every job. vps-setup offered:

- "**A (recommended):** log the corrected memory now, let a few days build up, then switch the memory check to per-kind peaks, with the budget set from that data. The core sharing doesn't depend on any of this and can go ahead now."
- "**B:** keep the single 10 GB limit, measured correctly."

The owner (`$SaThD6W_Enpa1a7lDtlOSAoWTcNxMRahWKzJKsBQSc8`): "A".

**Recorder's reading:** a kind is the repo plus the program plus its subcommand. A new job starts while the slice's process memory plus its kind's remembered peak fits a budget. Mechanism and stages: `work-orders/WO-heavy-sharing.md`.

## Later

2026-12-04: the slot's command also runs in heavy.slice (agent-chat work-orders/WO-box-isolation.md, owner 2026-12-04).

2026-12-10: each slot holder appends a usage line to `~/.cache/heavy-slots/usage.jsonl` on release, to measure heavy-job use before any sharing design (`work-orders/WO-heavy-usage-log.md`, owner 2026-12-10).

2026-12-12: stage 1 of `work-orders/WO-heavy-sharing.md` landed: core tokens replace the slot locks (`HEAVY_CORES`, `core-<i>.lock`), a job takes its fair share at start, `widen()` and `narrow()` move it, a job's kind (`job_kind`) and process memory (`anon_peak_bytes`) are logged, and a new job's admission kills the scope a dead job left. `bin/cargo` starts the sccache server in its own user unit so no scope holds it. The memory gate (stage 4) waits for the log's data.

## Cooperative yielding between running jobs (owner, 2026-12-22, at tfd-agy's terminal)

**Ruling (owner, 2026-12-22, at tfd-agy's terminal):** "yeah we should add cooperative yielding to the heavy slot system - other jobs can ask for cores, and they should be taken from existing jobs with the aim to end up with an even split between running heavy jobs", and on the `waiters/` + `yield_one()` + `worker_pool.py` design: "also agree on the heavy slot design".

**Superseded in part:** the fixed-hold rule where a job that took all `HEAVY_CORES` on a quiet box kept them until exit (and `WO-heavy-sharing.md` § Prohibitions on not shrinking for share). Running jobs are still never killed or paused.

**Recorder's reading:**
- Waiting jobs hold an exclusive `flock` under `~/.cache/heavy-slots/waiters/wait-<pid>.lock` while blocked in `_acquire()`; dead waiter locks are reaped on probe.
- A shared ordering lock (`~/.cache/heavy-slots/waiter-order.lock`) serializes waiter registration against `widen()` and `slot()`'s extra-start-token loop, giving any registered waiter strict priority over running jobs widening or grabbing extra start tokens. Waiters are not FIFO-ordered against each other or against a newcomer's initial fast-path probe in `_acquire()` (keeping the 2026-11-05 no-queue-daemon ruling).
- Cooperative runners call `yield_one()` between units of work to return excess core tokens (never releasing the last token) toward `_fair_target`: `floor(cores / demanding)` while waiters are registered so no waiter starves on uneven divides, and `ceil(cores / running)` once admitted so uneven divides converge within ±1 without idle cores or oscillation.
- Scope, measured wait/throughput evidence from `~/.cache/heavy-slots/usage-2026-12.jsonl`, and `pi-config`↔`tfd` landing-order compatibility live in `work-orders/WO-heavy-sharing.md` § Cooperative yielding.
