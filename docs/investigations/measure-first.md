# Measure-first register

The owner's asks for data before an action, one row each (APPEND_ORCHESTRATE § Who rules). The order or doc linked from a row holds the detail; this table holds only what makes a forgotten row visible: the decision it gates, who carries it and when it is due. A closed row moves to the closed table with its outcome.

A daily nudge to the carrier of each open row past due is carried by pi-config `work-orders/WO-measure-first-nudge.md`; until it lands, rokusho reads this table at each standup.

Each row states the result that decides it (`Decide`), before the data is taken; a row closes with a link to the landed experiment page (`docs/design/experiments.md`; owner 2026-12-15). Rows written before that rule gain their `Decide` from their carrier.

## Open

| Data | Gates | Carrier | Due | Where |
|---|---|---|---|---|
| Jerry's tool-call baseline, then one day on `apply_patch` and the trimmed tool set | Whether Jerry keeps the trimmed set | rokusho | 2026-12-18 | pi-config `work-orders/WO-astra-tooling.md` |
| GPT overage after the chat-efficiency changes | Whether those changes cut spend enough | rokusho | the day after Jerry and Mira reload (their pi processes date from 2026-12-13, before the changes) | `~/Developer/notes/gpt-spend/2026-12-14.md` |
| Broadcast wakes per day before and after the 5-minute thread window (before: 7 in 24 h) | Whether the window does its job | rokusho | two days after deploy | agent-chat `work-orders/WO-chat-context-shrink.md` |
| Per-file wall time and peak memory of tfd's Python and Rust tests (quiet burst box) and the bun suites (landing logs) | Which unit-test layers to speed up first (owner 2026-12-14: "the python, bun and rust unit tests have all just happened mostly ad-hoc … I suspect there's low hanging fruit") | rokusho | 2026-12-15 | `~/Developer/notes/test-speed/` |
| Review of test languages, runtimes and runners against that profile | Whether to rework the test stack (owner 2026-12-14: "don't stop short at just measuring tests - also sanity check our choice of languages, runtimes, runners etc - I'm open to reworking things significantly") | rokusho | 2026-12-17 | `~/Developer/notes/test-speed/` |
| Shadow-mode selection miss rate at landing | Relaxing green before push (burst CI stage 2) | charlie | set when stage 3 is dispatched | pi-config `work-orders/WO-burst-ci.md` stage 3 |
| Coverage run overhead; rate of landings touching files the map has never seen | Coverage map rebuild cadence | charlie | set when stage 3 is dispatched | pi-config `work-orders/WO-burst-ci.md` stage 3 |
| Processes each suite starts, by program, with startup+import time and peak memory | Whether tests that use bun or python only as a runner switch to something lighter (owner 2026-12-14: "For the tests where we're using a js runtime or python purely as a runner, consider switching to something lower overhead"; "it was mostly memory I was thinking of") | rokusho | 2026-12-17 | `~/Developer/notes/test-speed/timer-census-2026-12-14.md` § Runtimes |
| Runner overhead per `.cases` row (time outside compiling and running the program) | Whether to rewrite tfd's test runner, and then in Rust rather than C (owner 2026-12-14, chat `$6of0jfalHiezYT8lTl3eBuABgw07FROIeSN4bS1dBmo`: "Agree on all your recommendations", to charlie's "(a) measure runner overhead per row first … I recommend (a), and Rust over C if the numbers justify a rewrite") | charlie | 2026-12-16 | `~/Developer/notes/test-speed/runner-tfd-vs-c.md` |

## Closed

| Data | Outcome | Closed |
|---|---|---|
| OVH billing granularity | Compute bills per second from ACTIVE (1-minute minimum); local disk per started hour per instance. Burst runs go ahead on flex flavors. ([page](ovh-burst-billing-2026-12.md)) | 2026-12-14 |
| Burst flavor size against suite time | c3-32-flex (16 vCPU): 108 s, about A$0.03 a run. ([page](ovh-burst-billing-2026-12.md)) | 2026-12-14 |
| Incremental compile time on a burst box for a new tfd commit | 46 s median (p90 61 s, n=68) on c3-32-flex with a cache up to three days old: about a quarter of a 202 s queue run, A$0.01. Daily image rebuild left open ([page](burst-incremental-compile-2026-12.md)). | 2026-12-17 |
| Rebuild time with and without cargo's incremental cache | Off saves 1.35 GB a tfd worktree and adds about 23 s a rebuild; kept on (owner, `$pFtlwp32brfzRfox3bvA9FzlYGRn_8sLlXZFRP_juIY`) ([page](cargo-incremental-2026-12.md)). | 2026-12-17 |
