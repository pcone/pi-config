**Code Review Report**

**Work Order:** WO-2026-566
**Round:** 1 (blind, at merge `ff6434f`)
**Implementer:** subagent-c23ae5a6 (per record)
**Verdict:** APPROVED_WITH_NOTES

No project-context digest was supplied; I fell back to `AGENTS.md` and spot-checked the cited rulings directly: TH161 and TH164 in `docs/reviews/concurrency.md:4933,5068` both resolve and say what the diff claims they say.

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (one opening path) | met | `Ctx::open_arena` at `tfd-task/src/runtime/mod.rs:438-441` is now the sole caller of `core().open` in `tfd-task/src` (grep: only `records.rs:281` beneath it); the three former sites route through it — `mod.rs:450`, `scopes.rs:336`, `sections.rs:182` |
| Change 2 (free reads the record) | met | `mod.rs:525`: `if self.mem().owned(id) { self.core().free_dirty(id); }`; record written only in `memory.rs:317-318`, initialised `false` in `place` at `memory.rs:232` |
| Change 3 (in-crate row, no public accessor) | met | New `#[cfg(test)] mod tests` (`mod.rs:20-21`); helpers are `pub(crate)` (`memory.rs:311,317`) or private — no new `pub` surface in the diff |
| Change 4 (`take_dirty` clear pinned) | met | `tfd-rt/src/sched/tests.rs` `a_take_leaves_an_arena_markable_again` marks two arenas, takes, re-marks both, takes again |
| Change 5 (`CLOSED` value) | met | `tfd-sched/src/transit.rs:133` `const CLOSED: u64 = u64::MAX;` stored only at `transit.rs:333`; three-state `owner_of` at `transit.rs:119-126`; distinct from `NONE = 0` (`tfd-sched/src/list.rs:12`) and unreachable by a task link (`u32` index + 1, `transit.rs:127-129`) |
| Prohibition 1 (no second predicate) | met | One `owned` record; `bound()` asserts it against `counted` (`mod.rs:505-513`) per the Acceptance row, rather than deciding silently |
| Prohibition 2 (no new public surface) | met | As Change 3 |
| Acceptance 1 (sites are one; record asserted where `bound` recorded) | met | `mod.rs:505-513` |
| Acceptance 2 (each row red under its revert) | met* | Rows exist and their mutation logic checks out by reading (see below); *not executed — trial adaptation forbids running tests |
| Acceptance 3 (suites/gates green) | process | Not verifiable in this checkout and not run per the trial adaptation |

### Pass 1: Spec compliance
PASS overall. Files touched are the runtime/sched/test/docs set the order implies; nothing outside scope. TH161's "only the free clears" holds: the only stores to the owner word are `open_transit`'s task link and `free_dirty`'s `CLOSED` (`transit.rs:238,333` area), and reset (`reset_transit`, `transit.rs:243-245`) touches only the `closed` flag, keeping the owner.

### Pass 2: Structural verification (brief)
- Entry points: all counted-arena opens funnel through `open_arena`; locals/transit arenas correctly stay `counted=false, owned=false`. `free_arena` is the only `Memory::free` caller, so no counted free bypasses `free_dirty`.
- Report claims: no completion report in the diff; claims re-derived by grep above. The `if self.mem().owned(id)` guard temporary is the same idiom as `completions.rs:83,304`, where protocol calls follow in the body — not a held-lock hazard.
- Reopen: `open_transit` overwrites `CLOSED` with the new task link; the new reopened-id row covers it. Slot reuse resets `owned=false` in `place` (`memory.rs:232`), so a reused id's record cannot leak from its previous life.
- Build verification: not re-ran — trial adaptation forbids building/running tests; no build output accompanied the diff to audit.

### Pass 3: Quality and correctness (brief)
Error handling, style, and decision placement fit the surrounding code. The comments are unusually honest about their own mutation basis — e.g. `runtime/tests.rs:40-43` correctly notes the disagreement row reds on deleting the assert, not on swapping the predicate, because `bound()` runs first. No parallel mechanism or growth concern: +241/−43 across 11 files, mostly tests.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | The `Closed` refusal appends "a mark after a free names the free" for *every* refused operation, not just marks. A `forget_dirty` after a free reads "…is forgotten, but its free has closed it: a mark after a free names the free", and a double `free_dirty` reads "…is closed at its free, but its free has closed it: a mark after a free names the free" — the trailing clause is wrong-context for two of the three callers TH164 asked to name one cause cleanly. | `tfd-sched/src/transit.rs:299` — `"arena {arena:?} is {refused}, but its free has closed it: a mark after a free names the free"` |
| 2 | LOW | Internals doc overstates the decoupling: "a free asks that record rather than whether tasks bind to the arena" — but `bound()`, called first in `free_arena`, asserts `counted == owned` and panics otherwise (`mod.rs:507-513`), and `Memory::free` still checks `counted` against `bound` (`memory.rs` `assert_releasable`). The record is consulted, but the count still gates the free via the assert; a reader could take the doc to mean the count no longer matters at free time. | `docs/internals/tfd-task.md:615` vs `tfd-task/src/runtime/mod.rs:505-513` |

### Verdict rationale
The landing does exactly what the order specifies: one opening path records ownership, the free reads that record (with the ordered assert the Acceptance row demands), and the `CLOSED` word makes each refusal name one cause. Both findings are prose-level and do not affect behaviour.

### Re-review required
no

### Notes for orchestrator
- The new record file (`work-orders/records/WO-2026-566.md`) still says `status: open` and describes only the predicate half with Change 5 "held" (`:5,14-16`) at the merge commit. That appears to be booked by a follow-up commit outside this merge; if that is the house pattern, fine — otherwise the record is stale at landing.
- `bound()`'s assert means the motivating hypothetical from finding 1 (owner without a count) now panics the run rather than being freed. That is the fail-early behaviour the Acceptance row orders, but a future arena kind that legitimately wants an owner and no counter will have to retire that assert deliberately — worth a line in the record so the assert isn't mistaken for permanent coupling.
