Re-review gh #744 test coverage at final tip 07805cfb3 in the current worktree. Work order path: /home/agent/Developer/notes/744/work-order.md (full in-session work order and reporter correction, verbatim). Read it first. Read-only; do not edit. This is a fresh spawn because subagent_resume reports the prior session file was not captured.

Round-1 review-tests found: (1) writer-cause report unverified, (2) ledger_bounds header check unpinned, (3) same-line quote boundary and scan roots unexplained/unpinned, (4) whole-line row had REGISTER_TABLE noise, (5) bare marker spelling not matched (low, permitted alternative).

Rework at 07805cfb3:
- tests/test_register.py::test_a_quoted_begin_does_not_move_the_ledger_rewrite (new): whole-line `<!-- ledger: begin -->` quoted above the region; write_doc must be idempotent. Mutation removing the header anchoring at scripts/register.py:489 fails it (/tmp/744-mut-quoted-begin.txt).
- tests/test_docs_validate.py::test_a_wrapped_inline_growth_quote_is_not_exempt (new): a wrapped backtick span is rejected, because gh #744's splice itself used a multi-line span. Mutation accepting multi-line spans fails it (/tmp/744-mut-wrapped.txt).
- tests/test_docs_validate.py::test_a_whole_line_marker_outside_the_region_fails_the_gate now uses a separate fixture doc and asserts exactly one issue with the guard kind. Guard-off mutation fails it (/tmp/744-mut-wholeline2.txt).
- scripts/docs_validate.py:265-270 now states why the scan covers docs/decisions (not work orders) and why only same-line backtick pairs and closed fences are quotes.

Green evidence at final tip: `python3 -m pytest tests/test_docs_validate.py tests/test_register.py tests/test_growth_strikes.py -q` -> 315 passed in 58.09s (/tmp/744-final-pytest-rework.txt); `python3 scripts/docs_validate.py` -> rc=0 (/tmp/744-docs-validate-rework.txt); damaged real doc -> rc=1 line 283 (/tmp/744-damaged-validate.txt), repaired -> rc=0 (/tmp/744-repaired-validate.txt). Heavy slot was saturated by other sessions, so verification used direct commands.

Report-truth evidence for round-1 issue 1: pre-fix `register.write_landing` on ~/Developer/notes/744/pre-corruption.md left :283-300 unchanged; on a copy with the block removed it re-inserted at :575 inside the region (~/Developer/notes/744/no-454-after.md). The splice was a text-level replacement by commit 6ed0088ec (one line replaced at :283); `rg 'LEDGER_END' scripts/` shows only whole-line comparisons, so the final report will name the external splice and describe the writer pins as latent-anchor regressions.

Project context: ledger region is machine output between whole-line markers, identified by its header (scripts/register.py:89, :93, :476); one marker grammar (scripts/growth_strikes.py:83); writers refuse instead of writing (scripts/register.py:910, :940); validator exit contract (scripts/docs_validate.py:5); scratch fixtures (tests/review_fixtures.py:170, :180). Diff: git diff 5d6f90265..07805cfb3.

Judge only the final tip. Are all round-1 issues resolved or explicitly mitigated, and do any remaining findings block landing? Return APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with file:line evidence.