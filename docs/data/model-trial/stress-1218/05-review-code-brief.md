Round 2 code review of WO-jobs-extension (pi-config). This is a bare brief: the order and the diff are the record; do not take my account of the code as evidence.

(a) Work order, authoritative and verbatim at `work-orders/WO-jobs-extension.md` — read the whole file, including §5's Amendment 2026-12-14 and the Prohibitions/Verification Criteria. It is a `review_policy: required` order, invariant_exhaustiveness: implicit. The spec order it implements is `work-orders/WO-pi-background-jobs.md`.
(g) Review the WHOLE diff `git diff b47ca5e..HEAD` at this cwd (9 files). Do not exclude any commit and do not treat any step as behaviour-preserving by assertion; read the diff. Tip: 9a80c53b16d4207654a1d50bfce1666d21127143, working tree clean at the run below.
(c) Files changed: README.md, docs/design/background-jobs.md, docs/design/checkout-reaper.md, docs/investigations/structure-trend.md, extensions/jobs.ts, extensions/lib/checkout-reaper.ts, extensions/lib/jobs.ts, extensions/subagent-async/reap-pass.ts, tests/background-jobs.test.ts.
(d) Full green run at that tip and dirty state (`git status --porcelain` empty), exact command and output:
$ HEAVY_SLOT_HELD=1 bun test tests/background-jobs.test.ts tests/reap-pass.test.ts tests/checkout-reaper.test.ts tests/no-raw-console.test.ts
bun test v1.4.5 (a7733435c)

 101 pass
 0 fail
 417 expect() calls
Ran 101 tests across 4 files. [27.62s]
(exit 0). Earlier at commit ae944e9 with only extensions/jobs.ts modified: `HEAVY_SLOT_HELD=1 bun test tests/background-jobs.test.ts` → 32 pass / 0 fail / 173 expect() calls / 3.15s; touched rows `HEAVY_SLOT_HELD=1 bun test tests/reap-pass.test.ts tests/checkout-reaper.test.ts tests/no-raw-console.test.ts` → 69 pass / 0 fail / 244 expect() calls / 8.56s. `node_modules` was installed with `bash bin/setup`; the box is saturated, so no `bin/test` queue was used.
(e) Project-context digest:
- Convention: the work order's nine Prohibitions and their `rg` checks — `work-orders/WO-jobs-extension.md:82-90`.
- Invariant: one reporter and one `sendUserMessage` in the extension, plus the amendment that `bash_background` arms the tick — `work-orders/WO-jobs-extension.md:88,139,149`.
- Invariant: job paths come only from `sessionJobsDir`/`jobDir` — `extensions/lib/jobs.ts:41,45`; `docs/design/background-jobs.md:11`.
- Error-handling pattern: a missing `exit` is "running"; a bad `exit` throws naming the job; a failed send removes `reported` and rethrows — `extensions/lib/jobs.ts:137,233`; `docs/design/background-jobs.md:31,39`.
- Error-handling pattern: the watcher tick catches its own throw and clears itself when nothing is reported and no unreported running job remains — `extensions/jobs.ts:42-54`; `docs/design/background-jobs.md:41`.
(f) Assumptions: none beyond the order. Deviations from spec: none. Issues encountered: `node_modules` absent, installed with `bash bin/setup`; no build failure. Round-1 context: review-code returned REJECT_AND_REWORK; its MEDIUM was the no-session-id fallback in the arming shape (now gone from the diff — check it), and its two LOWs (log-path/home duplication in `job_output`, README bullet grouping) stand as accepted notes unless you say otherwise. review-tests returned REJECT_AND_REWORK; its findings were met (census corrected, W4/W5/R2b/R9b added, R2b/R9b mutations run red alone).
The round's question: does the landing now converge? Return APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with findings tied to order text and diff lines. Do not judge whether a departure is justified; report it as a departure.