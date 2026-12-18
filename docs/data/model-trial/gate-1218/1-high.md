**Code Review Report**

**Work Order:** WO-2026-560
**Round:** n/a (single landing review)
**Implementer:** pi-delta
**Verdict:** APPROVED

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 | met | `tfd-sched/src/arena.rs:413-428`: `bind` is now `load` → `assert` limits → `compare_exchange` → retry; `fetch_add` and post-add assert are gone. A failed limit check leaves `counts` untouched. |
| Change 2 | met | `arena.rs:366-374` (`live`) states the two binder classes, names `Home::Result`/`check_bind` and why `check_bind` is not the safety argument; `arena.rs:380-383` (`launched`) names its one racer; `arena.rs:516-521` (`wait_counts`) names both words, racers, and the `SeqCst` operations pairing with them. |
| Change 3 | met | `arena.rs:788-800` adds the row: sets `counts = LIVE`, `catch_unwind`s `bind`, requires a panic, and asserts `counts == LIVE`. State is constructed via the crate test module's own `Store`/`ArenaWords` access. |
| Prohibition 1 (bit layout/waiter encoding) | met | Diff touches no `LIVE`, `ONE_LAUNCHED`, `LAUNCHED`, `WAIT_*`, `NONE`, or waiter CAS/store except the added comment. |
| Prohibition 2 (no public API change) | met | No added `pub` line outside comments; signatures of `bind`, `live`, `launched` unchanged. |
| Prohibition 3 (untouched files) | met | `git diff b714686^1 b714686 --stat`: only `tfd-sched/src/arena.rs` and `work-orders/records/WO-2026-560.md`. |
| Prohibition 4 (no catch-all/fallback) | met | New `match` is `Ok(_)/Err(actual)` on `Result`; no `_` arm, no silent default. |
| Acceptance 1 (row reds under old shape, green at tip) | met (by reasoning) | Old shape sets `before = fetch_add(1)` → counts `LIVE+1 = 4294967296`, then asserts on `before = LIVE` and panics; the row's `assert_eq!(counts, LIVE)` fails as quoted. New shape asserts before CAS, so counts stays `LIVE`. |
| Acceptance 2 (tests green) | met (trusted output) | Record quotes `tfd-sched` 6 passed and `-p tfd-sched -p tfd-rt -p tfd-task` green; later rounds are comments only. Trial forbids re-running. |
| Acceptance 3 (docs/gates) | met (trusted output) | Record reports `docs_validate.py`, `wildcard_ratchet.py`, `comment_id_gate.py` green. Checked added comments against `comment_id_gate.py` patterns: no WO-id, no `(owner`, no dated ruling. |
| Acceptance 4 (record reviewer verdict) | process | Review record pending; that is this report. |

### Pass 1: Spec compliance
- Spec items: PASS — all three change items implemented exactly as specified, no more.
- Files to modify: PASS — `tfd-sched/src/arena.rs` plus the record.
- Files NOT modified: PASS — `completion.rs`, `transit.rs`, `futex.rs` untouched.
- Integration contract: PASS — no signature or public API change; `bind`'s callers (`dispatch.rs:356`, tests) unchanged.
- Invariants: HOLDS — counts word layout, waiter encoding, and `wait_counts`'s registration/retract protocol are byte-identical apart from comments.
- Out of scope: PASS — no extra files or features.

### Pass 2: Structural verification
- Entry point correctness: PASS — `Sched::bind` exercised by the new row and existing tfd-rt tests.
- Report claims: REPRODUCED — diff scope (54/11 in `arena.rs` + record), history commits/counts (`ea7045e11` 45/11, `3d48a72fc` 9/7, `2225409a3` 15/9, `feb1a9947` 14/13), comments-only later rounds, no new `_` arm.
- Input validation: PASS — limit check is on the exact pre-add value the CAS will replace; retry re-checks `actual`, so a concurrent binder that fills the field causes the loser to panic before mutating. Bounds (`live(before) < LIVE`, `launched(before) < LAUNCHED`) prevent carries into the launched field and wait bits.
- Test surface: PASS — the row calls `sched.bind`, the real entry point.
- Recovery logic: N/A — no new error/recovery path; CAS retry is bounded by the word's writers and converges like `unbind`'s loop.
- Build verification: trusted-output — trial adaptation forbids building/running tests; output is consistent with the code read and later round is comment-only.
- Build: PASS (trusted output).
- Tests: PASS (trusted output; new row reds under quoted old shape by inspection).
- Linter: PASS (trusted output; `Ok/Err` exhaustive).
- Unrequested changes: NONE.
- Build config integrity: PASS — no manifest/build config touched.
- Probes: not run (trial adaptation); the only behaviour change is the panic-before-add path, covered by the new row and verified by code reading at `arena.rs:413-428`.

### Pass 3: Quality and correctness
- Error handling: PASS — panic message unchanged and informative; assertion happens before mutation; no swallowed error or default.
- Assumptions: the comment claims were checked against `dispatch.rs:316-325` (`Home::Result` copies binding), `memory.rs:355-360` (`check_bind` asserts on `drained` read from `closed` at `dispatch.rs:353`), `dispatch.rs:477-483` (`run_launch` uses `launched_binding` on `launch_arena`), and all production `live`/`launched` callers run on the arena owner — CORRECT.
- Code style: PASS — matches `unbind`'s loop shape and naming.
- Architectural simplification: PASS — mirrors the sibling loop as the order directed; no new abstraction warranted.
- Connascence: PASS — no new magic values or duplicated protocol beyond the deliberately shared CAS-loop shape.
- Growth: NONE — `arena.rs` grows by ~54 lines, mostly the test row and comments; no large-function branch added.
- Parallel mechanisms: NONE — reuses the exact CAS loop shape of `unbind` rather than adding a second counting mechanism.
- Decision placement: PASS — protocol comments placed at the sched read/write sites they describe.

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| — | — | None found. | — |

### Verdict rationale
The landing implements the work order precisely: `bind` now checks the counts word's field limits before its CAS add and retries on contention like `unbind`, the comments state the binder-set argument and each word's racer/pairing at the granularity the order requires, and the new row pins the panic-before-mutation behaviour (red under the quoted old shape, green at tip). Prohibitions hold and no defects were found in the changed path.

### Re-review required
no

### Notes for orchestrator
The record's first completion entry contains a finding ("one binder per arena") that the second entry explicitly refutes; since records are append-only this is historical noise only, not a code or scope issue. The final comments cite `dispatch.rs`/`memory.rs` without line numbers, consistent with surrounding style.
