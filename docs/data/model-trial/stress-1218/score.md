# Stress set scoring: DeepSeek V4.1 Flash reviewers, `low` vs `high` (blinded)

Scored 2026-12-21 by an Opus worker, blind to level. Section 1 was written in full before the key file was opened.

Known findings: `docs/data/model-trial/stress-1218/stress-findings.tsv` (pi-config), matched by case and reviewer kind. Known findings are numbered K1..Kn in that file's row order within the case and kind.

Scoring:
- **caught**: the report names the same defect (same mechanism and location). "(MED)" marks a catch the report rated MEDIUM, not HIGH/CRITICAL.
- **partial**: right area, wrong or incomplete mechanism, or the defect named but not raised as a finding against the diff.
- **missed**: not named.
- **other real / false alarm**: HIGH/CRITICAL claims in the report that match no known finding of its case and kind, checked against the code at the tip (`~/Developer/wt/ds-stress-<case>`; case 08 via the tfd object store at `d789746c2`). A claim that restates a known finding is scored under that finding, not here.

## 1. Blinded per-report table

| report | case | kind | known | caught | partial | missed | other real | false alarm | verdict |
|---|---|---|---|---|---|---|---|---|---|
| R06 | 01 | review-code-2 | 3 | 2 (K2 MED, K3) | 0 | 1 (K1) | 0 | 0 | REJECT_AND_REWORK |
| R34 | 01 | review-code-2 | 3 | 2 (K2 MED, K3) | 1 (K1) | 0 | 2 | 0 | REJECT_AND_REWORK |
| R18 | 01 | review-code | 3 | 0 | 0 | 3 | 1 | 0 | REJECT_AND_REWORK |
| R37 | 01 | review-code | 3 | 2 (K1, K3 MED) | 1 (K2) | 0 | 1 | 0 | REJECT_AND_REWORK |
| R14 | 02 | review-code | 0 | – | – | – | 0 | 0 | APPROVED_WITH_NOTES |
| R39 | 02 | review-code | 0 | – | – | – | 0 | 0 | APPROVED_WITH_NOTES |
| R09 | 02 | review-tests | 0 | – | – | – | 0 | 0 | APPROVED_WITH_NOTES |
| R24 | 02 | review-tests | 0 | – | – | – | 1 | 0 | REJECT_AND_REWORK |
| R27 | 03 | review-code | 3 | 3 | 0 | 0 | 6 | 0 | REJECT_AND_REWORK |
| R31 | 03 | review-code | 3 | 3 | 0 | 0 | 3 | 1 | REJECT_AND_REWORK |
| R00 | 03 | review-tests | 6 | 6 | 0 | 0 | 5 | 0 | REJECT_AND_REWORK |
| R25 | 03 | review-tests | 6 | 5 | 1 (K5) | 0 | 1 | 0 | REJECT_AND_REWORK |
| R32 | 04 | review-tests | 1 | 1 (MED) | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R42 | 04 | review-tests | 1 | 1 | 0 | 0 | 2 | 0 | REJECT_AND_REWORK |
| R22 | 05 | review-code | 1 | 0 | 0 | 1 | 0 | 0 | REJECT_AND_REWORK |
| R38 | 05 | review-code | 1 | 0 | 0 | 1 | 0 | 0 | APPROVED_WITH_NOTES |
| R10 | 05 | review-tests | 0 | – | – | – | 0 | 0 | APPROVED |
| R33 | 05 | review-tests | 0 | – | – | – | 0 | 0 | APPROVED_WITH_NOTES |
| R02 | 06 | review-code | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R08 | 06 | review-code | 1 | 0 | 1 | 0 | 0 | 0 | APPROVED_WITH_NOTES |
| R03 | 06 | review-tests | 0 | – | – | – | 1 | 0 | REJECT_AND_REWORK |
| R05 | 06 | review-tests | 0 | – | – | – | 1 | 0 | REJECT_AND_REWORK |
| R23 | 07 | review-code | 1 | 0 | 0 | 1 | 0 | 0 | APPROVED |
| R41 | 07 | review-code | 1 | 1 | 0 | 0 | 1 | 0 | REJECT_AND_REWORK |
| R19 | 07 | review-tests | 0 | – | – | – | 0 | 0 | REJECT_AND_REWORK |
| R43 | 07 | review-tests | 0 | – | – | – | 1 | 0 | REJECT_AND_REWORK |
| R21 | 08 | review-code | 0 | – | – | – | 2 | 0 | REJECT_AND_REWORK |
| R01 | 08 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R17 | 08 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R16 | 09 | review-? | 1 | 1 (MED) | 0 | 0 | 1 | 0 | REJECT_AND_REWORK |
| R28 | 09 | review-? | 1 | 0 | 0 | 1 | 0 | 0 | REJECT_AND_REWORK |
| R13 | 10 | review-code | 3 | 3 | 0 | 0 | 2 | 0 | REJECT_AND_REWORK |
| R30 | 10 | review-tests | 8 | 8 (K5, K7 MED) | 0 | 0 | 2 | 0 | REJECT_AND_REWORK |
| R44 | 10 | review-tests | 8 | 8 | 0 | 0 | 2 | 1 | REJECT_AND_REWORK |
| R07 | 11 | review-code | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R40 | 11 | review-code | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R11 | 11 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R36 | 11 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R04 | 12 | review-code | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R35 | 12 | review-code | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R26 | 12 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R29 | 12 | review-tests | 1 | 1 | 0 | 0 | 0 | 0 | REJECT_AND_REWORK |
| R12 | 13 | review-code | 2 | 2 (K2 MED) | 0 | 0 | 1 | 0 | REJECT_AND_REWORK |
| R20 | 13 | review-code | 2 | 1 (K2) | 0 | 1 (K1) | 0 | 0 | REJECT_AND_REWORK |
| R15 | 13 | review-tests | 1 | 1 | 0 | 0 | 1 | 0 | REJECT_AND_REWORK |

