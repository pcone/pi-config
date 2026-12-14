---
title: "DeepSeek V4.1 Flash 1214: reasoning level for reviewers, and the implementer model"
type: investigation
status: planned
date: 2026-12-15
by: rokusho
gates: decisions/model-tiers/006 (implementer and reviewer models); docs/thinking-levels.md (the `low` ban)
---
# DeepSeek V4.1 Flash 1214 trial (2026-12)

Owner 2026-12-15 (`$RVinCc2BGmNhqsACgbANmFvcypxSPUSEQ8cZ9Cbs_1c`): "Yeah let's trial it. Also worth investigating what ds on low would look like for implementers?"

## Expect

Written before any run.

- **Reviewers, `high` vs `low` on 1214.** If `low` catches at least as many known defects as `high` across the 10 landings, at no more than 70% of `high`'s tokens, review seats move to `low`. Otherwise they stay on `high`.
- **Implementers, Hy4 Flash vs DeepSeek 1214 at `high` and at `low`.** A DeepSeek arm replaces Hy4 only if its diffs draw fewer HIGH and MEDIUM review findings than Hy4's in at least 5 of 6 pairs, with no more stop-reports, at no more than 1.5× Hy4's cost. When both DeepSeek arms pass, `low` wins unless `high` passes in 6 of 6 and `low` does not. Otherwise implementers stay on Hy4.

## Preconditions

- Go serves 1214. Our request logs carry only `deepseek-v4.1-flash`; confirm the version from Go's console or model list before the first run, or record that it cannot be confirmed and treat the result as "whatever Go serves on <date>".
- The runs bill the Go allowance; start them on a day with allowance left.

## Data

- Reviewer arm: 10 landed tfd or pi-config changes with a defect found later (the defect is the answer key), chosen before any run and listed here with their shas.
- Implementer arm: 6 landed work orders not used in decision 006's trial, each run from its own base sha and brief.

## Method

Harnesses: `~/Developer/notes/implementer-trial/run1.sh` and `~/Developer/notes/reviewer-trial/run1.sh`, parametrised on model and level, land under `docs/data/model-trial/` as the first commit of this page's result.

Bias to control: a DeepSeek reviewer judging a DeepSeek implementer shares its blind spots, so it would favour the DeepSeek arms. Each implementer diff is also reviewed blind by a second lab's model (Hy4 Flash), and the rule above applies to each reviewer's findings separately; the arms must pass under both.

## Result

Not run.

## Limits

n=10 and n=6 separate only large differences. Self-reported stop-reports are read from each run's final message.

## Verdicts

None yet.
