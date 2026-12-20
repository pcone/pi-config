# Measure-first register

The owner's asks for data before an action, one row each (APPEND_ORCHESTRATE § Who rules). The order or doc linked from a row holds the detail; this table holds only what makes a forgotten row visible: the decision it gates, who carries it and when it is due. A closed row moves to the closed table with its outcome.

A daily nudge to the carrier of each open row past due is carried by pi-config `work-orders/WO-measure-first-nudge.md`; until it lands, Mira reads this table at each standup.

Each row states the result that decides it (`Decide`), before the data is taken; a row closes with a link to the landed experiment page (`docs/design/experiments.md`; owner 2026-12-15). Rows written before that rule gain their `Decide` from their carrier.

## Open

| Data | Gates | Carrier | Due | Where |
|---|---|---|---|---|
| Review rounds and verdicts of Hy4 implementations against DeepSeek's, from the record gate (owner 2026-12-17: "keep an eye on hy4 quality and consider switching back to DS if we see too many issues") | Whether implementers switch back to DeepSeek V4.1 Flash | mira | 2026-12-24 | `decisions/model-tiers/006-hy4-implements-deepseek-reviews.md` § Revisit |
| Findings of blind Sol and Terra (`medium`) reviews against Astra's, on tfd's certification patch (jerry) and pi-memory's recall-preview patch (addy) (owner 2026-12-20, `$LbEyKVGzGwx2qZu_E__iXh0pP5LvOuDeQihs_IjBfoU`: "do a quick test to see if sol has similar findings to astra when reviewing?"; `$jy8rrKvCUF8oPVSBhON8gXCC156PeanhBdmAfpXcDoc`: "can you do the same test on terra too"). Decide, per model: it stands in for Astra in review if it finds at least 4 of each patch's 5 with no more false alarms; not if 2 or fewer; 3 is inconclusive | Whether Sol or Terra replaces Astra where Astra reviews, and whether to keep the dropped pre-merge review on it | jerry | 2026-12-21 | pi-config `decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md` |
| Recall, wake rate and cost of an attention filter replayed over 1–2 weeks of chat (owner 2026-12-19, `$EWJzoeMrO_QRFs4G7EYT96TJOyZSVbUb-by6xq9Whsg`: "Worth doing some research though"; replay approved by 👍 on `$sOJCm0tA7oCpQISPN7wWiORIj7-EKWStWRMTTm-3cf0`) | Whether a cheap filter or a memory match wakes sessions for messages that name nobody | mira | 2026-12-26 (first data check) | agent-chat `docs/investigations/attention-filter.md` § Deciding result |
| Jerry's tool-call baseline, then one day on `apply_patch` and the trimmed tool set | Whether Jerry keeps the trimmed set | mira | 2026-12-19 21:00 UTC | pi-config `work-orders/WO-astra-tooling.md` |
| GPT overage after the chat-efficiency changes | Whether those changes cut spend enough | mira | 2026-12-19 after both reloads | [Ledger coverage and backfill gate](openai-ledger-gap-2026-12.md) |
| Shadow-mode selection miss rate at landing | Relaxing green before push (burst CI stage 2) | charlie | set when stage 3 is dispatched | pi-config `work-orders/WO-burst-ci.md` stage 3 |
| Coverage run overhead; rate of landings touching files the map has never seen | Coverage map rebuild cadence | charlie | set when stage 3 is dispatched | pi-config `work-orders/WO-burst-ci.md` stage 3 |
| Runner overhead per `.cases` row (time outside compiling and running the program) | Whether to rewrite tfd's test runner, and then in Rust rather than C (owner 2026-12-14, chat `$6of0jfalHiezYT8lTl3eBuABgw07FROIeSN4bS1dBmo`: "Agree on all your recommendations", to charlie's "(a) measure runner overhead per row first … I recommend (a), and Rust over C if the numbers justify a rewrite") | charlie | 2026-12-16 | `~/Developer/notes/test-speed/runner-tfd-vs-c.md` |
| Retrieval quality of bge-small against larger, best-practice embedding models and a re-ranker, on direct and indirect (meaning-based, e.g. troubleshooting) probes, with time per prompt (owner 2026-12-20, pi-memory chat thread `$A_V-t-RfDly51HZV6pVdiX2mHfYebri1TDwFaIC0vO8`: "worth sanity checking the embedding model we're using against one that's slower but considered to be high quality/best practice, and whether parameter count is important for connections that are more meaning based") | Which embedder (and whether a re-ranker) pi-memory v1 calibrates on. Decide: keep bge-small unless a candidate raises the working-set indirect-probe injected-target rate by 0.10 or more within the recall time budget | addy | 2026-12-23 | pi-memory `work-orders/WO-2026-016-retrieval-quality-harness.md` § Follow-up |

## Closed

| Data | Outcome | Closed |
|---|---|---|
| Broadcast wakes under a 5-minute window | Inconclusive. The owner removed the window before the follow-up. See agent-chat `docs/investigations/thread-broadcast-wakes-2026-12.md` and `docs/design/chat.md` § Group discussion, arm 8 (`93403c6`, `fd6855d`). | 2026-12-19 |
| OVH billing granularity | Compute bills per second from ACTIVE (1-minute minimum); local disk per started hour per instance. Burst runs go ahead on flex flavors. ([page](ovh-burst-billing-2026-12.md)) | 2026-12-14 |
| Burst flavor size against suite time | c3-32-flex (16 vCPU): 108 s, about A$0.03 a run. ([page](ovh-burst-billing-2026-12.md)) | 2026-12-14 |
| Incremental compile time on a burst box for a new tfd commit | 46 s median (p90 61 s, n=68) on c3-32-flex with a cache up to three days old: about a quarter of a 202 s queue run, A$0.01. Daily image rebuild left open ([page](burst-incremental-compile-2026-12.md)). | 2026-12-17 |
| Rebuild time with and without cargo's incremental cache | Off saves 1.35 GB a tfd worktree and adds about 23 s a rebuild; kept on (owner, `$pFtlwp32brfzRfox3bvA9FzlYGRn_8sLlXZFRP_juIY`) ([page](cargo-incremental-2026-12.md)). | 2026-12-17 |
| Per-file wall time and peak memory of tfd's Python and Rust tests (quiet burst box) and the bun suites (landing logs) | Slowest layers: Python tooling tests (315 s serial, one file 173 s) and `codegen`'s Rust rows; leads in tfd `docs/investigations/test-speed-2026-12.md` (6ec16c9a2). The speed-up work rides WO-burst-ci stage 4 (charlie). [Bun profile](bun-profile-2026-12.md): 39 agent-chat files; no pi-config rows. | 2026-12-17 |
| Review of test languages, runtimes and runners against that profile | pytest/xdist rejected; tfd runner deferred until tfd can host it, C or Rust undecided until runner overhead is measured; leads in tfd `docs/investigations/test-speed-2026-12.md` (6ec16c9a2). | 2026-12-17 |
| Processes each suite starts, by program, with startup+import time and peak memory | A bare `python3` start is 19 ms and 10 MB: the cost is concurrent interpreters, so a lighter runtime is rejected and the one-process driver carries it; tfd `docs/investigations/test-speed-2026-12.md` (6ec16c9a2). | 2026-12-17 |