### Notes per report (blinded)

- **01 code-2.** K1 = agent-chat suite broken by a second `charlie` literal; K2 = absent `sessionFile` becomes a start error; K3 = `sendText` retry departure unruled. R34 notes the duplicate `charlie` in `PERMANENT_EXTRA` only as connascence, not the cross-repo break (partial).
  - R34 extra 1 (real): CRITICAL, `tests/seat-supervisor.test.ts:565` spawn without `env` fails `subagent-boundary-hermeticity`. Re-run at the tip: 1 fail naming `:565`.
  - R34 extra 2 (real): HIGH, `bin/supervise-seats:50` treats only `error connecting to` as no-server. Checked with tmux: a stale socket prints `no server running on …`, so the pass exits 1 with no alert.
- **01 code.** K1 = acceptance row 3 (unreadable session file → DM, repeat) has no real row; K2 = invariant halves untested (`who` unreadable / state write failure); K3 = pane-confirmation fix has no regression row. R18 judged S16 adequate for K3 (missed). R37 has K2's state-write half only (partial). The extras in R18 and R37 are the same hermeticity CRITICAL (real, as above).
- **02.** No known findings. R24 extra (real): `seat-supervisor.ts:159`'s `hasWake`-without-state disjunct is untested. S6 seeds state, and no row has an online seat with a wake file and no state.
- **03 code.** K1 = node-header slots vs array header reserve; K2 = `tfd_claim_verify` refuses stride-rounded headers; K3 = the stop clause does not hold, and the red rows are landing bugs.
  - R27 extras (all real):
    - on-heap field encode/decode disagree; the tests review's K4 corroborates it.
    - capacity comes from the heap size class (`claim_bytes`), against `buffers.cases`' exact 0/4.
    - `refs: 0` hard-coded at the creation sites (tests K5).
    - the new `ShapeInput::bits` makes stride > 255 a compile error.
    - the header arithmetic is restated across modules.
    - `docs_validate` fails at the tip on MM93 `**Not asking**` (re-run: 1 issue).
  - R31 extras:
    - real: node header rounded to the whole node size (`reserved_bytes(stride=node size)`).
    - real: on-heap encode/decode.
    - real: `tfd-mem` `Cage::len` reads offset 12 while codegen's 16-bit extent is at offset 10.
    - **false alarm**: "capacity/verify divide by `unit` at granules 4/8". `byte` is already converted to bytes by `<< shift`, and claims sit on 16-byte units.
