**Code Review Report**

**Work Order:** WO-2026-566
**Round:** n/a (blind landing review)
**Implementer:** subagent-c23ae5a6-b327-45c7-b4cd-99b386a49b41 (per dispatch record)
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 — one `Ctx` arena-opening path recording ownership | met | `tfd-task/src/runtime/mod.rs:438-441` `open_arena` writes `core().open` then `mark_owned`; called from `mod.rs:450`, `scopes.rs:336`, `sections.rs:182`; no other `core().open` call exists (`rg` confirms only `mod.rs:439`). |
| Change 2 — `free_arena` closes on the record, not `bound` | met | `mod.rs:523-526`: `let bound = self.bound(id); if self.mem().owned(id) { self.core().free_dirty(id); }`. |
| Change 3 — in-crate row observing the free's production wiring | met | `tfd-task/src/runtime/tests.rs:26-33` calls `ctx.free_arena(arena)` then `mark_dirty`, expecting the closed-word refusal; no new public API (`owned`/`mark_owned` are `pub(crate)`, `open_arena` private, `mod tests` is `#[cfg(test)]`). |
| Change 4 — row pinning `take_dirty`'s clear | met | `tfd-rt/src/sched/tests.rs:800-818` two-arena mark/take/re-mark/take. |
| Change 5 — `CLOSED` value and three-state `owner_of` | met | `tfd-sched/src/transit.rs:119-146` (`CLOSED = u64::MAX`, `Owner` enum), `:296-303` refusal per state, `:333` stores `CLOSED`. `NONE` is `0` (`list.rs:12`), so no collision. |
| Prohibition 1 — no second "has an owner" predicate | met | `owned: bool` in `Slot` (`memory.rs:104`) is the single record read by `free_arena`; `bound` asserts `counted == owned` rather than deciding the close (`mod.rs:505-513`). |
| Prohibition 2 — no new public surface | met | New items are private or `pub(crate)`; no `pub` accessor added. |
| Acceptance 1 — three opens are one; owner record asserted in `bound` | met | see Change 1/2; `mod.rs:506-512` assert. |
| Acceptance 2 — each new row red under its revert | unverified | No completion report in the landing (trial adaptation); cannot run tests. |
| Acceptance 3 — tests/gates green | unverified | Not run per trial adaptation; gate scripts also fail to import `registry_format` in this checkout (missing sibling module), unrelated to the diff. |

### Pass 1: Spec compliance
- Spec items: PASS — all five Change items and both prohibitions are implemented as written.
- Files to modify / NOT modified: PASS — touched files are the runtime/sched implementation, tests, and docs; no out-of-scope files.
- Integration contract: PASS — `Records`/`Core`/`Sched` signatures unchanged except private `Owner`/`CLOSED`; `Ctx::open_arena` replaces the three call sites.
- Invariants: HOLDS — TH161 (reset keeps owner: `reset_transit` only clears `closed`, `transit.rs:247-249`; `free_dirty` stores `CLOSED`); TH164 (two no-owner states distinct); `owned` invariant checked at the free/reset gate (`mod.rs:505-513`).
- Out of scope: PASS — no unrequested behaviour changed.

### Pass 2: Structural verification
- Entry point correctness: PASS — `open_arena` wraps `core().open`; all three production callers converted; no remaining direct `core().open` outside it.
- Report claims: n/a (no completion report); registry rows cited (`TH161`, `TH164`) both exist and are answered in `docs/reviews/concurrency.md`.
- Input validation: PASS — `owner_of` handles `NONE`, `CLOSED`, and task links distinctly; incompatible ids panic rather than defaulting.
- Test surface: PASS — new rows call the real `Ctx::free_arena`, `Ctx::open_arena`, `Sched::mark_dirty/take_dirty/free_dirty` paths, not just helpers.
- Recovery logic: N/A.
- Build verification: not run — trial adaptation; no build/test output to audit.
- Unrequested changes: NONE.
- Build config integrity: PASS — no build config touched.
- Probes: not run — trial adaptation; reasoning is from source at cited lines.

### Pass 3: Quality and correctness
- Error handling: CONCERNS — one minor wording defect, below.
- Assumptions: n/a (no completion report).
- Code style: PASS — matches surrounding async-free/protocol style; comments state the rule.
- Architectural simplification: PASS — the change is a small, single record and assertion; no preparatory refactor needed.
- Connascence: PASS — `CLOSED` is a named constant; state encoded as an enum (`Owner`).
- Growth: NONE — small additions to existing files, no large-file growth concern.
- Parallel mechanisms: NONE — one `open_arena`; `owner_of` extended in place.
- Decision placement: PASS — check remains in `tfd-task` runtime (`bound`/`free_arena`) and protocol state in `tfd-sched`; no later-stage re-derivation.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | `drain_owner`'s `Owner::Closed` panic appends a mark-specific clause for every caller. `free_dirty` passes `"closed at its free"` and `forget_dirty` passes `"forgotten"`, so those refusals render as contradictory/irrelevant text, e.g. `"arena ArenaRef(0) is closed at its free, but its free has closed it: a mark after a free names the free"`. The state and cause are still named, so this is wording only. Quote: `"arena {arena:?} is {refused}, but its free has closed it: a mark after a free names the free"` | `tfd-sched/src/transit.rs:298-299` (with `refused` supplied at `:323` and `:331`) |

### Verdict rationale
The mechanism required by the work order is in place: all three arena-opening sites go through `Ctx::open_arena`, which writes the protocol owner word and records `owned`; `free_arena` gates `free_dirty` on that record; and TH164's `CLOSED` state is distinct from `NONE` with three-state refusals. The only defect I can substantiate is a LOW-severity wording issue in the closed-state panic suffix for the free/forget callers. Acceptance evidence (red-under-revert runs and suite/gate output) is not present in the tree, which the trial instruction marks as out of scope rather than a finding.

### Re-review required
no — the only fix is a wording change, not logic.

### Notes for orchestrator
- `work-orders/records/WO-2026-566.md` is still `status: open` with only the dispatch entry; normal if sealing happens in a separate record commit (as with WO-2026-563), but acceptance evidence for "each new row shown red under its revert" and the suite/gate runs is absent from this checkout.
- I could not execute the gate scripts here (`python3 scripts/wildcard_ratchet.py`, `scripts/comment_id_gate.py`): both fail with `ModuleNotFoundError: No module named 'registry_format'` from the shared `scripts/agent_chat.py` import chain, consistent with the base commit's note that the docs gate's parser comes from a symlinked sibling checkout.
