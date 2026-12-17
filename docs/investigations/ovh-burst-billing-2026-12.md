---
title: "Burst boxes: OVH billing granularity and flavor size"
by: rokusho
gates: burst CI's box flavor and billing model (work-orders/WO-burst-ci.md stage 1)
date: 2026-12-17
---

# Burst boxes: OVH billing granularity and flavor size (2026-12)

## Expect

No deciding result was written before the runs. The owner's requirement was that the billing granularity be fine enough: "do make absolutely sure the billing granularity is fine enough" (2026-12-14, `work-orders/WO-burst-ci.md` line 9). The flavor choice was made at closure in `docs/investigations/measure-first.md` § Closed (2026-12-14) from the runs below. The flavor verdicts are therefore leads, not a pre-stated rule.

## Data

- Billing: OVH's usage page, read by the owner on 2026-12-14. Compute bills per second from ACTIVE with a 1-minute minimum; local disk bills per started hour per instance.
- Flavor runs: tfd `02bf74474`, image `tfd-burst-20261214`, region SYD1, 2026-12-14, runs between 15:55 and 16:41 on the runner's clock. One run per flavor, except c3-16-flex (two runs). Each run ran tfd's full suite on a fresh box built from the image, whose build cache matched the commit.
- Usage ledger: `docs/data/ovh/usage.jsonl`, box up and down events from 2026-12-14. The table below does not read it.

| flavor | vCPU | suite | billed from ACTIVE | cost per run | result |
|---|---|---|---|---|---|
| c3-64-flex | 32 | 84 s | 104 s | A$0.05 | folded line `5968 passed · 2 failed · 2 nyi-passed · 4 skip` |
| c3-32-flex | 16 | 108 s | 131 s | A$0.03 | same fold |
| b3-64-flex | 16 | 102 s | 123 s | A$0.03 | same fold |
| c3-16-flex | 8 | not priced | not priced | not priced | first run failed on the heavy slice (no suite line); second run 199 s, same fold, billed about 224 s |

Figures match `work-orders/WO-burst-ci.md` § Measured. The c3-16 second run is in the log but not in that table; the WO calls the flavor unmeasured.

## Method

Billing granularity: no command. The check is the owner's usage page, which is not in the repo, and `burst-spend.py` (not copied) reports monthly totals only.

Flavor run, one per flavor. This boots a paid OVH instance and deletes it in `finally`; it was not run for this page.

```
BURST_BY=<session> BURST_DIR=<scratch dir holding tfd.git> OVH_PROJECT=<cloud project id> python3 -I docs/data/ovh/burst-run.py <tfd-sha> <flavor> tfd-burst-20261214
```

Needs `~/.ovh.conf` with the API key, `~/.ssh/ovh_burst`, and a `tfd.git` mirror under `BURST_DIR` fetched to `<tfd-sha>`. The run prints `active +Ns`, `suite +Ns` and `billed ~Ns from ACTIVE`; the table's billed column is the last of these. `docs/data/ovh/run-suite.sh` runs on the box.

## Result

- The billed figure is the runner's ACTIVE-to-delete time, so a c3-32-flex run billed 131 s for a 108 s suite. The 23 s difference is the SSH wait, shipping the repos and the delete. It is the runner's log line, not an invoice line.
- Local disk on the flex flavors (50 GB) costs A$0.01 an hour.
- All measured suites gave the same fold line. The runs are comparable as to pass and fail counts.
- The suite floor is `cargo test --workspace` (36 s) and four serial Python tooling files (20 s each). The suite scales poorly past 16 cores (`WO-burst-ci.md` § Measured).

## Limits

- The granularity figures come from the owner's usage page on 2026-12-14. No file in the repo records them, and no command here re-derives them.
- One run per flavor, on one day, with the same image and commit. Run-to-run noise was not measured. c3-16-flex has two runs, and one of them failed on the heavy slice.
- `run-suite.sh` now sizes `heavy.slice` to 85% of RAM. The first c3-16-flex run failed on the old slice size; the notes do not say whether the second run had the fix.
- The b3-128-flex run directory holds no log, so it has no row and no verdict.
- The costs are OVH's A$ prices on 2026-12-14. A price change moves them.
- Copies: `ovhapi.py` takes `OVH_PROJECT` from the environment. `burst_lib.py` takes `BURST_DIR` from the environment and imports `bin/lib/chatd_replay.py` from this repo. The ship step records a chatd snapshot (`chatd_replay.record_at`), which queries chatd. Do not run the Method from a session that must not touch chatd.
- Not copied: the credential request scripts (`request-*-key.py`), the README (project id and key scope), the queue scripts, `burst-up.py`, `burst-down.py`, `burst-spend.py`, the cloud-init file and the SSH wrapper. None of the flavor numbers needs them.
- The copied scripts were not run: they call the OVH API and would boot paid instances. They were checked by parsing only.

## Verdicts

- adopted: per-second billing with a 1-minute minimum for burst runs, so burst runs go ahead on flex flavors. Local disk is A$0.01 an hour on the 50 GB flex disk. Basis: the usage page reading of 2026-12-14, closed in `measure-first.md`.
- adopted: c3-32-flex (16 vCPU) for burst suite runs, at 108 s and A$0.03 a run. b3-64-flex cost the same, and the notes do not record why c3-32-flex was chosen over it.
- rejected: c3-64-flex (32 vCPU). The suite took 84 s, 24 s faster, but cost A$0.05 a run against A$0.03, because the suite does not scale past 16 cores. Revisit: when the suite's floor drops (`WO-burst-ci.md` stage 4: split the four Python files so they run in parallel, try `cargo nextest`).
- inconclusive: b3-64-flex (16 vCPU). Same A$0.03 a run as c3-32-flex, and 6 s faster on the suite (102 s against 108 s), from one run each. Revisit: a repeat pair on both flavors shows a gap wider than run-to-run noise, or the c3-32-flex price changes.
- inconclusive: c3-16-flex (8 vCPU). The second run took 199 s and billed about 224 s, and the first run failed on the heavy slice. Revisit: a clean run on the current `run-suite.sh`, priced.