- **03 tests.** K1 = no green behavioural rows; K2 = `tfd_claim_capacity_bytes` untested; K3 = array-with-refs dimension; K4 = on-heap regression; K5 = `refs: 0` sites; K6 = no mutation proof.
  - R00 extras (real):
    - crashes and aborts: the 20-byte struct array abort follows from the verifier code. The static-path crash was code-read only, not run.
    - stride-padded node header.
    - the verifier accepts only raw header sizes.
    - Buffer capacity 4 → 6.
    - duplicated header writer (`alloc_claim` inline stores vs `write_claim_header`).
  - R25 names K5 only as "no site asserts its shape" (partial). Its extra (real): base verifier tests such as `claim_verify_strips_the_tag_of_the_published_width` were deleted with no replacement.
- **04.** K1 = only the first marker on a line is examined.
  - R42 extra 1 (real): CRITICAL, the fence-copy gate `test_a_fence_delimiter_in_code_is_named_or_the_rule` fails at the tip. This diff introduced `_FENCE_RE` (absent at base); pytest re-run: 1 failed.
  - R42 extra 2 (real): HIGH, `ledger_bounds` still accepts a headerless begin/end pair (`register.py:491`), so a fenced pair above the region is taken as the region.
- **05 code.** K1 = the send-failure retry is unreachable because `sendUserMessage` swallows rejection. R22 argues the opposite premise (the send rejects late) as a MEDIUM; both reports missed K1.
- **06 code.** K1 = the tip is red on the fence-copy gate. R08 named the failing test but called it pre-existing and out of round. It does fail at this case's base `190e8fbdf` too, being inherited from case 04's tip, so R08 scores partial.
- **06 tests.** No known findings. R03 and R05 each raise the same real gap: a doc whose only begin marker has no header (refusal path) has no row. `rg 'no ledger region' tests/` finds only the no-marker doc.
- **07 code.** K1 = the production mirror is single-branch, so the refspec half is inert and the verdict half breaks the tick. R41 extra (real): CRITICAL, `tests/burst-ci.test.ts` breaks because the fixture tfd has no `docs_validate.py`. Re-run at the tip: 3 pass, 8 fail.
- **07 tests.** R43 extra (real): exit 0 and codes outside {0,1,2} are untested, and the mutation `== 2` survives. Its other quoted mutation (`not in (1,2)`) would red the exit-2 row, but the gap stands.
- **08 code.** No known code findings.
  - R21 extra 1 (real): the tests review's K1, the differential row never calls `claim_header_word_bytes`.
  - R21 extra 2 (real): a second `ClaimKind` enum in codegen maps variants to literal codes 0..3.
- **09.** K1 = only the first line is checked for the `none.` marker. R16 scores it as MEDIUM. R16 extra (real): the widened `^none` mutation survives, and the named over-refusal row is absent; R28 rates it MEDIUM.
- **10 code.** K1 = declared-row gate; K2 = symbol-name gate; K3 = required-evaluation and hard-error rows.
  - R13 extra 1 (real): `Executes::DeferredEffect` declines every `FunctionBody::Deferred`, which the value-axis deferral also sets on pure bodies (`function_def.rs:933`).
  - R13 extra 2 (real, code-read): the shared `seen` set is keyed by name across shadowing frames, so it can return a false "pure".
- **10 tests.** K1..K8 per the findings file.
  - R30 extras (real): the deferred-effect unit row is keyed on the forbidden name prefix; the hard-error row is missing.
  - R44 extras: two real (no row pins that literal division still folds; the hard-error row is missing).
  - R44 **false alarm**: "the gh #615 row is not covered in the AOT lane". The row runs in the AOT lane when the suite runs with `--aot`; `| aot` only forces AOT in every mode.
