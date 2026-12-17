---
title: "billion-context on the pi lanes: source review, not enabled"
by: rokusho
gates: whether the pi model lanes route through the billion-context proxy (not enabled; no lane config changed)
date: 2026-12-17
---

# billion-context on the pi lanes (2026-12)

## Expect

No deciding result was written before the check. It is a source review of the proxy against our compaction, cache and pacing code, so its verdict is a lead. Nothing was installed, enabled or run.

## Data

- Source: npm `billion-context@0.1.219` (published 2026-12-06), read in full for the paths cited; the GitHub repository `ranxianglei/billion-context` (README, docs, open issues); pi-config's compaction, checkpoint and spend-pace code as of 2026-12-12 (its sha was not recorded).
- Window: 2026-12-12. n = 0 runs.
- Prices: `opencode-go/deepseek-v4.1-flash` at input $0.15, output $0.60, cache read $0.003 per million tokens (the proxy's registry snapshot, same as the benchmark).

## Method

No command reproduces this check. It read the npm tarball and the GitHub repository, and the code cites in Result are to those versions. Re-running it means reading them again.

## Result

- **It owns compaction.** The pi plugin cancels pi's threshold and overflow compaction when the proxy owns the session (`ownsCompaction`, in the tarball's `dist/chunks/bili-7B4Q5ZGR.js`). That bypasses `extensions/compaction-model.ts`, the 200k seat threshold (`decisions/checkpoint/007-seat-threshold-200k.md`) and `extensions/session-trim.ts`. Two designs would own one history.
- **Cache misses cost more than the fold saves.** A 150k-token turn costs $0.00045 on a cache hit and $0.0225 on a miss, 50 times more. Upstream issue #8330 (open, 2026-12-05) reports that each fold saves about 5K tokens and rewrites 110–150K cached tokens on the next one or two requests. At list prices the 5K saving is about $0.000015 per cached turn.
- **Pacing may be bypassed.** The spend ledger records four sources (`docs/design/spend-pace.md:10-15`). The proxy makes its own summary calls. Inferred from the code, not run: those calls are not pi messages, so the ledger would miss them and the `opencode-go` hold may not reach them.
- **Our provider is not in its default host list.** `opencode.ai` is absent from `_HOST_SUFFIXES`, so requests forward unchanged unless `providers` is set. `deepseek-v4.1-flash` is in `DEFAULT_BENEFIT_MODELS`.
- **Maturity.** Created 2026-08-05; 11,899 npm versions and near-daily releases; the README calls it early, with real-model integration testing as the next milestone; 1,927 open issues. It installs updates in place, staggered 15 min to 48 h, and in plugin mode it wraps `fetch` beside `extensions/request-log.ts`.
- **Other open issues.** #5722: `/acp` stops pi's idle cache warming, which our `cacheTtlMs` and spend-pace `cache_warm` depend on. #5647: unpriced models, so its savings figures are unreliable here. #2529 (security): project ACP config must be gated on project trust.
- **The author's benchmark** (`benchmarks/third-party-1500/README.md`) reports ContextBench F1 0.3097 against 0.2928 for full context, and LongMemEval-S 79.20% against 83.20%, at -71% cost. It was written by the author. Treat it as a claim to reproduce.
- **Our threshold already prices the trade.** `decisions/checkpoint/007-seat-threshold-200k.md` priced a 150k threshold at -30% tokens, +59 compactions, and a tool-error rate of 3.4% after a compaction against 1.8%. The proxy's pitch is lower context without that cost; that is its only value here, and it is untested.

## Limits

- Our lanes' real cache hit rate and $ per turn are in the spend ledger and were not read.
- Nothing ran through `opencode-go`. `bili pin` and `unpin` semantics are unverified, and whether `pin` covers the pi plugin is unknown.
- The tarball and repository reads are not saved in the repo. The cites are to 0.1.219 as read on 2026-12-12.
- The pacing point is inferred from the code.

## Verdicts

- rejected: billion-context as the context proxy on any pi lane. It would take over compaction, which pi already runs (`compaction-model.ts`, the 200k threshold), and at list prices the saving does not cover the cache misses folds cause (#8330). Revisit: a one-lane trial once #8330 and #5722 are answered or shown not to apply, with a pinned version and auto-update off, measured for a week in the spend ledger against a control. Stop the trial if its cache hit rate falls below the control's.
