# WO: test and gate runs get their own cargo target dir

Slug-only until dispatch. Status: **draft, needs a planning pass and a plan review.** Ruling: decision `subagents/045`, superseded in part (owner, 2026-12-02: "Agree on recommended for 18 and 27"). Issue: pcone/pi-config#18.

## What holds after this order

- A `cargo test` or gate run in a subagent worktree builds into a target dir no other worktree uses, so its verdict describes that worktree's code.
- A plain `cargo build` keeps the shared `~/.cache/cargo-target/<repo>` dir and its lock, as 045 has it.
- `CARGO_HOME` stays shared; registry crates are path-independent.

## For the planning pass

- **Where the split lives.** Today `extensions/subagent-async/rpc.ts:262` sets `CARGO_TARGET_DIR` for the whole child process (`cargoTargetDirFor`, `extensions/lib/subagent-worktree.ts`). Find every producer of a test or gate run: tfd's gate scripts, `heavy`, and direct `cargo test` calls. The rule needs one funnel, not a list of call sites.
- **Cost.** Every gate run pays a cold workspace build in its own dir unless that dir persists per worktree. Measure both on tfd and choose.
- **Rows.** The issue's two-directory probe (`a/` and `b/` with one shared dir) becomes a row: under the new rule, `b`'s test run prints `b`'s `CARGO_MANIFEST_DIR`.
- tfd shares the gate scripts. A tfd-side change is part of this order, with tfd's suite run on the landing tip.
