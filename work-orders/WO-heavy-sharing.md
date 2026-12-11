# WO-heavy-sharing: core tokens and a memory gate for heavy jobs

Status: **written, not dispatched**, 2026-12-12. Integrator: vps-setup. Stage 2 of `WO-heavy-usage-log.md`.

## Task Summary

Heavy jobs share the box's cores by tokens and start behind a memory gate, in place of three fixed slots (decision `external-tools/010` § Tokens per core, § A memory gate replaces the job count; owner 2026-12-10: "Yeah a sounds good", twice). A lone job gets every core; overlapping jobs split them fairly; a new job waits while the heavy jobs' own memory is high. Running jobs are never stopped.

## Evidence (`~/.cache/heavy-slots/usage.jsonl`, 1,858 jobs, 2026-12-10 to 2026-12-12)

- Waits are rare: median 0 s, 84 jobs over 30 s, longest 364 s.
- Jobs held over 60 s used a median 1.8 cores and a p90 of 3.1, inside 4-core slots on 8 cores: the fixed width leaves cores idle.
- `mem_peak_bytes`: median 0.14 GiB, p90 3.0, p99 5.4, max 13.8 (one tfd suite, 519 s). The largest sum of concurrent peaks was 13.8 GiB.
- `memory.peak` counts page cache as well as process memory, so these peaks overstate what the gate reads. On 2026-12-12 `heavy.slice` held 2.0 GB `anon` beside 9.8 GB `file`.

## Mechanism

