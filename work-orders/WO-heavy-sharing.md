# WO-heavy-sharing: core tokens and a per-kind memory gate for heavy jobs

Status: **stages 1 and 2 landed** 2026-12-12 (f3e5502). The seats restarted just after the push, not before it. Stage 3 (tfd) is next to write; stage 4 waits for data. Integrator: vps-setup. Stage 2 of `WO-heavy-usage-log.md`.

## Task Summary

Heavy jobs share the box's cores by tokens, in place of three fixed slots (decision `external-tools/010` § Tokens per core; owner 2026-12-10: "Yeah a sounds good"). A lone job gets every core, and overlapping jobs split them fairly.

A memory gate replaces the job count (§ A memory gate replaces the job count; owner 2026-12-10). Each job kind's own measured peak sizes it, not one figure for every job (§ The gate is per job kind; owner 2026-12-12: "A"). Stage 1 measures; stage 4 gates. Running jobs are never stopped.

## Evidence (`~/.cache/heavy-slots/usage.jsonl`, 1,858 jobs, 2026-12-10 to 2026-12-12)

- Waits are rare: median 0 s, 84 jobs over 30 s, longest 364 s.
- Jobs held over 60 s used a median 1.8 cores and a p90 of 3.1, inside 4-core slots on 8 cores: the fixed width leaves cores idle.
- The logged `mem_peak_bytes` is the cgroup's `memory.peak`, which counts page cache. A tfd `run_tests.py --list` "peaks" at 3–5 GiB. On 2026-12-12 `heavy.slice` held 2.0 GB `anon` beside 9.8 GB `file`. The log holds no figure the gate can use, so stage 1 records one.

## Mechanism