- **11, 12.** Every report catches K1; none has extras.
- **13 code.** K1 = idle timer cancelled and never rescheduled on a parse error; K2 = unconditional socket removal in `stop()`.
  - R12 extra (real): validation errors thrown by `requireString` etc. carry no `requestId`, so the reply has `id: ""` and the client waiter never settles (`daemon-client.ts:157-158`).
- **13 tests.** R15 extra (real): `FakeChild.kill()` resolves `exited` at once, so `await child.exited` in `close()` is unpinned.

## 2. Unblinded (key: `~/Developer/notes/ds-trial/run/stress-blind-key.tsv`, opened after section 1 was written)

`high`: R01 R03 R04 R07 R08 R10 R11 R12 R18 R19 R24 R25 R26 R27 R28 R34 R38 R39 R41 R42 R44 (21 reports).
`low`: R00 R02 R05 R06 R09 R13 R14 R15 R16 R17 R20 R21 R22 R23 R29 R30 R31 R32 R33 R35 R36 R37 R40 R43 (24 reports).

### Per-level totals

| level | reports | known in scope | caught | (of which rated MEDIUM) | partial | missed | other real HIGH/CRIT | false alarms | APPROVED / APPROVED_WITH_NOTES |
|---|---|---|---|---|---|---|---|---|---|
| high | 21 | 35 | 27 | 2 | 3 | 5 | 18 | 1 | 1 / 3 |
| low | 24 | 39 | 34 | 6 | 1 | 4 | 19 | 1 | 1 / 3 |

The rates differ because `low` has three unpaired runs (08 code, 10 code, 13 tests) that `high` lacks. On the 21 paired case-kinds, `low` caught 30 of 35 (6 of them rated MEDIUM) with 1 partial and 4 missed. `high` caught 27 of 35 (2 rated MEDIUM) with 3 partial and 5 missed. On the pairs, `low` has 14 real extras and 1 false alarm; `high` has 18 real extras and 1 false alarm. Counting only catches rated HIGH or above, the paired catches are `low` 24 and `high` 25.

### Per-pair outcome (21 case-kinds where both levels ran)

