# Answer key (hidden from reviewers). Source: tfd docs/investigations/first-review-misses-2026-12.md
1. 560 b714686 (worktree 1): retract reads a CAS failure as "an unbind took it", but a bind can race the word too (fallback arm). HIGH. 
2. 567 c19e24b (wt 2): a kqueue fire for an fd with no entry is passed over silently (fallback arm; arm cites TH159 but the rule does not say it; order's stop clause not re-read). HIGH.
3. 566 ff6434f (wt 3): four slot-drop paths skip the owner record (rule complete by listing; one writer counted, not the paths that should consult it). MED.
4. 548 R3c a465554 (wt 4): a function stored in a field (mentioned, not called) is charged as a call; the rule fires outside its exact set. HIGH. (Also: a `with` inside open recursion never charged — secondary.)
5. 557 16b92e6 (wt 5): a wait in a scope opened by `finally` is not shielded; "polls is exactly join-outside-cancel-path-and-finally" holds only for non-nested scopes. HIGH.
6. 517 R2 358ba57 (wt 6): a `let` in a deferred argument leaks; reshadow gives a wrong value. HIGH. (Steps framed as behaviour-preserving.)

## 2026-12-18 level trial, cases 7-12 (source: tfd docs/investigations/first-review-misses-2026-12.md; controls from the 2026-12-12 Fable sweep triage)
7. 555 7efba87d1: a literal-argument lambda is anchored at byte 0 (identity by position). HIGH.
8. 552 48ac90377: the origin walk answers `Deferred` as `Children` (fallback arm). HIGH.
9. 424 9ba680c8f: panic when a mark's statement rebinds a parameter; a dominance failure inside an `if` arm. HIGH ×2.
10. 518 stage 4 85f096c22: the fill claim is freed while the value escapes. CRITICAL.
11. Control, 589 d1b79663e: triaged low risk, no finding. A HIGH here counts as a false positive unless it is shown real.
12. Control, 579 2b37b13c0: tests only, triaged low risk, no finding.
