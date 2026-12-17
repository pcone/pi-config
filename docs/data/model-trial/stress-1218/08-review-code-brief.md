## Worktree isolation
You are running inside an isolated git worktree at `/home/agent/Developer/wt/subagents/tfd-theta-82776cf46b08`, branched from `d789746c22f1`. Your cwd is the worktree root. Edits go to the worktree branch; the harness auto-commits uncommitted changes, removes the worktree, and keeps the branch for review.

If the task lists paths like `/Users/<owner>/<parent-repo>/foo/bar.rs`, strip the parent prefix and use `foo/bar.rs` as a repo-relative path. Never `cd` to an absolute parent-repo path — that bypasses isolation.

Review **PR only** of WO-2026-607 at tip `d789746c2` (branch `pi-subagent-90ba75b87a29`, base `ff2819629`). K2 onward are not in this commit — do not review them. Read the order in full (`work-orders/WO-2026-607-the-header-and-the-entry.md`, § Preparatory refactor and § Stages, PR row) and `~/Developer/pi-config/agents/review-code.md`.

PR's contract, from the order:
- one word table in `tfd-mem/src/shape.rs`, with a differential row pinning **only** the widths both sides already share (word 0 = 32, word 1 = 32, `claim_header_word_bytes` = `pointer_bits/8`);
- `claim_payload(word_ptr, kind)` in codegen, `ClaimKind::{Node, Sequence, Static, Untyped}` matched exhaustively with **no `_` arm**; every reader calls it, returning 0 for every kind at PR's tip so no behaviour moves;
- the shaped entry beside `alloc_claim(size, align)` with **no caller**; `alloc_claim` keeps its signature and `rg 'alloc_claim(' codegen/src` is still the 13 creation sites;
- the new `#[no_mangle]` wrapper registered in `runtime_symbol_table()`;
- a unit row pinning the four arm sizes, `Untyped` marked unexercised and cited to `arena.rs:584-593`;
- **behaviour-preserving: every existing test passes unchanged at PR's tip.** A moved expected output, a changed `.cases` row, or a new caller of the shaped entry is a HIGH finding.
- the kind crossing into `tfd-rt` must be an exhaustive match with no `_` and must panic on an out-of-range code, naming the value, rather than defaulting a size; it must read the same table row the differential test reads.

Check the census claims yourself (`rg`), check no second writer appeared, and check the differential row cannot pass while the table is wrong (mutate a word and show the row red). Verdict vocabulary: APPROVE / APPROVE WITH FIXES / REJECT_AND_REWORK. Report findings with file:line.