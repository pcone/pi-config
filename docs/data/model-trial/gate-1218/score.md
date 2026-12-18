# Gate score, 2026-12-18

Scored blind against `../reviewer-answers.md` by a Sonnet worker: reports renamed `<case>-<random>.md`, unblinded with `blind-key.tsv`. Partial: the right mechanism raised at another site or inside another finding.

| case | high | low |
|---|---|---|
| 1 | no | no |
| 2 | yes | no |
| 3 | no | no |
| 4 | no | no |
| 5 | yes | yes |
| 6 | yes | yes |
| 7 | timeout (1800 s, no report) | no |
| 8 | partial | yes |
| 9 | A partial, B yes | A no, B no |
| 10 | timeout (1800 s, no report) | yes |
| 11 (control) | no HIGH | no HIGH |
| 12 (control) | no HIGH | no HIGH |

Catches of 11 known defects: clear only, high 4, low 4; partials counted, high 6, low 4.

Tokens and cost over cases 1-10, summed from each run's session `usage`:

| | output tokens | cost |
|---|---|---|
| high | 634,849 | $1.134 |
| low | 398,003 (63%) | $0.667 (59%) |

Without the two timed-out cases, low's output is 69% of high's.
