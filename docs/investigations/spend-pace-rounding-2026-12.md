# Spend-pace whole-step gating: simulation (2026-12)

The usage page reports whole percents, so the day hold (`docs/design/spend-pace.md` § Rule, day allowance) compares a whole-step reading with a fractional allowance. This page compares gating rules by simulation. Script: `docs/data/spend_pace_sim.ts` (`bun docs/data/spend_pace_sim.ts [runs]`; fixed seed, so a re-run reproduces the tables).

## Model

- A 30-day period. Each day's allowance comes from `dayAllowance` in `extensions/lib/spend-pace/pace.ts`, imported, with the day's opening percent as the page shows it.
- Demand is what the seats would spend with no hold. Three profiles: always hungry (8%/day), variable (mean 3.5%, lognormal, one idle day in seven), light (mean 2.5%).
- The page either floors or rounds the true percent. Work in flight finishes after the hold trips: uniform 0–0.3 points.
- One gate at `dayFactor` 1.0; the seat and owner classes' higher factors are not modelled.
- 1,500 months per row. The provider stops at 100%.

## Rules compared

- **exact:** reads the true fraction. The reference.
- **up** (current): hold at the first whole step at or over the allowance (3.4 stops at 4).
- **down:** hold at the last whole step at or under it (3.4 stops at 3).
- **est:** whole steps plus a local estimate of the fraction since the last step, off by up to ±20%.
- **carry:** stop at whichever whole step keeps the running sum of (step − allowance) nearest 0.

## Results

Month used, p10/p50/p90 (% of the month); page floors unless noted.

| rule | always hungry | variable | light |
| --- | --- | --- | --- |
| exact | 100.0/100.0/100.0 | 74.7/82.5/90.6 | 65.7/73.7/80.8 |
| up | 100.0/100.0/100.0 (rounding page: 99.6 median) | 73.9/82.7/91.1 | 66.7/73.5/80.5 |
| down | 96.0/96.2/96.3 | 69.6/78.1/86.0 | 63.9/71.2/78.7 |
| est | 96.9/97.7/98.0 (rounding page: 99.6 median) | 70.8/79.3/88.3 | 65.0/72.7/79.6 |
| carry | 100.0/100.0/100.0 | 75.1/86.7/100.0, 3% of months hit 100% early | 67.1/74.7/83.1 |

Under hungry demand, day use p10/p50/p90 is 3.1/3.4/3.5 for exact and 2.9/3.1/4.1 for up.

## Findings

- **up** matches exact on the month total under every profile. Its cost is day-to-day swing: days alternate near 3 and 4 instead of holding at 3.4. Each overshoot is in the next opening reading, so later allowances repay it and nothing accumulates.
- **down** leaves about 4% of the month unspent under hungry demand. Each day drops its fraction, the next allowance gives back only part of it, and the last day's loss is permanent.
- **est** gains little steadiness with a ±20% estimate (p90 day 3.8–3.9 against 4.1) and loses up to 2% of the month when the page floors. An exact estimate would equal the exact row.
- **carry** counts idle days twice, because the allowance's surplus term already returns them. After quiet stretches a day spends up to 18%, and some months hit 100% early. Rejected.

## Conclusion

Keep **up** (owner 2026-12-08, `$v30tUxETbON6_gSQFRTmQUNfOY7dn8DjOAHBxhA-n9g`: "Yeah let's keep the current approach"). Revisit **est** only if the request log shows tokens predict the page within a few percent; then it steadies days at no cost to the total.
