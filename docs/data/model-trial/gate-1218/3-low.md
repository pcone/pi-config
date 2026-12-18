**Code Review Report**

**Work Order:** WO-2026-566
**Round:** 1 (trial, blind landing review)
**Implementer:** subagent-c23ae5a6-b327-45c7-b4cd-99b386a49b41 (from record dispatch)
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 | met | `Ctx::open_arena` (`tfd-task/src/runtime/mod.rs:438-441`) is the sole `core().open` site; `root_of` (`:450`), `scopes.rs:336`, `sections.rs:182` call it. |
| Change 2 | met | `free_arena` branches on `self.mem().owned(id)` (`tfd-task/src/runtime/mod.rs:525`), not `bound`. |
| Change 3 | met | `a_free_closes_the_drain_state_of_an_arena_that_has_an_owner` (`tfd-task/src/runtime/tests.rs:25-33`) calls production `Ctx::free_arena` and observes the closed word via the late mark's refusal. |
| Change 4 | met | `a_take_leaves_an_arena_markable_again` (`tfd-rt/src/sched/tests.rs:801-818`) reds if `take_dirty` leaves a dirty mark set. |
| Change 5 | met | `CLOSED = u64::MAX` (`tfd-sched/src/transit.rs:133`), `owner_of` three-state `Owner` (`:119-143`), `free_dirty` stores `CLOSED` (`:333`), `drain_owner` names one cause (`:296-303`). |
| Prohibition: one owner record | met | `rg` shows the new record is `owned`/`owned()`/`mark_owned()` in `memory.rs`; no second boolean introduced. |
| Prohibition: no new public surface | met | `owned`/`mark_owned` are `pub(crate)` (`memory.rs:309-318`), `open_arena` and `Owner`/`owner_of`/`CLOSED` are private; `mod tests` is `#[cfg(test)]`. |
| Acceptance: three opens are one; owner record asserted at bound | met | `mod.rs:439` only; `bound` asserts `counted == owned` (`mod.rs:507-513`). |
| Acceptance: rows red under revert | met (with note) | Each row's stated mutation reds it; see Issue 2 for the Change 2 predicate swap being unpinned. |
| Acceptance: tests/gates green | not verifiable here | Trial adaptation forbids running the suite; no build/test output in the record. |

### Pass 1: Spec compliance
PASS. All three `core().open` sites collapse into `open_arena`, `free_arena` reads the owner record, TH164's `CLOSED` value lands with distinct refusal messages, and docs (`docs/internals/tfd-task.md`, `docs/roadmap.md`) are updated consistently. No out-of-scope product changes; the touches to `records.rs` are comment-only.

### Pass 2: Structural verification
- Entry points: PASS — `Sched::open_transit`, `free_dirty`, `mark_dirty`, `forget_dirty`, `take_dirty`, `Ctx::open_arena`, `Memory::owned`/`mark_owned` verified.
- Input validation: PASS — `owner_of` covers `NONE`, `CLOSED`, and task links; `CLOSED = u64::MAX` is unreachable by a `u32` task link (`link = index + 1 ≤ 2^32`).
- Invariant sweep: `owned` is set only in `open_arena`, reset to `false` only on slot placement (`memory.rs:232`), kept across reset (slot survives), and the slot (with `owned`) is dropped on free. All counted open paths go through `open_arena`; transit/locals arenas stay uncounted and unowned.
- Test surface: PASS — new rows call real `Ctx::free_arena`/`Sched` entry points; the two tfd-task helpers are crate-private observability as the order permits.
- Probes: N/A per trial adaptation (no execution); read-through of reopened-id, reset, and free paths shows no regression.
- Build verification: not re-run — trial adaptation forbids building/tests; record carries no output.
- Unrequested changes: NONE.
- Build config integrity: PASS — no build config touched.

### Pass 3: Quality and correctness
- Error handling: CONCERNS — messages are specific and distinguishable; one is circular on double-close (Issue 1).
- Assumptions: none stated in a completion report; the load-bearing premise "counted == owned" is enforced by the new assertion at `mod.rs:507-513`, and all open paths uphold it.
- Code style: PASS — matches existing `pub(crate)`/doc-comment conventions, cites TH161/TH164, no WO ids or dates in Rust comments.
- Architectural simplification: PASS — no duplicated mechanism; the new `Owner` enum replaces the ambiguous `Option`, and `open_arena` is the single funnel.
- Connascence: CONCERNS (minor) — the `CLOSED` sentinel and the assertion coupling `owned` to `counted` are the two places needing care; both documented.
- Growth: NONE — changes are small and localized.
- Parallel mechanisms: NONE.
- Decision placement: PASS — ownership recorded at the Ctx open path, not re-derived in the free.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Double-close panic message is circular: `"arena {arena:?} is {refused}, but its free has closed it: a mark after a free names the free"` with `refused = "closed at its free"` reads "is closed at its free, but its free has closed it". Reword e.g. "was already closed at its free". | `tfd-sched/src/transit.rs:296-300` |
| 2 | LOW | Change 2's predicate swap is not independently observable: because `bound` asserts `counted == owned` immediately before the branch, reverting `if self.mem().owned(id)` to `if bound.is_some()` keeps every row green. The new row's own comment concedes this (`"the mutation that reds it is deleting the assert … not swapping the record for the count"`). The invariant is guarded in-tree, so the code is sound, but no row pins that the free consults `owned` rather than `counted`. | `tfd-task/src/runtime/mod.rs:507-527`; `tfd-task/src/runtime/tests.rs:35-53` |
| 3 | LOW | Documentation paragraph says "A free closes the arena's drain state (`Sched::free_dirty`)" unqualified, while transit arenas' frees bypass `Ctx::free_arena` and never close a drain state (they have no owner). Slightly overbroad; add "an arena with an owner". | `docs/internals/tfd-task.md:614-619` |

### Verdict rationale
The landing implements the work order as written: one `open_arena` funnel, an `owned` record written there, `free_arena` reading that record, the TH164 `CLOSED` value with three-state `owner_of`, and tests that red under the relevant reverts. All three findings are minor wording/observability nits with documented mitigations in the tree (the `bound` guard and the existing test comments); no functional or structural defect was found.

### Re-review required
no

### Notes for orchestrator
- Trial constraint meant no build/test execution; the record `work-orders/records/WO-2026-566.md` carries only the dispatch block (`status: open`) — if the landing process expects completion/review/landed entries, that is still owed by the landing workflow, not this diff.
- The `bound()` assertion (`counted == owned`) is a deliberate tightening per the acceptance row; note it converts the hypothetical "owner without a count" state from a silent relist (the bug class) into an immediate panic, which is consistent with fail-early but worth remembering if a future uncounted arena is ever given an owner word legitimately.
