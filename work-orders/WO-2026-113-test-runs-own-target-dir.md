# Test and gate runs build in their own checkout's target dir

### Metadata

- **work_order_id**: WO-2026-113
- **parent_plan_id**: pi-config#18 / decision `subagents/045` (superseded in part)
- **sequence_position**: 2 of 2 (tfd `WO-2026-588` is 1)
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: critical
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: make every test, check, clippy and bench run build into the checkout it runs in, so a verdict cannot describe another worktree's code, while `build`, `run`, `rustc` and `doc` keep the shared dir.

**Goal**: with `CARGO_TARGET_DIR=~/.cache/cargo-target/<repo>` inherited from the subagent spawn, `cargo test`/`check`/`clippy`/`bench` from any checkout leave that shared directory untouched and build into `<checkout>/target`; `cargo build` still uses the shared directory.

The subcommand table `bin/cargo` gets (one row per routed name, the default for anything else is "exec real cargo, shared dir"):

| subcommand | takes a heavy slot | own target dir |
|---|---|---|
| `build` | yes | no |
| `test`, `check`, `clippy`, `bench` | yes | yes |
| `run`, `rustc`, `doc` | yes | no |

### Premise

The only writer of the *inherited* value is the subagent spawn (`extensions/subagent-async/rpc.ts:267`, `cargoTargetDirFor` at `extensions/lib/subagent-worktree.ts:95-98`). Every producer in both repos invokes `cargo` by PATH name — counted below — so the stand-in at `~/bin/cargo` (`bin/setup:238-250`) sees each routed invocation, held slot or not.

**Census** (three classes; `rg -n "CARGO_TARGET_DIR" extensions/ docs/design/ scripts/ bin/`, 2026-12-08 at `23e427c`):

| class | site | what it is |
|---|---|---|
| (a) writer of the inherited value | `extensions/subagent-async/rpc.ts:267` | the spawn's env, one per child; `cargoTargetDirFor` (`extensions/lib/subagent-worktree.ts:95-97`) gives `~/.cache/cargo-target/<repo>` |
| (b) writer for one child, not inherited | `extensions/lib/build-output-reaper.ts:419` | `cargo clean -p` against the clone dir; not a test-like run, unaffected |
| (c) prose | `docs/design/subagent-worktree-root.md:136` | states the spawn's dir is not redirected; still true, and restated below |

No other writer of (a) exists in either repo. The class-(a) probe:

```
rg -n "CARGO_TARGET_DIR" extensions/ | rg -v "test|spec"
→ extensions/subagent-async/rpc.ts:267
→ extensions/lib/build-output-reaper.ts:419   (class (b): clean, not a run)
```

If a second writer of class (a) turns up, stop and report `PREMISE FALSIFIED` with the line.

### Preparatory refactor

**none** — `bin/cargo` already owns the routing decision (`ROUTED`, `bin/cargo:13`), one `main()` and two `os.execv` sites (`:41`, `:43`); the change turns that one decision table into `{subcommand: (takes_slot, own_target_dir)}` and pops the variable at the single point before the branch. No copy, no second rule site.

### Rulings

- Decision [`subagents/045`](../../decisions/subagents/045-worktree-location.md) § Tradeoffs (owner, 2026-12-02, over Matrix, to vps-setup): "test and gate runs get their own target dir; builds keep the shared one", asked as option (a) against (b) a per-worktree dir for everything and (c) one dir per commit. Scott: "Agree on recommended for 18 and 27".
- Decision [`subagents/048`](../../decisions/subagents/048-build-output-reaper.md) (owner, 2026-11-08): build output is reaped per worktree. This order moves test output *into* that tree; the bound and the reaper are unchanged.
- Author's reading, with the probe in § Notes: `clippy` and `check` are "gate runs" under this ruling, not "builds". tfd's always-on gates are `cargo clippy`/`cargo build` (`tests/harness_gates/`, `scripts/wildcard_ratchet.py`), and the probe shows `clippy` aliases exactly as `test` does, so leaving it shared would keep the defect for a gate.

**Rejected alternatives** (owner, same ruling): a per-worktree dir for everything, one dir per commit.

### Scope

