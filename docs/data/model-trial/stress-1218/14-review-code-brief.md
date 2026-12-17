Round-3 bounded re-review of WO-2026-004. Read the work order in full at `work-orders/WO-2026-004-replan-core-activation-store.md` (it is unchanged from e890e17); it is the authority. This is a re-review after both round-2 reviewers rejected at tip a57d464; do not restart the review loop. Round-2 code log: /tmp/pi-subagent-subagent-2fcbbe16-acfb-4a8e-b0e3-5c7ca9fa7727.log (F23 privacy materialization, F24 fork fresh state, F25 post-edit plain re-sync, F26-F33 plus 11 rework instructions). Round-2 test log: /tmp/pi-subagent-subagent-a4694377-c636-496d-aae7-d2f1e0b2c084.log. Work in the current checkout, read-only; do not edit source or tests. Review diff `git diff e890e17..7ae2869` (what will land). Report a fresh verdict APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with concrete file:line findings; if any round-2 HIGH finding remains or a new HIGH appears, reject.

Draft completion report (full text also at ~/Developer/notes/WO-2026-004-round3/draft-report.md):
- F23 fixed: syncSession materializes shareEligible=false on retained records for all keys entering the denial table, including privateSession with empty/subset derived; deniedTurns applies to existing non-derived turns (src/store.ts:620+).
- F24 fixed: applyForkState rejects any non-fresh parent state and foreign fork keys; apply only to a fresh child state (src/branch.ts:197); test updated.
- F25 fixed: omitted derived.sourceRevision accepted when a stored tag exists; explicit mismatches reject (src/store.ts derived loop).
- F26 fixed: validateSessionEntry/validateSessionEntries produce field-named errors for every live turn; sourceCommitment validates (src/types.ts:241, src/branch.ts:92).
- F27 fixed: saveHousekeeping fences against current on-disk generation (src/store.ts:871).
- F28 fixed: only turns gaining a new chunk id replace old ids; unsupplied siblings preserved.
- F29 fixed: chunkIdParts(id, authoritative record owner) and raw-span baseChunkId preserve ids containing '-' (src/spans.ts:68,107,124).
- F30 fixed: rejectRecord reports stale revision; tombstone owner/range check; foreign tombstones rejected by the closed view.
- F31 fixed: inheritedState removed; fork row exercises buildForkState.
- F32 fixed: classifyTurn validates entries before private branch.
- F33 fixed: receipt retry requires current revision == committed resultingRevision plus consistent expectedRevision; op-id reuse under fresh base is distinct.
- Test rows added/repaired for branch ancestry/crash marker/two segments/abandonment, commitment after payload-only op+restart, late-chunk edit, redactionRevision, pointer retry bound, prune list/remove cleanup debt, higher orphan, foreign generation under B, stale A response after switch, independent A/B id reuse, forgotten-denied reload, two-session private isolation, op-id reuse, windowTurns continuity, context-label invariance, store basis mismatch.

Files changed in the round-3 commits (52d0054..7ae2869): src/branch.ts, src/exclusions.ts, src/spans.ts, src/store.ts, src/types.ts, tests/branch.test.ts, tests/exclusions.test.ts, tests/spans.test.ts, tests/store.test.ts. Full landing files: all core src/* and tests/*; no docs/bench/daemon/extension changes.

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
Git state at run time: HEAD 7ae28694156c7c589eeefd6b2f51cee310a9809c, `git status --porcelain` = `?? node_modules` only (untracked symlink used for local tsc, not part of the landing), no other dirty tracked files. Prohibition greps from the work order all empty in src/; `git diff --name-only e890e17..HEAD | grep -Ev '^(src|tests)/'` empty.

Project-context digest:
- Invariant: unedited source has no revision field/suffix; stale plain/tagged ids reject; trim parent relink with identical message is not an edit — docs/design/architecture.md:127, docs/design/memory.md:59.
- Invariant: single persistent denial table; materialized record flags validate equal; switching private denies existing and future turns — docs/design/architecture.md:70, docs/design/memory.md:262.
- Invariant: fork copies only privacy denial and trusted revision; parent evidence/progress/starts/wall/exclusions never transplant; one producer — docs/design/architecture.md:129.
- Invariant: reader pins all three files, retries only on pointer change with bounded count; missing file under unchanged pointer is corruption — docs/design/architecture.md:96, src/store.ts:359.
- Invariant: housekeeping commits at same revision preserving receipt; operation identity is (sessionId, baseRevision, operationId) — docs/design/architecture.md:100, src/store.ts:871.
- Error-handling pattern: invalid/corrupt input throws naming the field/id, never a fallback — docs/design/architecture.md:164, src/types.ts:241.
- Source identity/span helpers one module; chunk-id resolution checks owner and revision — docs/design/architecture.md:47, src/spans.ts:68.

Assumptions: fresh store revision is 0 for expectedRevision; a record's own provenance is authoritative when parsing ids whose entry ids contain separators; no owner question arose; deviations_from_spec none; no issues left outstanding. Do not judge whether a departure is justified: report it as a departure with evidence.

- **review_policy**: skip (set by orchestrator on the subagent call — do not spawn reviewers; orchestrator will review the diff directly)