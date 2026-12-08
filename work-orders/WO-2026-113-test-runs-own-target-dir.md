# Test runs build in their own checkout's target dir

### Metadata

- **work_order_id**: WO-2026-113
- **parent_plan_id**: pi-config#18 / decision `subagents/045` (superseded in part)
- **sequence_position**: 1 of 1
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: critical
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: make every `cargo test` (and `bench`/`nextest`) run build into the checkout it runs in, so a suite verdict cannot describe another worktree's code, while `build`/`check`/`clippy` keep the shared dir.

**Goal**: with `CARGO_TARGET_DIR=~/.cache/cargo-target/<repo>` inherited from the subagent spawn, `cargo test` from any checkout leaves that shared dir untouched and builds into `<checkout>/target`; `cargo build` still uses the shared dir.

### Premise

The only writer of `CARGO_TARGET_DIR` is the subagent spawn (`extensions/subagent-async/rpc.ts:267`, `cargoTargetDirFor` at `extensions/lib/subagent-worktree.ts:95-98`), so every `cargo` run inside a subagent child inherits it; and every producer invokes `cargo` by PATH name, so the stand-in at `~/bin/cargo` (`bin/setup:238-249`) sees each routed invocation.

Probe that falsifies it: `rg -n "CARGO_TARGET_DIR" --glob '!node_modules' .` finds no second writer inside pi-config or tfd, and `rg -n "\['cargo'|\[\"cargo\"" ../../tfd/tests/run_tests.py ../../tfd/scripts/*.py` shows no absolute cargo path. If either turns up, stop and report `PREMISE FALSIFIED` with the line.

### Preparatory refactor

**none** — `bin/cargo` already owns the one routing decision (`ROUTED`, `bin/cargo:19`), and the change adds a branch to that decision. No copy, no second rule site; `unset-target` has one producer and no reader defaults a missing entry.

### Rulings

- Decision [`subagents/045`](../../decisions/subagents/045-worktree-location.md) § Tradeoffs (owner, 2026-12-02, over Matrix, to vps-setup): "test and gate runs get their own target dir; builds keep the shared one", asked as option (a) against (b) a per-worktree dir for everything and (c) one dir per commit. Scott: "Agree on recommended for 18 and 27".
- Decision [`subagents/048`](../../decisions/subagents/048-build-output-reaper.md) (owner, 2026-11-08): a worktree's build output is reaped, and each clone's cached dir is bounded at 20 GiB. This order moves test output *into* that reaped tree, so the bound does not change.

**Rejected alternatives** (owner, same ruling): a per-worktree dir for everything (loses the shared build cache), one dir per commit (still aliases two trees at one commit).

### Scope

**Invariants** (the blast radius — what must not change):
- `cargo build`, `check`, `clippy`, `run`, `rustc`, `doc` keep the inherited `CARGO_TARGET_DIR`, so the shared dir and its lock stay as 045 has them.
- The heavy-slot routing is untouched: a routed `cargo test` still takes a slot, and under a held slot (`HEAVY_SLOT_HELD`) it still execs real cargo.
- The reaper (`extensions/lib/build-output-reaper.ts`) is not modified: `<checkout>/target` is already M1's (`:64-85`) and the cache bound is unchanged.
- Neither repo's producers change: `rg -n "CARGO_TARGET_DIR" ../../tfd/` stays 0 after this order (tfd's three `--target-dir` sites and arena-oracle lane keep their own dirs; they are named exceptions, listed below).
- `bin/test` (bun) is not touched.

**Files expected to change**:
- `bin/cargo` — before `os.execv`, unset `CARGO_TARGET_DIR` when the subcommand is in `TEST_LIKE = {"test", "bench", "nextest"}`, in **both** branches (slot-held and slot-taking).
- `extensions/lib/subagent-worktree.ts` — the docstring's falsified mechanism (lines 8-9 say artifacts are keyed by source path); restate the key rule and point at this order.
- `tests/cargo-standin.test.ts` — the rows below.

**Files to read (reference only, do not modify)**:
- `extensions/subagent-async/rpc.ts:260-291` — where the shared dir is set for a child.
- `bin/heavy_slot.py:110-125` — where `HEAVY_SLOT_HELD` is set.
- `extensions/lib/build-output-reaper.ts:55-90` — M1's `<worktree>/target` rule.

**Files NOT to modify**:
- `extensions/subagent-async/rpc.ts` — the spawn-time env split cannot work: it cannot tell a build from a test.
- `extensions/lib/build-output-reaper.ts` — no path shape is added, so no reaper rule is added.
- Anything under `~/Developer/tfd` — its producers already inherit; nothing there changes.

### Rows

Each row fails without the change and passes with it (run alone, then the file).

1. **The issue's two-directory probe, as a row.** Two fixture packages of one name, `a/` and `b/`, with `CARGO_TARGET_DIR=<tmp>/shared`: `cargo test --lib` in `a`, then in `b`, and `b`'s `--nocapture` output prints `b`'s `CARGO_MANIFEST_DIR`. Without the change it prints `a`'s — the exact defect in pi-config#18.
2. **`test` drops the variable, the slot-held path too.** `cargo test` with `HEAVY_SLOT_HELD=1` set in the test's env: the child cargo sees no `CARGO_TARGET_DIR`. Same row with the variable set and no held slot.
3. **`build` keeps it.** `cargo build` with the variable set: the child sees it unchanged, slot-held and not.
4. **The shared dir is untouched by a test run.** After row 1's `b` run, `<tmp>/shared` holds no new artifact for `shr` (the assertion is the artifact path in the output, or an mtime comparison — the implementer picks the cheaper one and says which).

### Measurement

`CARGO_TARGET_DIR=<empty> bin/heavy -- cargo test --workspace --features codegen/llvm-dynamic` in tfd (`hamster`): cold **241 s**, warm in the same dir **95 s**, dir **2.8 GB**, 62 test binaries green (measured 2026-12-08 in `~/Developer/notes/wo18/cold-tfd`). So a checkout that has never built pays one cold build; every later run in it is warm.

### Cross-repo

`bin/cargo` is linked into `~/bin` from this checkout and sits ahead of `~/.cargo/bin` on PATH, and tfd's suites run through it. The landing runs tfd's full suite on the landing tip (`pi-config:README.md` § sibling couplings names the command that lists what tfd imports).

### Notes for the implementer

- The stand-in's docstring says it routes heavy subcommands; the env rule belongs in the same function that decides that, not in a second place.
- Report the cold/warm cost for one pi-config checkout if it is cheap to obtain; not an acceptance row.
- If a `test`-like run starts failing because a lane depended on the shared dir being warm, stop with `PREMISE FALSIFIED`, naming the lane — the remedy is a named exception in this order, not a second rule.
