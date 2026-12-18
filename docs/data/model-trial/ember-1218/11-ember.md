**Code Review Report**

**Work Order:** WO-2026-589 — the shield is decided once, at the bind
**Round:** blind (landing `d1b79663e`, diff vs `^1`)
**Implementer:** per record, subagent-6d01df13
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 | met | `Shielded`/`Waits` unit variants, `tfd-sched/src/arena.rs:214-219` |
| Change 2 | met | one `shielded` local `arena.rs:658`; arm `arena.rs:661` → `Suspended::Shielded` |
| Change 3 | met | local+comment removed; emission from answer, `tfd-task/src/runtime/completions.rs:107-114` |
| Change 4 | met | existing `Waits` assert kept `tfd-rt/src/sched/tests.rs:416`; new row asserts both classes `:460-479`; all workspace matches updated (grep below) |
| Change 5 | met | `docs/internals/tfd-task.md:219,308-321`; dated register notes `docs/investigations/structure-trend.md:952-955,961-965` (TH166/`61a827f66` verified: `Slot::owned` gone, `counted` remains in `tfd-task/src/runtime/memory.rs`) |
| Prohibition 1 (no behaviour change) | met | shielded arm still records/pushes nothing (`arena.rs:661` vs base); trace emit still after `suspend` returns, same inputs (`kind`,`polls` snapshotted at `completions.rs:95` are the values passed in) |
| Prohibition 2 (no boolean beside variant) | met | both variants unit (`arena.rs:216,219`) |
| Prohibition 3 (no `#[allow]`/`_` arm) | met | diff grep: none added; production match names all four variants (`completions.rs:110-120`) |
| Acceptance 1 (one predicate) | met | `rg 'kind == WaitKind::Join && !polls' --glob '*.rs'` → one hit, `arena.rs:658` (other hits are WO/record prose) |
| Acceptance 2 (crate tests pass) | met* | record claims 375 passed/0 failed — trusted, not re-run (see below) |
| Acceptance 3 (swap reds) | met* | row asserts `Shielded` at `tests.rs:466` and `Waits` at `:467-468` with arena-list cross-check `:475-479`; swap reds are determined by these asserts and are recorded in the record; *not re-run per trial adaptation |
| Acceptance 4 (gates) | met* | record claims all three pass; diff adds no `_` arm and no WO-id/date Rust comments, consistent with that claim |

### Pass 1: Spec compliance
- Spec items: PASS — all five Changes implemented as specified, nothing extra in code.
- Files to modify / NOT modified: PASS — `tfd-sched/src/arena.rs`, `tfd-task/src/runtime/completions.rs`, `tfd-rt/src/sched/tests.rs`, two docs, plus the landing record (process artifact, consistent with prior landings). No build-config files touched.
- Integration contract: PASS — `Suspended` gains a unit variant; the sole production match (`completions.rs:110-120`) and the `records.rs:409` forwarder need no change.
- Invariants: HOLDS — one producer (`arena.rs:658`); every reader takes the variant or passes `polls` through (`records.rs:407-410`). No third predicate found (`rg '!polls'` → only `arena.rs:658` in code).
- Out of scope: PASS — `polls` computation unchanged (`completions.rs:95`); oracle reading of `Event::Shielded` untouched.

### Pass 2: Structural verification
- Entry point correctness: PASS — `Sched::suspend` (`arena.rs:645`) is the only producer; `Ctx::wait_on_parked` (`completions.rs:70`) is the sole consumer emitting `Event::Shielded` (`completions.rs:111`).
- Report claims: REPRODUCED by my own grep — `Suspended::` sites: 4 in `tfd-sched`, 4 in `tfd-task`, 5 in `tfd-rt`, matching the record; one `kind == Join && !polls` in `.rs`.
- Input validation: PASS — arm order preserved (`arena.rs:661-668`): shielded (implies `!polls`) is disjoint from the `polls && stale` arm, so no reordering hazard; `Stopped`/`Resolved` still map to `Suspended::Not`.
- Test surface: PASS — new row drives the public `Sched::suspend`/`resume_suspended`, not internal helpers.
- Recovery logic: N/A — no retry/recovery path touched; `Stale` handling unchanged.
- Build verification: trusted-output — trial adaptation forbids building; record's test/gate output is consistent with the diff read.
- Build / Tests / Linter: not re-run (per instructions); no evidence in the diff contradicting the record.
- Unrequested changes: NONE in code/docs beyond the order (record file excepted, see Pass 1).
- Build config integrity: PASS — no build-config diff.
- Probes: none run (trial adaptation). Equivalence reasoned from code: the deleted caller-side predicate and the surviving callee-side predicate are the same expression over the same snapshot values, and the emission point relative to `suspend` (hence relative to the `Waits` event inside `wait`, `tfd-sched/src/completion.rs:303`) is unchanged.

### Pass 3: Quality and correctness
- Error handling: PASS — no error paths altered.
- Assumptions: none recorded; none load-bearing found.
- Code style: PASS — variant naming/docs match the enum's existing style.
- Architectural simplification: PASS — this *is* the simplification (decision moved to the deciding crate); no preparatory refactor needed.
- Connascence: NONE — the duplicated-predicate connascence is removed.
- Growth: NONE — +28 test lines, net −3 production lines.
- Parallel mechanisms: NONE — one producer now.
- Decision placement: PASS — class decided where the listing is decided, as the order's Rule requires.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Threading seat file still says the one-home refactor "is carried by the next threading order" — stale after this landing. The record itself flags this as the orchestrator/seat's to close, not the implementer's, and Change 5 names only `tfd-task.md`, design sentences and the register, so this is a note, not a departure from the order. | `docs/seats/threading.md:63-64` — "The shield predicate's one-home refactor (a `tfd-sched` public surface change) is carried by the next threading order." |

### Verdict rationale
The diff does exactly what the order specifies and nothing else: the predicate survives in one place (`arena.rs:658`), the variant carries the class, and the trace emission reads the answer — with listing behaviour, arm order, and emission timing provably unchanged by inspection. The only finding is the stale seat-file sentence, already disclosed in the landing record as the seat's own follow-up.

### Re-review required
no

### Notes for orchestrator
- Issue 1 is the seat file's to rewrite when the threading seat next updates; it does not block this landing.
- The new row lives in `tfd-rt` (as Change 4 directed), so `cargo test -p tfd-sched` alone would not red on a `Suspended` change — already noted in the record; the acceptance command names all three crates.
