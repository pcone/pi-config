**Code Review Report**

**Work Order:** WO-2026-560
**Implementer:** pi-delta
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (bind CAS loop, assert before mutation) | met | `tfd-sched/src/arena.rs:419-428` |
| Change 2 (`live`/`launched`/`wait_counts` comments) | met | `arena.rs:366-382`, `arena.rs:516-519`; claims verified below |
| Change 3 (row: bind at LIVE max panics, word unchanged) | met | `arena.rs:789-799` |
| Prohibition 1 (no layout/waiter change) | met | numstat only `arena.rs` 54/11 + record; constants at `arena.rs:61-69` untouched |
| Prohibition 2 (no public API change) | met | signatures unchanged; only comment lines carry `pub` context |
| Prohibition 3 (`completion.rs`/`transit.rs`/`futex.rs` untouched) | met | `git diff --numstat b714686^1 b714686` = 2 files |
| Prohibition 4 (no catch-all/fallback) | met | `match` is `Ok`/`Err` only, `arena.rs:424-427` |
| Acceptance 1 (row reds pre-fix, green at tip) | met | record quotes revert `left: 4294967296` (=LIVE+1, carry into launched field) vs `right: 4294967295` |
| Acceptance 2 (three-crate tests green) | met | quoted in record at first code commit; non-comment diff `ea7045e11..feb1a9947` on `arena.rs` is empty (verified), and `feb1a9947..b714686` arena diff is empty |
| Acceptance 3 (docs/workspace gates) | met | quoted in record (`docs_validate.py`, `wildcard_ratchet.py`, `comment_id_gate.py`, clippy) |
| Acceptance 4 (record review verdict) | process | record still `status: open`, no verdict entry yet — issue #1 |

### Passes (brief)

- **Spec/invariants:** PASS. Bind loop mirrors `unbind`'s (`arena.rs:455-472`): load `SeqCst`, assert limits on the value about to be CAS'd, retry from `actual`. Overflow is unreachable: assert bounds `live<LIVE`/`launched<LAUNCHED` before `before+delta` (fields checked at `arena.rs:247-253`), so no carry into the partner field or wait bits.
- **Structural:** PASS. Counts-word writers enumerated by grep (`counts.(store|fetch|compare_exchange)`): only bind CAS, unbind CAS, `wait_counts` `fetch_or`/retract, plus the test store. The CAS remains one `SeqCst` RMW in the total order, so pairings with unbind's wake decision and `wait_counts`'s retract CAS behave as under `fetch_add`; a bind landing between `fetch_or` and retract fails the retract and the exit waits (safe). Comment claims checked against callers: `Home::Result` copies spawner binding (`dispatch.rs:316-325`), `check_home_owned` early-return `:399`, `check_bind` reads `closed` before bind (`dispatch.rs:354-356`, `memory.rs:349-360`), launched bind under owner-checked `Home::Arena(launch_arena)` (`dispatch.rs:477-483`, `:536-537`).
- **Build verification:** trusted-output — record quotes outputs; code identical to quoted runs per diff above; no builds run (trial adaptation).
- **Test surface:** PASS (sanity only). Row calls public `Sched::bind` and asserts the word post-panic; per-case adequacy is `review-tests`' seat.
- **Quality:** PASS. No parallel mechanism (reuses sibling loop by order), no growth concern (+8 lines in a ~40-line fn), no new fallbacks.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Record ships at the landing merge still `status: open` with no review verdict, against Acceptance 4 ("record their verdict") and the `landed` convention of sibling records (e.g. WO-2026-557). Mechanical follow-up for the merging seat: flip to `landed`, append this verdict. | `work-orders/records/WO-2026-560.md:6` — `status: open` |
| 2 | LOW | `live`'s comment says readers run on the owner "(`Sched::exit`)", but `live()`/`launched()` are also called from `waited_count` (`scopes.rs:284-285`), the detach path (`dispatch.rs:656`), and `bound()` at free (`mod.rs:494`). All verified owner-run in context, so the safety argument holds; the parenthetical understates the reader set. | `tfd-sched/src/arena.rs:367` — `// … These readers run on the arena's owner (`Sched::exit`).` |

### Verdict rationale

The CAS loop is a faithful, minimal port of `unbind`'s shape: every assert now runs on the exact value the successful CAS mutates, a limit violation panics with the word untouched, and contention retries re-assert. All four prohibitions hold, the mandated row discriminates the old shape (quoted red with the word carried to LIVE+1), and the comment claims match the cited caller sites. Remaining items are a record-status flip and one narrow parenthetical — both mechanical, neither touches code behaviour.

### Re-review required

no

### Conditions (for merging seat, per issue #1)

- `work-orders/records/WO-2026-560.md` frontmatter reads `status: landed` and a review entry quoting this verdict is appended, in the landing's follow-up record commit.

### Notes for orchestrator

- Earlier record entries retain refuted claims, but each is explicitly corrected by a later appended entry (per project convention); the final entry's 54/11 stat matches the landed numstat exactly. No action.
- The first completion's full three-crate run predates two comment-only rounds; code identity since then was verified by diff rather than re-run, which is sufficient here but would not be for a code-bearing round.
