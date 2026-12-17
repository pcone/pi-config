You are the read-only `review-tests` reviewer for a rework of gh #744. Return APPROVED, APPROVED_WITH_NOTES, or REJECT_AND_REWORK with findings (severity, file:line, evidence). Do not edit anything. Inspect the diff yourself with `git diff 190e8fbdf..bfbd3667a` from the worktree root; the worktree is clean at tip bfbd3667a.

## Work order (quoted verbatim from the opening user message)

Rework **gh #744** at branch `bug-triage/744-ledger-splice` tip `190e8fbdf` (keep the branch, continue on it, worktree provided). Both reviewers rejected it (`review-code` HIGH + MEDIUMs, `review-tests` MEDIUM). Their findings, which are your spec:

1. **HIGH — `scripts/register.py:476-499`: delete the `elif lines[header] == LEDGER_END: return begin, header` arm.** A region is the begin marker then, on the next non-blank line, a line starting the ledger header prefix; anything else `continue`s, and a doc whose only begin marker has no header returns `None`, so the three writers raise `no ledger region between …`. Why it is not a style point: the reviewer's probe showed a *fenced* prose example of begin/end on adjacent lines reading as the region, so `register.py ledger --write` spliced the whole ledger into the quotation (`298 0` added) — gh #744's exact bug class, still reachable. Update the docstring: it currently cites a test fixture as the state's authority, which is not one.
2. **Give the shared fixtures a real header**: `tests/review_fixtures.py:174` and `tests/test_docs_validate.py:_register_doc`'s default `ledger`. `tests/test_register.py:329` and `tests/test_dead_cites.py:1371` already do it.
3. **Add the row behind that probe**: a doc whose prose shows begin/end inside a closed fence above the real region, then `register.write_doc` and `write_landing`; assert the rewrite lands in the real region and the fence is byte-identical. Show it red at `190e8fbdf` before your change.
4. **`scripts/docs_validate.py:273`: accept `~~~` fences** as well as backticks (`^ {0,3}(`{3,}|~{3,})(.*)$`, remembering which character opened it for the closer), and either handle a 4-space indented code block or state in the comment that only fenced quotations are exempt — with a row for whichever you choose. A legitimate `~~~` quotation is flagged today.
5. **`work-orders/WO-2026-375-annotate-call-with-typed-callee-split.md:145`**: append a superseded note to that bullet — the seal writes the landing's block (RP24), a hand splice at any `<!-- ledger: end -->` literal is the gh #744 trap, and `scripts/register.py` now splices only at the region's own terminator. That sentence trained the sealer who caused this.
6. Optional and mechanical: derive the guard's marker prefix from `growth_strikes` rather than re-spelling it; drop `stray_growth_marker_findings`'s unused `paths` parameter; make the finding text name the exemption and the remedy like its neighbours do.

Then prove it: each new or changed row's mutation → red at the old tree → green at yours; `python3 -m pytest tests/test_docs_validate.py tests/test_register.py tests/test_growth_strikes.py tests/test_dead_cites.py -q`; the real damaged file (`git show 6ed0088ec:docs/investigations/structure-trend.md`) still exits 1 naming line 283, and the repaired tree passes; `python3 scripts/docs_validate.py`, `python3 -m pytest tests/test_wo_record.py -q` (the seal path). Use `~/Developer/pi-config/bin/heavy --` for anything long, keep the commit series honest (one commit per fix), and do not touch anything outside the five files plus the work-order note.

Report: each finding with its fix and its red→green proof, the pytest summaries, the damaged-file run, and any finding you believe is wrong — argued, not silently skipped.

## Draft completion report (implementer's claim)

status: complete. owner_asks: none. invariant_exhaustiveness: implicit. Files modified: `scripts/register.py`, `scripts/docs_validate.py`, `tests/review_fixtures.py`, `tests/test_docs_validate.py`, `tests/test_register.py`, `work-orders/WO-2026-375-annotate-call-with-typed-callee-split.md`.

New/changed rows (all at clean tip bfbd3667a):
- `tests/test_register.py:1687` `test_a_fenced_begin_end_pair_does_not_move_the_ledger_rewrite`: closed fence with begin/end on adjacent lines above the real region; `register.write_doc` must leave the doc byte-identical. At 190e8fbdf with only this test added: failed (`AssertionError: the rewrite used the fenced pair as the region`).
- `tests/test_register.py:1707` `test_a_fenced_begin_end_pair_does_not_become_the_seal_anchor`: `register.write_landing` must put the block between the real region's markers and leave the fenced slice byte-identical. At 190e8fbdf: failed (`assert 35 < 24`).
- `tests/test_docs_validate.py:369` tilde-fence quote: failed at old guard (`1 == 0`), passes now.
- `tests/test_docs_validate.py:391`, `:402` crossed fence characters: green at old guard, fail under a mutation that drops the opener-character check (`2 failed, 178 deselected in 0.56s`), green at tip.
- `tests/test_docs_validate.py:413` four-space indented fence-shaped example: green at old and new guard, fails when the leading-space cap becomes 4 (`1 failed, 179 deselected in 0.23s`). This is the row for the chosen comment option (indented code not exempt).
- `tests/test_docs_validate.py:273` whole-line stray marker: changed to assert the finding names the exemption and remedy; fails against the old finding text, passes now.

Full outputs saved (exact commands, exit codes): `/tmp/gh744-pytest-four.txt` (`python3 -m pytest tests/test_docs_validate.py tests/test_register.py tests/test_growth_strikes.py tests/test_dead_cites.py -q`, exit 0, `398 passed in 164.21s`), `/tmp/gh744-docs-validate.txt` (`python3 scripts/docs_validate.py`, exit 0, ends `All docs valid.`), `/tmp/gh744-pytest-wo.txt` (`python3 -m pytest tests/test_wo_record.py -q`, exit 0, `173 passed in 21.43s`), `/tmp/gh744-exits.txt`. All via `~/Developer/pi-config/bin/heavy -- bash -c '…'` at clean tip bfbd3667a. Damaged file: a scratch clone of 6ed0088ec with the changed validator/register copied in exited 1 with `[GROWTH_MARKER_OUTSIDE_LEDGER] … line 283: …` (plus one unrelated `UNKNOWN_BRANCH` issue from that old commit); the current tree passes.

assumptions_made: four-space indented code is not exempt; marker prefix derived from `growth_strikes.BLOCK_RE.pattern`. deviations_from_spec: none. issues_encountered: first 4-space row used a plain marker line and stayed green under the intended mutation; rewritten as a fence-shaped indented block, after which the mutation turned it red.

## Project-context digest (spot-check citations)

- Convention: one region-bounds reader in `register.py` (`ledger_bounds` → `_ledger_shape`) drives both writers and the validator — `scripts/register.py:476`, `scripts/register.py:504`, `scripts/register.py:912`, `scripts/register.py:950`.
- Convention: the ledger header is generated machine text and identifies the region — `scripts/register.py:93`, `scripts/register.py:554`, `docs/investigations/structure-trend.md:299`.
- Invariant: the seal writes the landing's own block; a landing pays no hand splice — `scripts/wo_record.py:1108`, `docs/investigations/structure-trend.md:884`, `decisions/structure-trend/008-growth-ledger-is-a-table.md`.
- Invariant: a growth block's marker spelling is owned by the block grammar — `scripts/growth_strikes.py:83`.
- Error-handling pattern: validator findings are `(path, kind, message)` tuples appended to `all_issues`; a writer raises `RegisterError` naming the two markers — `scripts/docs_validate.py:332`, `scripts/register.py:912`.
- Test convention: Python rows are `test_*` functions in `tests/test_*.py` run through `pytest_kit` — `tests/pytest_kit.py`.

Build your own dimension matrix from the quoted work order (blind to the implementer's matrix): region parser shapes (header present, headerless, quoted begin/end, quoted terminator), fence shapes (backtick, tilde, crossed, indented), writer surfaces (`write_doc`, `write_landing`, CLI `ledger --write`), and the seal path. Check that each claimed row fails without its fix and that no row is vacuous. Report any departure from the quoted findings as a finding.