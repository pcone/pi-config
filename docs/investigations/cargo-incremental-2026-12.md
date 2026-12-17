---
title: "Cargo's incremental cache in tfd worktrees: rebuild time against disk"
by: rokusho
gates: R3, turning off cargo's incremental cache to save disk (work-orders/WO-disk-cruft.md)
date: 2026-12-17
---

# Cargo's incremental cache in tfd worktrees (2026-12)

## Expect

No deciding result was written before the run, so this page is exploratory (`docs/design/experiments.md`); the owner's ruling settles its verdict. The question was what turning off incremental saves in disk per worktree, and what it costs in rebuild time after an edit.

## Data

- tfd `158b6b325`, fresh worktree, `cargo test --workspace --no-run` (debug, the build a seat's `cargo test -p` shares).
- Through pi-config's cargo wrapper, as seats build: sccache on, 6 jobs, mold linker, `debug = "line-tables-only"`.
- tfd-box, under `bin/heavy`, load average 3–6, one run per setting.
- Edits are a one-line comment appended to a leaf crate (`codegen/src/error.rs`) and to a crate most others depend on (`common/src/lib.rs`), then reverted.

## Method

```
bin/heavy -- docs/data/r3_incremental.sh <tfd worktree>
```

Incremental is switched by `CARGO_PROFILE_{DEV,TEST}_INCREMENTAL`. sccache refuses to start when `CARGO_INCREMENTAL=1` is set, so that variable cannot be used; with it unset, cargo's debug profile builds incremental by default and sccache passes those crates through uncached.

## Result

| incremental | cold | no-op | leaf edit | leaf revert | root edit | root revert | `target/` | of it incremental |
|---|---|---|---|---|---|---|---|---|
| on (default) | 65.2 s | 0.2 s | 6.3 s | 6.4 s | 6.5 s | 6.3 s | 3.45 GB | 1.35 GB |
| off | 54.0 s | 0.2 s | 29.8 s | 29.1 s | 30.6 s | 29.3 s | 2.11 GB | 0 |

Turning incremental off saves 1.35 GB a worktree (39% of `target/`) and makes each rebuild after an edit about 23 s slower (4.7×). A cold build is 11 s faster with it off, because sccache can then cache every crate.

## Limits

- One run per setting. The four edit rebuilds agree within 1.5 s per setting.
- A comment edit changes no item, so incremental reuses nearly all of its query cache. An edit to code invalidates more, which narrows the gap from 23 s by an unmeasured amount.
- Seats run tests after a build. The rebuild is part of each edit-test loop, not of the whole loop's time.

## Verdicts

- rejected: turning off incremental for the disk it saves (owner 2026-12-17, `$pFtlwp32brfzRfox3bvA9FzlYGRn_8sLlXZFRP_juIY`: "Agree", to the recommendation to keep it on). Each seat rebuilds many times a day, and 23 s a rebuild costs more than 1.35 GB a worktree, which R2's one-day removal of landed worktrees' build output already reclaims. Revisit: if the disk fills again with R2 live, or a code-edit run shows the gap under 5 s.