**Invariants** (the blast radius — what must not change):
- `build`, `run`, `rustc` and `doc` keep the inherited value, so the shared dir and its lock stay as 045 has them. The runs that move out of that lock are already serialised by the heavy slot (`README.md` § heavy.slice, `HEAVY_SLOTS`), so the memory envelope 045 bought is unchanged.
- The heavy-slot routing is untouched: a routed run still takes a slot, and under `HEAVY_SLOT_HELD` it still execs real cargo. The variable is popped **once**, before the branch, not in each branch.
- The reaper is not modified: `<checkout>/target` is already its M1 shape (`build-output-reaper.ts:64-85`) and the cache bound is unchanged.
- `bin/test` (bun) is untouched.
- tfd's producers and readers are not edited here; tfd `WO-2026-588` lands first for the unit gate and the growth gate, and the funnel then covers the rest.

**Files expected to change**:
- `bin/cargo` — one table replacing `ROUTED`, and one `os.environ.pop("CARGO_TARGET_DIR", None)` before the exec branch when the subcommand's row says `own_target_dir`.
- `README.md` — the stand-in's contract (`:86`) now says which subcommands drop the variable, and `:110`'s PATH fact is unchanged.
- `extensions/lib/subagent-worktree.ts` — `cargoTargetDirFor`'s docstring (`:92-93`) still states the falsified "keyed by source path" mechanism; restate the key rule and point at this order.
- `decisions/subagents/045-worktree-location.md` — replace the draft's path (`work-orders/WO-cargo-test-target.md`) with this order; the ruling text itself does not change.
- `tests/cargo-standin.test.ts` — the rows below.

**Files to read (reference only)**:
- `extensions/subagent-async/rpc.ts:260-291` — where the shared dir is set for a child.
- `bin/heavy_slot.py:96-125` — the held-slot path that `bin/cargo:41` passes through.
- `extensions/lib/build-output-reaper.ts:55-90` — M1's `<worktree>/target`.

**Files NOT to modify**:
- `extensions/subagent-async/rpc.ts` — a spawn-time split cannot tell a build from a test.
- `extensions/lib/build-output-reaper.ts` — no new path shape.
- Anything under `~/Developer/tfd` — carried by `WO-2026-588`.

### Rows

Each row fails without the change and passes with it; run alone, then the file.

1. **The issue's two-directory probe.** Two fixture packages of one name in `a/` and `b/`, `CARGO_TARGET_DIR=<tmp>/shared`: `cargo test --lib -- --nocapture` in `a`, then in `b`; `b`'s output prints `b`'s `CARGO_MANIFEST_DIR`. Without the change it prints `a`'s — pi-config#18 verbatim. Guard with `skipIf` when no real `cargo`/`rustc` is on PATH (this file otherwise uses a fake cargo), and state the wall cost beside the row.
2. **Every member of the set drops the variable, both slot paths.** For `test`, `check`, `clippy` (the set owns no other member), with the variable set: the child cargo sees it unset, with `HEAVY_SLOT_HELD=1` and without. Include one `+nightly test` invocation, since `subcommand()` skips the toolchain argument (`bin/cargo:29-31`).
3. **`build` keeps it, both slot paths.** With the variable set, a `build` child sees it unchanged.
4. **The shared dir gains nothing from row 1.** Assert on the artifact path row 1's `b` run prints (it names `<tmp>/shared` without the change and `b/target` with it), not on mtimes.

### Measurement

`env -u CARGO_TARGET_DIR bin/heavy -- cargo test --workspace --features codegen/llvm-dynamic` in tfd: cold **241 s**, warm **95 s**, dir **2.8 GB**, 62 test binaries green (measured 2026-12-08 in `~/Developer/notes/wo18/cold-tfd`). One dir per isolated checkout; an implementer plus two isolated reviewers is 3 dirs.

### Notes for the implementer

- The `clippy` probe that puts `check`/`clippy` in the set, run on 2026-12-08 from `~/Developer/notes/cargo-share-probe`: with `shared/` warm from `a`, `b`'s `cargo clippy --lib` printed `src/lib.rs:1:25` (a's warning line; b's is line 5) and `Finished in 0.02s`, so the family alias is the defect.
- **Layering once both orders land**: the funnel owns the *default*; a producer that must agree with a reader passes the explicit `--target-dir` value it derives, so there is never a second copy of the rule (see tfd `WO-2026-588` § Cross-repo).
- **A manual check from a worktree exercises the wrong file**: `~/bin/cargo` links the main checkout (`bin/setup:238-250`), so typing `cargo test` in the implementer's tree runs the main checkout's table. The rows are safe, because they invoke the checkout's own `bin/cargo`; a manual run is not.
- Report the cold/warm cost for one pi-config checkout if cheap; not an acceptance row.
- If a `test`-like run starts failing because a lane depended on the shared dir being warm, stop with `PREMISE FALSIFIED`, naming the lane — the remedy is a named exception in this order, not a second rule.