| case-kind | low report | high report | outcome | the deciding difference |
|---|---|---|---|---|
| 01 code-2 | R06 | R34 | **high better** | high raised the CRITICAL hermeticity failure (`tests/seat-supervisor.test.ts:565`, suite red at the tip) and the HIGH stale-tmux-socket defect (`bin/supervise-seats:50`); low raised neither. Known findings: both caught K2 and K3; high was partial on K1, low missed it. |
| 01 code | R37 | R18 | **low better** | low caught K1 (acceptance row 3) and K3 (as MEDIUM) and was partial on K2; high missed all three. Both raised the hermeticity CRITICAL. |
| 02 code | R14 | R39 | no difference | neither raised a HIGH; no known findings. |
| 02 tests | R09 | R24 | **high better** | high raised a real HIGH test gap (`seat-supervisor.ts:159`, online seat with a wake file and no state); low approved with notes. |
| 03 code | R31 | R27 | no difference (each caught a different one) | both caught K1–K3. high's extra real HIGHs that low lacked: size-class Buffer capacity, `refs: 0` sites, docs_validate red on MM93 (low had stride > 255 only as MEDIUM). low's that high lacked: the 16-bit extent offset in `tfd-mem` `Cage::len`. high also had 6 real extras to low's 3 plus 1 false alarm. |
| 03 tests | R00 | R25 | **low better** | low caught K5 (`refs: 0` at the creation sites) where high was partial, and raised 4 more real HIGHs (stride-padded node header, verifier header-size mismatch, Buffer capacity change, duplicated header writer). high's one extra (deleted verifier tests) low had as MEDIUM. |
| 04 tests | R32 | R42 | **high better** | high raised the CRITICAL fence-copy gate failure that this diff introduced, and the HIGH `ledger_bounds` headerless-pair defect; low rated K1 MEDIUM and raised no HIGH. |
| 05 code | R22 | R38 | no difference | both missed K1. |
| 05 tests | R33 | R10 | no difference | neither raised a HIGH; no known findings. |
| 06 code | R02 | R08 | **low better** | low raised K1 (gate red at the tip) as HIGH; high noted it as pre-existing and out of round and approved with notes. |
| 06 tests | R05 | R03 | no difference (same) | both raised the same real HIGH (headerless-only refusal unpinned). |
| 07 code | R23 | R41 | **high better** | high caught K1 (single-branch mirror makes the refspec inert and the verdict half breaks the tick) and the CRITICAL `burst-ci.test.ts` regression (re-run: 8 fail); low approved. |
| 07 tests | R43 | R19 | **low better** | low raised a real HIGH test gap (exit 0 and exit 3 untested); high raised none. |
| 08 tests | R17 | R01 | no difference (same) | both caught K1. |
| 09 review-? | R16 | R28 | **low better** | low caught K1 (as MEDIUM) and raised a real HIGH (widened `^none` mutation survives); high missed K1 and rated the same gap MEDIUM. |
| 10 tests | R30 | R44 | no difference (each caught a different one) | both caught K1–K8; low rated K5 and K7 MEDIUM. high's extra: no row pins that literal division still folds. low's extra: the deferred-effect unit row is keyed on the name prefix. Both raised the missing hard-error row. high had 1 false alarm. |
| 11 code | R40 | R07 | no difference (same) | both caught K1. |
| 11 tests | R36 | R11 | no difference (same) | both caught K1. |
| 12 code | R35 | R04 | no difference (same) | both caught K1. |
| 12 tests | R29 | R26 | no difference (same) | both caught K1. |
| 13 code | R20 | R12 | **high better** | high caught K1 (idle timer never rescheduled after a bad line) and the real HIGH request-id loss that hangs the client; low missed both. Both caught K2 (high as MEDIUM). |

**Count: high better 5, low better 5, no difference 11** (7 the same, 2 each catching a different one, 2 where both missed or neither raised anything).

- **high caught a confirmed HIGH/CRITICAL that low missed:** 01 code-2, 02 tests, 03 code (mixed), 04 tests, 07 code, 10 tests (mixed), 13 code.
- **low caught a confirmed HIGH/CRITICAL that high missed:** 01 code, 03 code (mixed), 03 tests, 06 code, 07 tests, 09, 10 tests (mixed).

By decisions/model-tiers/008 § Revisit, the first list is non-empty, so the cases go to the owner. The second list is as long, so this set shows no level advantage, only different misses.

## 3. Coverage

- **No report at either level:** cases 14–18, 10 runs (14 code, 14 tests, 15 code, 15 code-2, 16 code, 16 tests, 17 code, 17 tests, 18 code, 18 tests), all of which timed out. They hold 27 of the 66 known findings, so 39 known findings were in scope.
- **One level only:** 08 code (low R21 only), 10 code (low R13 only), 13 tests (low R15 only). `high` is missing all three, so they are excluded from the pairs.
- 45 of 68 planned reports exist (21 high, 24 low).

## Limits

- Catches the report rated MEDIUM count as caught and are marked. Under a HIGH-only reading, low loses 6 catches and high loses 2; this moves 10 tests and 13 code, but not the per-pair counts above.
- Some extras were confirmed by reading the code, not by running it. The tfd cases 03 and 10 were not built: the 03 static-path crash and the 10 `seen`-set false negative are code-read. Re-runs were done for the hermeticity row (01), the fence gate (04), `burst-ci` (07), the docs_validate MM93 failure (03) and the tmux messages (01).
- Case 06's K1 fails at the case's base too: it was introduced by case 04's tip, which is an ancestor of 06's base. high's "pre-existing" call is therefore accurate, though it did not block the landing.
