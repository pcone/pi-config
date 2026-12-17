---
title: "Burst boxes: incremental compile on a new tfd commit"
by: rokusho
gates: burst CI's per-run cost and the image rebuild cadence (work-orders/WO-burst-ci.md stage 1)
date: 2026-12-17
---

# Burst boxes: incremental compile on a new tfd commit (2026-12)

## Expect

No deciding result was written before the data was taken, so this page is exploratory (`docs/design/experiments.md`): its verdicts are leads. The question was how much of a queue run is the compile of a commit the image's build cache does not hold, and whether that grows as the image ages.

## Data

- Source: the queue runs' logs, one per tfd commit run on a burst box (`run-<sha>-queue-*/suite.log` and `burst.log`), 2026-12-15 to 2026-12-17.
- n = 68 runs with a compile; 4 runs had no complete log and are excluded. A rerun on a commit the box had already built (under 5 s) is skipped.
- Machine: OVH c3-32-flex (16 vCPU), every run on image `tfd-burst-20261214`. That image was never rebuilt in the window, so its cache was one to three days behind each commit.

## Method

```
python3 -I docs/data/burst_compile_times.py ~/Developer/notes/burst
```

The compile time is the first cargo `Finished` line in the suite log. The suite wall time is the run's `wall=` line, compile included.

## Result

| measure | median | p10 | p90 | max |
|---|---|---|---|---|
| incremental compile (s) | 46.0 | 40.9 | 61.0 | 74.0 |
| suite wall, compile included (s) | 202 | | 277 | 317 |

On a matching cache the suite took 108 s on the same flavor (`work-orders/WO-burst-ci.md` § Measured). The compile is about a quarter of a queue run's wall time, and stayed under 75 s with a cache up to three days old.

## Limits

- The compile time comes from one cargo line. A later build step in the run (the Python suites' own builds) is counted in the suite wall time, not the compile time.
- Image age and the size of each commit's change are not separated. The window holds one image, so a daily rebuild was never tried against it.
- Wall time varies with what each commit's tests do, so the 108 s and 202 s figures are not a controlled pair.

## Verdicts

- inconclusive: rebuilding the image daily for its build cache. A three-day-old cache kept the compile at a 46 s median, about A$0.01 a run at c3-32-flex rates. Revisit: when the compile's p90 passes 120 s, or the image ages past a week.
