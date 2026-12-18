---
title: "Bun suite profile, 2026-12-14"
by: mira
gates: test-speed baseline (WO-experiment-retro row 12)
---

# Bun suite profile, 2026-12-14

## Expect

Exploratory. Rank test files by elapsed time and peak resident memory. The run set no adoption threshold.

## Data

Bun 1.4.5 (a7733435c). The full agent-chat run covered 108 files. The [per-file capture](../data/bun-2026-12-14.tsv) ends after 39 agent-chat files. Each line gives repo and file, seconds, peak KiB and exit status. The capture does not identify the repo commits, host or competing load.

## Method

The collection script lives in tfd at `79c701ed1:scripts/test_speed/profile-bun.sh`. It runs each repo's suite with JUnit output, then times individual files with GNU time. It unsets `LIVE_MODEL_TESTS` and directs chat to a nonexistent socket. The original checkouts are unknown, so the full run is not reproducible. To check the captured rows from the pi-config root:

```sh
awk '{s+=$2; if ($3>m) m=$3; bad+=($4!=0)} END {print NR,s,m,bad}' docs/data/bun-2026-12-14.tsv
sort -k2,2nr docs/data/bun-2026-12-14.tsv | head -3
```

## Result

The full run took 395.31 s by Bun's clock (396 s by the wrapper). It exited 1: 1,711 passed, seven skipped and the sweep-due producer count failed.

All 39 separate runs exited 0. They totalled 243.49 s. The slowest captured files were `chatd/asks.test.ts` (41.62 s), `chat-behaviour/claude.test.ts` (24.60 s) and `chatd/extension.test.ts` (22.02 s). The last of these also had the highest peak, 392,280 KiB.

## Limits

The capture has no pi-config rows. It is a prefix in filename order, not a sample of both suites. Per-file times include separate process starts. Their sum is not a suite runtime.

## Verdicts

- inconclusive: ranking both Bun suites by file time or peak memory. Only a partial agent-chat ranking survives. Revisit: a complete run at recorded tips and load.
