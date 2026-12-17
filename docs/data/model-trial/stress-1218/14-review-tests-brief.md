Round-3 bounded re-review of WO-2026-004 test coverage. Read the work order in full at `work-orders/WO-2026-004-replan-core-activation-store.md` (unchanged from e890e17); its behavior matrix and verification criteria are the authority. This is a re-review after both round-2 reviewers rejected at tip a57d464; do not restart the loop. Round-2 test log: /tmp/pi-subagent-subagent-a4694377-c636-496d-aae7-d2f1e0b2c084.log (HIGH gaps: fork non-transplant test asserted parent progress/starts survive; branch ancestry crash marker/unavailable/true abandonment/trim twice+resume; commitment rewrite-after-restart and late-chunk invalidation/redaction; pointer-change retry bound; cleanup-debt/foreign-owner/stale-A rows; medium follow-ups). Round-2 code log: /tmp/pi-subagent-subagent-2fcbbe16-acfb-4a8e-b0e3-5c7ca9fa7727.log. Work in the current checkout, read-only; do not edit source or tests. Review diff `git diff e890e17..7ae2869` (what will land). Report a fresh verdict APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with concrete file:line findings; reject if a round-2 HIGH row remains uncovered or a new HIGH gap appears.

Draft completion report (full text at ~/Developer/notes/WO-2026-004-round3/draft-report.md): rows now added/repaired include private switch with empty/subset derived and denied turn omitted from derived; post-edit plain re-sync and wrong explicit tag; malformed sourceEntries; stale housekeeping fence; partial derived sibling preservation; dash-id roundtrip/resolution; rejectRecord stale and owner/range tombstone; op-id reuse under fresh base; windowTurns continuity; context-label invariance; two-session private isolation/foreign-private; stale A response after switching to B; independent A/B id reuse; higher orphan; prune list and remove cleanup debt; forgotten-denied reload; branch crash marker, two trim segments+resume, abandonment, applyForkState rejection of parent state, repeat backfill determinism, denial stickiness across edit, redactionRevision.

Files changed in round-3 commits: src/branch.ts, src/exclusions.ts, src/spans.ts, src/store.ts, src/types.ts, tests/branch.test.ts, tests/exclusions.test.ts, tests/spans.test.ts, tests/store.test.ts. No docs/bench/daemon/extension changes.

Exact verification commands and complete output at tip 7ae2869:
$ bun test
bun test v1.4.5 (a7733435c)

 188 pass
 0 fail
 803 expect() calls
Ran 188 tests across 12 files. [691.00ms]
test-exit:0
$ bun run typecheck
$ tsc --noEmit
typecheck-exit:0
Git state at run time: HEAD 7ae28694156c7c589eeefd6b2f51cee310a9809c, `git status --porcelain` = `?? node_modules` only, no other dirty tracked files. Prohibition greps clean in src/; diff e890e17..HEAD confined to src/ and tests/.

Project-context digest:
- Tests drive exported core APIs and real injected StoreFs/fake embedder paths, not private helpers — docs/design/architecture.md:172, src/store.ts:459.
- Publish cuts, pointer pinning and recovery matrix are specified at docs/design/architecture.md:78, docs/design/memory.md:85.
- Fork non-transplant and one-producer rule at docs/design/architecture.md:129.
- Source commitment normalization and stale-id rejection at docs/design/architecture.md:127.
- Privacy denial table/materialization at docs/design/architecture.md:70.
- Failure policy: missing/corrupt input throws by name, no defaults — docs/design/architecture.md:164.

Assumptions: fresh store revision 0; authoritative record provenance for ambiguous ids; no deviations, no owner question, no outstanding issues.