All of it lives in `bin/heavy_slot.py`. `slot()` stays the one entry point every heavy job uses (`bin/heavy`, `bin/test`, `bin/cargo`, and tfd's `run_tests.py` through its import), and keeps its name and signature.

1. **Core tokens.** `HEAVY_CORES` (the box sets 8 in `~/.zshenv`; default 1, as `HEAVY_SLOTS` was) names how many `core-<i>.lock` files exist under `~/.cache/heavy-slots/`. A token is held by an exclusive `flock`, so the kernel frees it when its holder dies. The `slot-<i>` locks are removed, and `slot()` stops reading `HEAVY_SLOTS` (tfd's runner still reads it until stage 3).
2. **Running jobs.** Each job holds `job-<pid>.lock` under `jobs/` for its life, with its info (pid, command, cwd, start, scope cgroup path). The running count is the number of those locks held (`LOCK_NB` probe). A file whose lock is free is a dead job's: the probe removes it.
3. **Admission.** `slot()` waits until both are true, then takes one token:
   - a core token is free;
   - `heavy.slice`'s `memory.stat` `anon` is below `HEAVY_MEM_GATE` (box: 10 GiB, in `~/.zshenv`).
   While waiting it prints the longest holder every 60 s, as it does today, and adds the gate's reading when memory is what blocks.
4. **Fair share.** A job's share is `max(1, HEAVY_CORES // running jobs)`, recomputed on each request.
   - **At start**, `slot()` takes up to its share from the free tokens (at least the one it was admitted with). It exports `HEAVY_CORES_HELD=<n>` and sets `CARGO_BUILD_JOBS` and `RUST_TEST_THREADS` to `n` for the job, replacing the fixed 4s in `~/.zshenv`.
   - **Widening** (for runners that can): `widen()` takes one more free token when the job holds fewer than its share, returning whether it did. `narrow()` returns one. tfd's runner calls them per worker (stage 3).
   - A job that cannot widen keeps its start tokens until it ends. A newcomer meanwhile waits for a free token: cargo cannot shrink mid-build. The log's p90 hold is 172 s.
5. **Dead holders' processes.** At admission, `slot()` checks each dead job's recorded scope. When the scope still has processes, it writes `1` to the scope's `cgroup.kill` and logs one line with `outcome` `"reaped"` and the killed pids. This stops what charlie's SIGKILLed runs left behind (decision 010 § Outcome, "Open").
   - **The exception is sccache.** The `sccache` server starts inside whichever heavy job first runs a build, and is meant to outlive it: it ran in a 35-minute-old scope on 2026-12-12. Before this lands, `bin/cargo` starts the server in its own unit (`systemd-run --user --unit=sccache-server`) when none is running, so no job's scope holds it.
6. **Log.** Each usage line gains `cores_start`, `cores_max`, `jobs_at_start`, `anon_at_start` and `mem_gate`, and drops `slots` and `slot`. `outcome` becomes `ok`, `exit <n>` for a `SystemExit` with a non-zero code, or `raised` for any other exception (carried from `WO-heavy-usage-log.md` § Stage 2).
7. **No cgroup file (macOS):** no `heavy.slice`, so there is no gate and no reaping; tokens work as above. That matches the slice step's existing no-cgroup case (`enter_slice`). On Linux, an unreadable `memory.stat` or `cgroup.kill` raises with the path: there is no fallback.

**The gate's threshold.** The box has 22 GiB of RAM and 8 GiB of swap. Everything outside heavy work used about 4.6 GiB after the 2026-12-12 reboot. A job admitted just under 10 GiB that grows to the p99 peak (5.4 GiB) brings the total to about 20 GiB. Only a job as large as the 13.8 GiB maximum reaches swap. `heavy.slice`'s `MemoryHigh=16G` / `MemoryMax=18G` stay as the hard bound (README § heavy.slice). The number is recorded here, not in code: the box sets it in `~/.zshenv`, and later logs, via `anon_at_start`, re-tune it.

## Stages

1. **pi-config: tokens, gate, share, reaping, log** (this order's rows). The `sccache` unit lands first, as its own commit.
2. **The box's env, before stage 1 lands.** Add `HEAVY_CORES=8` and `HEAVY_MEM_GATE=10737418240` to `~/.zshenv`, and drop `CARGO_BUILD_JOBS=4` and `RUST_TEST_THREADS=4` (stage 1 sets them per job). Both new names are unread until stage 1 lands. Without them, stage 1 would default to one token and run one job at a time. Running pi seats pick the env up on restart, so the seats restart between this stage and stage 1's push.
3. **tfd: the runner widens.** `run_tests.py` sizes `--jobs` from `HEAVY_CORES_HELD`, not `cpu_count / HEAVY_SLOTS`. Its pool calls `widen()` before each extra worker and `narrow()` when a worker finds no rows left. This supersedes tfd R110. Carried by a tfd order vps-setup writes when stage 1 lands. `HEAVY_SLOTS=3` stays in `~/.zshenv` only for tfd's `--jobs` default (8 ÷ 3 = 2 workers on whatever share it starts with), and goes when this stage lands.

## Prohibitions

- No daemon, queue or priorities (decision 010, rejected).
- Never stop or throttle a running job for memory or for share: the gate only delays a start.
- No second entry point: `bin/heavy`, `bin/test`, `bin/cargo` and tfd keep calling `slot()`.
- No fallback where Linux cgroup files are unreadable (Mechanism 7).
- Never reap a scope whose job lock is held.

## Preparatory refactor

`none`. `slot()` is the one producer of a held slot (`rg -n 'def slot|slot\(' bin/` and tfd's `_heavy_slot`). Tokens replace slot locks inside `_acquire`, behind `tests/heavy-slots.test.ts`'s existing rows, which pass unchanged except those naming `slots`/`slot`, rewritten for tokens in the same commit.

## Acceptance rows (`tests/heavy-slots.test.ts`)

1. A lone job under `HEAVY_CORES=4` starts holding 4 tokens and sees `HEAVY_CORES_HELD=4`, `CARGO_BUILD_JOBS=4` and `RUST_TEST_THREADS=4`.
2. With one job running, a second job under `HEAVY_CORES=4` starts with 1 token when the first holds all 4, and with 2 once the first returns 2.
3. `widen()` grants up to the share and refuses past it. With two jobs on 4 cores, the third `widen()` returns false.
4. `narrow()` frees a token that a waiting job then takes.
5. A fake `memory.stat` whose `anon` is above `HEAVY_MEM_GATE` holds a new job, with the gate's reading in its wait line. Lowering the value admits it.
6. A running job is never signalled while the gate is shut.
7. A job SIGKILLed with a grandchild still running leaves a scope that the next `slot()` reaps: the grandchild is gone, and one `reaped` line names it. Linux only, with a real scope.
8. A scope whose job lock is held is not reaped.
9. `outcome` is `exit 1` for `SystemExit(1)`, `ok` for `SystemExit(0)` and for a normal exit, and `raised` for a `ValueError`.
10. An unreadable `memory.stat` on Linux raises, naming the path.
11. The usage line carries `cores_start`, `cores_max`, `jobs_at_start`, `anon_at_start` and `mem_gate`.

Each row shows the revert or mutation that turns it red.

## Docs

- `README.md` § `bin/heavy`: tokens, the gate and the env names in place of `HEAVY_SLOTS`.
- `decisions/external-tools/010-heavy-job-slots.md` § Later: one dated line per stage landed.
- `WO-heavy-usage-log.md` § Stage 2 points here.
