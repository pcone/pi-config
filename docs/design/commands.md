# Commands

Reference for the `bin/` scripts that take more than a line to state. The slice caps, the scratch sweep and the sweep table are in `README.md` § heavy.slice.

## `bin/heavy -- <cmd> [args…]`

Runs a command holding core tokens, inside `heavy.slice`, with `TMPDIR` on disk (`README.md` § heavy.slice; decision `external-tools/010` § Tokens per core).

A run from outside `heavy.slice` exits 2, naming the unit, when systemd does not have `heavy.slice` loaded (owner ruling 2026-12-15, #78).

On Linux the command gets `PR_SET_PDEATHSIG`, so SIGKILL of `bin/heavy` kills it. Its own children are reaped at the next admission (owner ruling 2026-12-15, #79).

**Tokens.** `HEAVY_CORES` has no default: unset refuses the run, naming the variable (owner ruling 2026-12-15, #58). It sets how many exclusive `flock` files `core-<i>.lock` live under `~/.cache/heavy-slots/`. `bin/setup` creates them; a take never creates one, so a missing file refuses the run, naming the path and the fix (owner ruling 2026-12-15, #65). Rerun `bin/setup` after `HEAVY_CORES` grows.

- A job waits for one free token, then takes up to its fair share, `HEAVY_CORES` ÷ running jobs (at least 1), stopping at 1 if another job is registered in `waiters/`.
- It exports the share as `HEAVY_CORES_HELD`, `CARGO_BUILD_JOBS` and `RUST_TEST_THREADS`.
- `HEAVY_SLOT_HELD` marks a nested call. Its value must be a token index below `HEAVY_CORES`; any other value refuses the run (owner ruling 2026-12-15, #63).
- A running job's `jobs/job-<pid>.lock` counts it. Dead jobs' scopes are reaped by the next job that starts (`README.md` § heavy.slice).
- A blocked waiter holds `waiters/wait-<pid>.lock`; `waiter-order.lock` serializes waiter registration against `widen()` and extra start tokens so registered waiters have strict priority over widening (decision `external-tools/010` § Cooperative yielding).

**Module.** `bin/heavy_slot.py` is the same `slot()` and slice step as an importable module. A runner uses `widen()` to add tokens, `yield_one()` to release one toward fair share, and `narrow()` to return tokens. `job_kind(argv, cwd)` names a job by its repo, program and subcommand.

For tfd at `c540f4395` or later, use pi-config `68b1062` or later, including when setting `HEAVY_SLOT_LIB`. The tfd runner calls `yield_one()` directly.

**Usage log.** Each job appends a line to `~/.cache/heavy-slots/usage-YYYY-MM.jsonl`, the UTC month of the write. Readers take the month files newest first. The pre-monthly `usage.jsonl` moves to the month of its last line on first use:

- waits and CPU;
- `mem_peak_bytes` (page cache included) and `anon_peak_bytes` (process memory only);
- its `kind`;
- tokens at start and at most;
- `outcome`: `ok`, `exit <n>` or `raised`.

A reaped scope adds a `reaped` line. Fields: `work-orders/WO-heavy-usage-log.md` and `work-orders/WO-heavy-sharing.md`, until a design doc exists.

## `bin/test [bun test args…]`

The full suite: `bin/heavy -- bun test --parallel=3`, one heavy job for the run.

- A bare `bun test --parallel` refuses in its workers (`tests/heavy-entry.ts`): the coordinator runs no preload, and only the wrapper can hold the slot.
- `tests/preload-subagent-roots.ts` defaults each row to 15 s (decision `settings/013`). A row's own `{ timeout: … }` wins, and `PI_TEST_TIMEOUT_MS` overrides the default.
- `--timeout=N` and `--timeout N` on `bin/test` set `PI_TEST_TIMEOUT_MS=N`, so the preload applies the deadline to the run and to nested runs. A bare `bun test --timeout=N` is overridden by the preload; use `PI_TEST_TIMEOUT_MS=N bun test` to tighten it.
- Why 15 s: default-governed registry python rows measured 198 ms on a quiet box and 422 ms at loadavg ~52. The old 5 s default killed one at 5014 ms at loadavg 15/26/33 (pi-config#3).

## `bin/cargo`

The stand-in `bin/setup` links as `~/bin/cargo` from the main checkout.

- `build test check clippy run bench rustc doc` run through `bin/heavy --` with the real cargo. Any other subcommand execs the real cargo directly. A call with `HEAVY_SLOT_HELD` set first gets the same check as `slot()`: a value that is no token index below `HEAVY_CORES` refuses the run; a valid one execs the real cargo directly (owner ruling 2026-12-15, #63). A `+toolchain` first argument is skipped.
- `test`, `check`, `clippy` and `bench` also drop `CARGO_TARGET_DIR`, so they build in the checkout's own `target/` instead of the clone's shared dir. `build`, `run`, `rustc` and `doc` keep it (decision `subagents/045`; `tests/cargo-standin.test.ts`).
- With `RUSTC_WRAPPER=sccache` and nothing listening on the sccache port, a routed subcommand first starts the server in its own user unit (`sccache-server`), so no heavy job's scope holds it (`work-orders/WO-heavy-sharing.md` § Mechanism 7).

## `bin/reload-pi-seats [--wait <minutes>]`

Types `/reload` into each tmux pane running pi once it is between turns. The default wait is 30 minutes.

- A slash command typed mid-turn reaches the model as a message instead of running, so a busy pane is retried every 10 s.
- A pane with a half-typed message, or still busy at the deadline, is skipped and named.
- Only the literal `/reload` is typed, and only into `pi` panes (owner 2026-12-08).

Rules: `extensions/lib/reload-seats/reload.ts`.

## `bin/burst-ci tick`

One pass, run by hand. `bin/setup` writes `burst-ci.timer` but never enables it, because hourly burst runs are out of the planned flow (owner 2026-12-14, `$F9XcLMo6g_NdYQCmn6EmT9NNgOz1siFPA1Rgmfa7dlk`).

- When tfd's `hamster` moved, it boots an OVH burst box (`c3-32-flex`, SYD1) and runs the suite on the tip.
- A changed FAIL set runs the tip once more on a fresh box. A second run that matches the baseline is a flake; one that matches neither set is unstable. Both append to `~/.cache/burst-ci/flakes.jsonl` and post nothing, and the unstable tip is retried next tick.
- A second run that matches the first bisects to the landing that changed it and appends a culprit record to `~/.cache/burst-ci/misses.jsonl`.
- Posts go through `bin/lib/chat-alert.ts`; `BURST_CI_POST_CMD` overrides it in tests.

Work order: `work-orders/WO-burst-ci.md`.