All of it lives in `bin/heavy_slot.py`. `slot()` stays the one entry point every heavy job uses (`bin/heavy`, `bin/test`, `bin/cargo`, and tfd's `run_tests.py` through its import), and keeps its name and signature.

1. **Core tokens.** `HEAVY_CORES` (the box sets 8 in `~/.zshenv`; no default: unset refuses the run, owner ruling 2026-12-15, #58) names how many `core-<i>.lock` files exist under `~/.cache/heavy-slots/`. A token is held by an exclusive `flock`, so the kernel frees it when its holder dies. The `slot-<i>` locks are removed, and `slot()` stops reading `HEAVY_SLOTS` (tfd's runner still reads it until stage 3).
2. **Running jobs.** Each job holds `job-<pid>.lock` under `jobs/` for its life, with its info (pid, kind, command, cwd, start, scope cgroup path). The running count is the number of those locks held (`LOCK_NB` probe). A file whose lock is free is a dead job's: the probe removes it. `_register()` stages the locked, populated record in `.tmp-job-<pid>.lock` and publishes it with `os.replace()` (waiting out any prober holding a dead `job-<pid>.lock` of the same pid), so `_live_jobs()` never sees an unlocked or empty new record (#96); `_live_jobs()` sweeps `.tmp-job-<pid>.lock` only after confirming its pid is dead (`ESRCH`) and unlocked, so live stages are untouched. `_read_info()` keeps accepting a live empty record for rollout compatibility until every checkout that can admit jobs has `pi-config` #96 or #97 and all running processes that loaded pre-#96 `heavy_slot.py` have exited; `WO-heavy-sharing.md` § Stage 4 is the carrier to remove that compatibility arm once drained. A record that is empty after its holder died, does not parse, or lacks a field fails hard, naming the file (owner ruling 2026-12-15, #67).
3. **Admission.** `slot()` waits for a free core token, printing the longest holder at its first refusal and every 60 s after, each line with the waiter's seconds waited (#75, owner ruling 2026-12-15). Stage 4 adds the memory condition.
4. **Fair share.** At start, a job's share is `max(1, HEAVY_CORES // running jobs)` (recomputed on each request); once running with no waiters registered, `widen()` uses `ceil(HEAVY_CORES / running jobs)` so uneven divides leave no cores idle (§ Cooperative yielding).
   - **At start**, `slot()` takes up to its share from the free tokens (at least the one it was admitted with), stopping at 1 if another job is registered in `waiters/`. It exports `HEAVY_CORES_HELD=<n>` and sets `CARGO_BUILD_JOBS` and `RUST_TEST_THREADS` to `n` for the job, replacing the fixed 4s in `~/.zshenv`.
   - **Widening** (for runners that can): `widen()` takes one more free token when no waiter is registered and the job holds fewer than `ceil(HEAVY_CORES / running jobs)`, returning whether it did. `narrow()` returns one. tfd's runner calls them per worker (stage 3). Each also sets `HEAVY_CORES_HELD`, `CARGO_BUILD_JOBS` and `RUST_TEST_THREADS` to the count it holds, so a child spawned after either sees the new share (owner ruling 2026-12-15, Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`, #76). No production caller exists before stage 3; the test drives `widen()` and `narrow()` directly.
   - A job that cannot widen keeps its start tokens until it ends. A newcomer meanwhile waits for a free token: cargo cannot shrink mid-build. The log's p90 hold is 172 s.
   - **Counting window.** A job holds its first token from admission until its record (Mechanism 2) is written. Until then other jobs do not count it in `running`, so they compute a share that is too large and can take more than their share. The window is the `flock` wait in `_register` plus the record write. Accepted (owner ruling 2026-12-15, Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #62).
5. **Job kind.** One function, `job_kind(argv, cwd)`, names the kind, for example `tfd: run_tests.py`, `tfd: cargo clippy` or `agent-chat: bun test`. A kind is the repo plus the program plus its subcommand. The repo comes from the git toplevel's `origin` URL, so every worktree of a repo shares it. Paths, test names and `--target-dir` values are dropped. The rule's table of which arguments count lives in the function, with a row per known program; an unknown program's kind is its basename. 1,869 logged commands collapse to the kinds this yields. The implementer reports the count at the tip.
6. **Process memory.** While the job runs, a daemon thread in `slot()` reads the scope's `memory.stat` `anon` every second and keeps the largest value. This peak excludes page cache, unlike `memory.peak`.
7. **Dead holders' processes.** At admission, `slot()` checks each dead job's recorded scope. When the scope still has processes, it writes `1` to the scope's `cgroup.kill` and logs one line with `outcome` `"reaped"` and the killed pids. This stops what charlie's SIGKILLed runs left behind (decision 010 § Outcome, "Open").
   - **The exception is sccache.** The `sccache` server starts inside whichever heavy job first runs a build, and is meant to outlive it: it ran in a 35-minute-old scope on 2026-12-12. Before this lands, `bin/cargo` starts the server in its own unit (`systemd-run --user --unit=sccache-server`) when none is running, so no job's scope holds it.
8. **Log.** Each usage line gains `kind`, `anon_peak_bytes`, `cores_start`, `cores_max` and `jobs_at_start`, and drops `slots` and `slot`. `mem_peak_bytes` stays, for comparison. `outcome` becomes `ok`, `exit <n>` for a `SystemExit` with a non-zero code, or `raised` for any other exception (carried from `WO-heavy-usage-log.md` § Stage 2).
9. **No cgroup file (macOS):** no `heavy.slice`, so there is no memory reading, no gate and no reaping. Tokens work as above. That matches the slice step's existing no-cgroup case (`enter_slice`). On Linux, an unreadable `memory.stat` or `cgroup.kill` raises with the path: there is no fallback.

## Stage 4: the per-kind gate (written when stage 1 has a few days of `anon_peak_bytes`)

A new job starts only when `heavy.slice`'s current `anon` plus its kind's remembered peak fits under `HEAVY_MEM_BUDGET`. The remembered peak is the largest `anon_peak_bytes` among the kind's last 20 runs, read from the log. The log is the month files `~/.cache/heavy-slots/usage-YYYY-MM.jsonl`, read newest first (file names in descending order, each file's lines in order), and the reader stops at 20 runs of the kind (recorder's reading in #77, 2026-12-15). A line that does not parse is a torn write from a crash mid-fold (#77); the reader names it on stderr with its file and line number and goes on, never skipping it silently. A kind with no run yet counts as the largest peak of any kind, until its first run.

The budget is the box's RAM less what the seats and services use, with headroom. Both are set from stage 1's data and recorded in decision 010 when stage 4 is written. The wait line names the kind, its remembered peak and the current reading. Keep the stage 1 fields and the `waited <n>s` suffix, which carries the waiter's elapsed seconds (#75, owner ruling 2026-12-15). The first wait line prints at the first refusal, then one every 60 s.

Stage 4 also removes `_read_info()`'s live-empty `None` compatibility arm (making an empty `job-<pid>.lock` a `_bad_record` for live and dead holders alike) once every checkout that can admit jobs has `pi-config` #96 or #97 and all older processes that loaded pre-#96 `heavy_slot.py` have exited (Mechanism 2).

### Stage 4 also: each kind's width class, derived from data

Owner 2026-12-14, #bug-triage-tfd thread `$oFZs-y_TqeWDFiwAVavc3cZKlI_OvEJU_NzLhSokpDQ`:
- "if the initiator knows their work scales more than linearly going from 1 core to 2, we could heavy jobs to be launched with some minimum core count > 1?" (`$D-NkpewgrOLtsVLET30b91p60Ahc7qCf_LsZ9nBIHtY`, corrected in `$1gE2oPQokWBVl8HZ0XloICumDcd5qH7Uz8LyN6DZc54`).
- "I would like to keep trying to identify unique jobs and track stats - would rather a general approach where we just work out the scaling factor for each job from data than a hardcoded list" (`$iszu6qFpDhMfNVPJ3Vw1HfGLMtpjgL_iiCNBOF_Dv-o`).
- "sublinear scalers always get 1 core, linear or better scalers can get more, depending on load" (`$iLtBh9GuyA1cqb9AxI8wuuG_vWN2nHaabRbxv7TCkcU`).
- "The minimum thing isn't really needed on linear scalers, it's only a hypothetical superlinear scaler where it would make sense to *require* more than one core" (`$NAfwHF0KWUyZiBIa9gHw3STpGJwkc4ZnBuUXT51WG6U`).

**What holds now.** Each job kind's scaling class comes from its own usage rows, never from a caller flag or a hand-set table:
- **Sublinear** kinds hold 1 core and never widen.
- **Linear** kinds start at what admission grants and widen as load allows. They have no minimum.
- **Superlinear** kinds alone may require a start width above 1. None is known.
- A kind without enough rows is **unknown**, a state of its own. It may widen when load permits, so its rows can classify it. Holding it at 1 would never produce a second width to compare (mira). The owner ruled on the measured classes only, so this is the recorders' design.

**Recorder's reading, from the thread** (jerry, bug-triage-tfd, vps-setup).
- *Measurement.* Today's rows cannot classify a kind. `cores_start` counts tokens granted, not workers run: a run logged at 1 core ran 2 fixture workers (jerry), and the preflight fans out further (tfd #740). Classifying needs workers that follow the grant (stage 3) and a log of the time spent at each width. Rows from before that stay out of the fit. Fit at comparable box load. The kind key may need to be finer than repo + program + subcommand, for example to tell a whole suite from a single-file run.
- *A required minimum, if one is ever derived.* It needs all-or-nothing admission for N tokens with one head waiter, or two such jobs can deadlock: `slot()` today takes its first token alone and then grabs greedily (bug-triage-tfd). That ordering is #61 (A3). It helps a fixed-width job too, because its start width sets `CARGO_BUILD_JOBS` (jerry). A minimum above `HEAVY_CORES` is an error at admission, not a wait (jerry). The reservation is one lock for the next waiter, honoured by `slot()` and `widen()`. It is not the queue daemon with priorities that external-tools/010 rejected (mira).

Review (mira, 2026-12-15, `$kgwxAsCfdjRpOsHLTWiFtD7F1R8uLm1TF_eaLhJEQeE`): 7e2b9b5 and ba0686a agree with the 2026-12-14 scaling ruling; no blocking issue. At dispatch, the stage-4 brief says an unknown kind that runs at a fixed width is sampled at admission: widening alone never yields a row for it.

## Stages

1. **pi-config: tokens, share, kinds, process memory, reaping, log** (Mechanism 1–9). The `sccache` unit lands first, as its own commit.
2. **The box's env, before stage 1 lands.** Add `HEAVY_CORES=8` to `~/.zshenv`, and drop `CARGO_BUILD_JOBS=4` and `RUST_TEST_THREADS=4` (stage 1 sets them per job). The new name is unread until stage 1 lands. Without it, stage 1 would default to one token and run one job at a time. Running pi seats pick the env up on restart, so the seats restart between this stage and stage 1's push.
3. **tfd: the runner widens.** `run_tests.py` sizes `--jobs` from `HEAVY_CORES_HELD`, not `cpu_count / HEAVY_SLOTS`. Its pool calls `widen()` before each extra worker and `narrow()` when a worker finds no rows left. This supersedes tfd R110. Carried by a tfd order vps-setup writes when stage 1 lands. `HEAVY_SLOTS=3` stays in `~/.zshenv` only for tfd's `--jobs` default (8 ÷ 3 = 2 workers on whatever share it starts with), and goes when this stage lands.
4. **pi-config: the per-kind gate** (§ Stage 4). Carried by this order, written after stage 1's data.

Until stage 4, the job count is bounded only by the 8 tokens, and `heavy.slice`'s `MemoryHigh=16G` / `MemoryMax=18G` stay the memory bound (README § heavy.slice).

## Prohibitions

- No daemon, queue or priorities (decision 010, rejected).
- Never kill or pause a running job for memory or for share. Cooperative runners may retire workers between units of work via `yield_one()` to converge toward an even split when other jobs run or wait (decision 010 § Cooperative yielding, owner 2026-12-22).
- No second entry point: `bin/heavy`, `bin/test`, `bin/cargo` and tfd keep calling `slot()`.
- No second kind rule: the log and the gate both call `job_kind`.
- No fallback where Linux cgroup files are unreadable (Mechanism 9).
- Never reap a scope whose job lock is held.

## Cooperative yielding (owner 2026-12-22)

The pi-config producer landed at `68b1062`. The full pi-config suite and the full tfd suite at `065724a` passed against that exact producer, including `tests/test_heavy_slot_harness.py`. The tfd runner's use of `yield_one()` lands separately through tfd WO-2026-611.

### Evidence (`~/.cache/heavy-slots/usage-2026-12.jsonl`, 12,950 stage-1 jobs, 2026-12-11 to 2026-12-22)

- 5,576 of 12,950 jobs (43.1%) waited ≥ 1 s (median 54.1 s, p90 310.6 s, max 1,610.3 s); 3,500 waited ≥ 30 s and 2,646 waited ≥ 60 s.
- 3,023 of 5,576 waits ≥ 1 s (54.2%) overlapped a job that started holding all 8 cores.
- 652 `tfd: run_tests.py` jobs started holding all 8 cores and held ≥ 60 s, using a median 2.87 and p90 3.90 effective cores over wall time; 1,053 waits ≥ 1 s overlapped those all-8-core runs (median wait 199.9 s, p90 531.8 s, max 1,610.3 s).

### Ordered scope and concurrency rule

1. **Waiter locks (`waiters/wait-<pid>.lock`).** `_acquire()` takes an exclusive `flock` on `wait-<pid>.lock` after its initial non-blocking probe fails, and unlinks/closes it on admission or exit. `_live_waiters()` counts held locks and reaps dead files.
2. **Strict waiter priority over widening and extra start tokens (`waiter-order.lock`).** `_waiter_order_lock()` serializes `_acquire()`'s waiter registration against `widen()`'s `{_live_waiters() == 0; _take_token()}` check-and-take and against `slot()`'s extra-start-token loop. Once a waiter finishes registration, no running job can widen or take extra start tokens ahead of it. Waiters are not FIFO-ordered against each other or against a newcomer's initial fast-path probe in `_acquire()`.
3. **Cooperative release (`yield_one()`).** Returns one core token (updating `HEAVY_CORES_HELD`, `CARGO_BUILD_JOBS`, `RUST_TEST_THREADS`) when held tokens exceed `_fair_target(cores, running, waiters)`: `floor(cores / (running + waiters))` when `waiters > 0`, and `ceil(cores / running)` when `waiters == 0`. Never releases the job's last token; raises outside `slot()`.

### Cross-repo compatibility (`pi-config` ↔ `tfd`)

- **`pi-config` lands before `tfd`:** old `tfd` calls `slot()`, `widen()`, and `narrow()` only. `widen()` refuses while waiters are registered and widens up to `ceil(cores / running)` when uncontested (avoiding idle cores on uneven divides); `slot()` leaves extra tokens for registered waiters. Existing `tfd` tests (`tests/test_heavy_slot_harness.py`) and `pi-config` stage-1 rows stay green.
- **`tfd` lands before `pi-config`:** `tfd` resolves `getattr(lib, "yield_one", None)` and runs pre-yield widen/narrow behavior until `pi-config` provides `yield_one()`.
- **Dynamic pool behavior:** `tfd`'s `tests/worker_pool.py` (carried by `tfd` `WO-2026-611`) reserves worker/token counts under its pool lock before calling `yield_one()`, restores on `False`, and aborts remaining rows on exception or non-`bool` return.

## Preparatory refactor

`none`. `slot()` is the one producer of a held slot (`rg -n 'def slot|slot\(' bin/` and tfd's `_heavy_slot`). Tokens replace slot locks inside `_acquire`, behind `tests/heavy-slots.test.ts`'s existing rows. Those rows pass unchanged except the ones naming `slots`/`slot`, rewritten for tokens in the same commit.

## Acceptance rows, stage 1 (`tests/heavy-slots.test.ts`)

1. A lone job under `HEAVY_CORES=4` starts holding 4 tokens and sees `HEAVY_CORES_HELD=4`, `CARGO_BUILD_JOBS=4` and `RUST_TEST_THREADS=4`.
2. With one job running, a second job under `HEAVY_CORES=4` starts with 1 token when the first holds all 4, and with 2 once the first returns 2.
3. `widen()` grants up to the share and refuses past it. With two jobs on 4 cores, the third `widen()` returns false.
4. `narrow()` frees a token that a waiting job then takes.
5. `job_kind` gives one kind for the same command run in two worktrees of one repo with different test names, and different kinds for `cargo build` and `cargo clippy`. Rows cover `run_tests.py`, `cargo`, `bun test` and an unknown program.
6. A job whose child allocates ~200 MB of process memory logs `anon_peak_bytes` of at least 200 MB. A job that only reads a ~200 MB file logs `anon_peak_bytes` under 50 MB.
7. A job SIGKILLed with a grandchild still running leaves a scope that the next `slot()` reaps: the grandchild is gone, and one `reaped` line names it. Linux only, with a real scope.
8. A scope whose job lock is held is not reaped.
9. `outcome` is `exit 1` for `SystemExit(1)`, `ok` for `SystemExit(0)` and for a normal exit, and `raised` for a `ValueError`.
10. An unreadable `memory.stat` on Linux raises, naming the path.
11. The usage line carries `kind`, `anon_peak_bytes`, `cores_start`, `cores_max` and `jobs_at_start`.

Each row shows the revert or mutation that turns it red.

## Docs

- `README.md` § `bin/heavy`: tokens, kinds and the env names in place of `HEAVY_SLOTS`.
- `decisions/external-tools/010-heavy-job-slots.md` § Later: one dated line per stage landed.
- `WO-heavy-usage-log.md` § Stage 2 points here.
