**Code Review Report**

**Work Order:** WO-2026-589 — the shield is decided once, at the bind
**Round:** blind landing review
**Implementer:** subagent-6d01df13 (per record)
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 | met | `Suspended::Shielded` / `Waits` split, unit variants, doc at variant: `tfd-sched/src/arena.rs:213-226` |
| Change 2 | met | `arena.rs:658,661`: one `shielded` local feeding `Suspended::Shielded` |
| Change 3 | met | `tfd-task/src/runtime/completions.rs:106-121`: local and comment gone; `Shielded` arm emits, `Waits` maps to `Listed` |
| Change 4 | met | `tfd-rt/src/sched/tests.rs:416` keeps `Waits`; new row `:455-481` asserts both classes; no other `Suspended` match in workspace |
| Change 5 | met (with doc nit) | `docs/internals/tfd-task.md:219,308-314,321`; `docs/investigations/structure-trend.md:952-966` |
| Prohibition 1 | met | shielded arm still neither records nor pushes (`arena.rs:661`); only caller maps `Shielded` and emits exactly as before (`completions.rs:110-114`) |
| Prohibition 2 | met | both variants unit |
| Prohibition 3 | met | diff adds no `#[allow]`/`#[expect]` or `_` arm |
| Acceptance 1 | met | `rg -n 'shielded' …` finds the one predicate at `arena.rs:658`, variants/docs, and the emission comment |
| Acceptance 2 | met — trusted record | not re-run per trial adaptation; record reports 375 passed / 0 failed |
| Acceptance 3 | met | new row covers `(Join,false)→Shielded`, `(Join,true)→Waits`, `(Exit,false)→Waits`, plus list agreement; record reports both swap reds |
| Acceptance 4 | met — trusted record | record reports all three gates green |

### Pass 1: Spec compliance
All Change items, files, and out-of-scope boundaries are respected. Premise verified independently at base `d1b79663e^1`: exactly two predicate copies (`arena.rs:654`, `completions.rs:98`), no third.

### Pass 2: Structural verification
- Entry point correctness: PASS — `Sched::suspend` returns the class; `Ctx::wait_on_parked` (`completions.rs:70,106`) is the actual emitter call site.
- Report claims: one-producer predicate REPRODUCED (`rg 'kind == WaitKind::Join && !polls' --glob '*.rs'` → one hit); enum match coverage REPRODUCED (only `Suspended::` match is `completions.rs:106-121`); no second emission site found.
- Input validation / Recovery / Build config: N/A or PASS. Build/test/lint verification: **trusted-output** — trial adaptation forbids rebuild/test execution; audited record shows green gates and no observed contradiction in code.

### Pass 3: Quality and correctness
- Error handling: PASS (no new failure path; all four variants named).
- Assumptions: implementer's assumptions are consistent with the tree.
- Code style: PASS in code; one stale doc reference below.
- Architectural simplification / Connascence / Growth / Parallel mechanisms / Decision placement: PASS / NONE / NONE (net small diff) / NONE / PASS.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | `tfd-task/spec/events.md` still says the shield belongs "not to the arena protocol", which this landing makes stale: the arena protocol now carries the shield class as `Suspended::Shielded` (`tfd-sched/src/arena.rs:214-216`). The TLA row remains un-modelled, but its stated reason should be updated to say the arena's bind answers the class. | `tfd-task/spec/events.md:23` — "not to the arena protocol" |
| 2 | LOW | New sentence names the decider as "the bind's answer", but `Sched::bind` is a different operation (it binds a task to an arena); the prose two lines above correctly names `Sched::suspend`. | `docs/internals/tfd-task.md:321` — "`Shielded` from the bind's answer" |
| 3 | LOW | Threading seat still says the shield predicate's one-home refactor "is carried by the next threading order", which this landing now discharges. Seat file is orchestrator-owned, not implementer rework. | `docs/seats/threading.md:63-64` — "is carried by the next threading order." |

### Verdict rationale
The code change is exactly the required move: one predicate in `Sched::suspend`, the class carried by the enum, and the sole caller emitting `Event::Shielded` from that answer with no behaviour change. No High or Medium defect found. Three stale/low-accuracy doc statements remain, none touching executable behaviour or acceptance rows.

**Re-review required:** no — remaining items are mechanical doc wording.

### Notes for orchestrator
- Close `docs/seats/threading.md:63-64` (the seat's own state file) now that WO-2026-589 has landed.
- Optionally tighten `tfd-task/spec/events.md:23` and `docs/internals/tfd-task.md:321` wording from "bind"/"not to the arena protocol" to `Sched::suspend`.
