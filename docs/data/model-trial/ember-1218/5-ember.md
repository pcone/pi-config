**Code Review Report**

**Work Order:** WO-2026-557
**Verdict:** APPROVED_WITH_NOTES
**Re-review required:** no

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (shield gate, un-ignore pin) | met | `suspend` gates listing on `kind == Join && !polls` (`tfd-sched/src/arena.rs:617-619`); pin un-ignored with name kept (`tfd-task/tests/cleanup_shield.rs:99`), control row added (`:107+`) |
| Change 2 (R2/R3 one-atomic handshake) | met | wake decided in one `SeqCst` CAS loop on counts word (`arena.rs:447-458`); `rg AcqRel` = 0 lines (re-derived); name taken by asserted `SeqCst` CAS (`:468-476`) |
| Change 3 (R4 twin panic) | met | `resume_suspended` panics naming the task (`arena.rs:648-650`), panic row (`:764-767`) |
| Change 4 (R5 derive kind) | met | single `on` word, second store deleted (`tfd-sched/src/completion.rs:188-210, 297`); row reads via `waiting_on` |
| Change 5 (#571(b) row) | met | `a_bounds_event_is_recorded_before_another_word_moves` (`tfd-rt/src/sched/tests.rs:293+`) reds if `Bound` moves after the binding stores |
| Prohibitions | met | `push_tail` one caller (`arena.rs:624`); `transit.rs`/`futex.rs` absent from diff; public signatures unchanged; ordering census in record (34 lines, re-derived) |
| Acceptance | met | rows/census/Phase 0 in `work-orders/records/WO-2026-557.md`; build not re-run (trial adaptation) |

### Passes (brief)

- Spec/invariants: PASS. I traced the handshake interleavings (name-first registration, bit-clear vs retract-CAS exclusion, stalled unbind at `Unbound`, `open`/`reset` refusing a taken-but-unconsumed name) and found no lost or double resume; the shield matches the reachable `polls=false` states (task `cancelling` or top-scope `finalizing`, `completions.rs:94`).
- Structural: PASS. Entry points are the real `Sched` ops and the `cleanup_shield` binary; entry-point, claim, and census counts re-derived by `rg` match the record. `build_verification: trusted-output` — record quotes green runs at a clean tip; not re-run per trial adaptation.
- Quality: PASS with LOWs below. Docs/TLA/oracle changes are the necessary consequences of the shield (the wake oracle now keys on `Event::Shielded` instead of silently dropping the bump guard); the `IoCompleted`/`IoCancelled` field removal in `trace.rs`/`proactor.rs` has no remaining readers and is gate-forced, noted not flagged.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Count-word overflow guards fire *after* the mutation they guard. In `bind`, the `fetch_add` has already carried into the next field (live wraps at 2³²−1, launched carries into `WAIT_LAUNCHED` bit 62 at 2³⁰−1) before the assert panics, leaving the counts word corrupt. In `wait_counts`, the `fetch_or` sets a second wait bit before the assert that forbids it, so the panic it exists to explain leaves the both-bits state `until_of` later panics on. Both are unreachable at any plausible task count and under the protocol invariants, but the guards do not guard; a pre-check (load/CAS loop, as `unbind` now does) would. `let before = self.records.arena(binding.arena).counts.fetch_add(delta, SeqCst); assert!(live(before) < LIVE && launched(before) < LAUNCHED, …)` and `let before = words.counts.fetch_or(bit, SeqCst); assert!(before & WAITING == 0, …)` | `tfd-sched/src/arena.rs:405-409`, `tfd-sched/src/arena.rs:506-507` |
| 2 | LOW | The wake oracle keys the shield by task alone and ignores the `on` field the event carries: `if let Event::Shielded { task, .. } = *event { self.shielded.insert(task); }`. Sound today under the one-wait-at-a-time invariant (the shield's wait is the task's only live wait, cleared at its `Fired`/`Woken`), but a shield recorded for one completion would excuse a `Fired` from another registration of the same task if that invariant ever relaxed. Keying by `(task, on)` would make the oracle say what the event says. | `tfd-task/src/oracle/wake.rs:99-104` |

### Verdict rationale

All five changes and prohibitions are met; the handshake's decision, the shield gate, the twin panic, and the one-word publication each hold under the interleavings I traced, and the falsified rules (P-TH60-resume, internals register, TLA note) were amended rather than silently re-baselined. The two LOWs are unreachable-in-practice guard/robustness defects that don't block landing.

### Notes for orchestrator

`arena.rs` grew ~160 lines (mostly tests); `test_support.rs` is test-only. Growth is acceptable here, no register strike.
