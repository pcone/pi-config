Round 2 test review of WO-jobs-extension (pi-config). This is a bare brief: the order and the diff are the record; do not take my account of the code as evidence.

(a) Work order, authoritative and verbatim at `work-orders/WO-jobs-extension.md` — read the whole file, including §5's Amendment 2026-12-14, the Behaviour and failure matrix (R1–R13), Prohibitions, Verification Criteria and Structural Risks. It is a `review_policy: required` order, invariant_exhaustiveness: implicit. The spec order it implements is `work-orders/WO-pi-background-jobs.md`.
(g) Review the WHOLE diff `git diff b47ca5e..HEAD` at this cwd (9 files), including every commit that lands. Tip: 9a80c53b16d4207654a1d50bfce1666d21127143, working tree clean at the run below. Do not exclude a commit or call a step behaviour-preserving by assertion; read the diff.
(c) Files changed: README.md, docs/design/background-jobs.md, docs/design/checkout-reaper.md, docs/investigations/structure-trend.md, extensions/jobs.ts, extensions/lib/checkout-reaper.ts, extensions/lib/jobs.ts, extensions/subagent-async/reap-pass.ts, tests/background-jobs.test.ts.
(d) Full green run at that tip and dirty state (`git status --porcelain` empty), exact command and output:
$ HEAVY_SLOT_HELD=1 bun test tests/background-jobs.test.ts tests/reap-pass.test.ts tests/checkout-reaper.test.ts tests/no-raw-console.test.ts
bun test v1.4.5 (a7733435c)

 101 pass
 0 fail
 417 expect() calls
Ran 101 tests across 4 files. [27.62s]
(exit 0). Earlier at commit ae944e9 with only extensions/jobs.ts modified: `HEAVY_SLOT_HELD=1 bun test tests/background-jobs.test.ts` → 32 pass / 0 fail / 173 expect() calls / 3.15s. Mutation probes, each row alone, mutation applied then restored:
- R2b: deleted the `!fs.existsSync(cmd)` conjunct in `reportFinishedJobs` (`extensions/lib/jobs.ts:246`); `HEAVY_SLOT_HELD=1 bun test tests/background-jobs.test.ts -t R2b` → 0 pass / 1 fail: `jobs: job a-orphan has no cmd`.
- R9b: deleted `fs.rmSync(dir, {recursive:true, force:true})` from `startJob`'s catch (`extensions/lib/jobs.ts:126`); same filter for R9b → 0 pass / 1 fail: `Expected: false Received: true` at the no-job-dir assertion.
(e) Project-context digest:
- Convention: each acceptance row's mutation must red it alone; `A test pins a behaviour only if it fails without it` — `work-orders/WO-jobs-extension.md` Verification Criteria / Behaviour and failure matrix; `APPEND_SYSTEM.md` § Testing.
- Invariant: tests drive registered tool `execute` and the lib's public functions, not internals — `work-orders/WO-jobs-extension.md` Structural Risks.
- Invariant: no real model calls, temp home through `_testSetJobsHome`/`_testSetReaperHome`, teardown kills long pids — `tests/background-jobs.test.ts:1-60`.
- Error-handling pattern: marker written before send, removed on failure, so the tick retries — `extensions/lib/jobs.ts:233`; `docs/design/background-jobs.md:39`.
(f) Assumptions: none beyond the order. Deviations from spec: none. Issues encountered: `node_modules` absent, installed with `bash bin/setup`; no build failure. Round-1 context: review-tests returned REJECT_AND_REWORK; its findings were met (census corrected to 32 rows, W4/W5/R2b/R9b added, R2b/R9b mutations run red alone). review-code's MEDIUM (no-session-id fallback) is gone from the diff; its two LOWs stand as accepted notes unless you say otherwise.
The round's question: does the landing now converge? Return APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with any unpinned branch named and the program or mutation you tried. Do not judge whether a departure is justified; report it as a departure.