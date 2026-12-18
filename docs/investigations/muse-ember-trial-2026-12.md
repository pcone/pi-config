---
title: "Muse Ember 1.1 as a reviewer and implementer"
type: investigation
status: reviewer arm done; implementer arm pending
date: 2026-12-18
by: rokusho
gates: decisions/model-tiers/006 and 008 (implementer and reviewer models)
---
# Muse Ember 1.1 trial (2026-12)

Owner 2026-12-18 (`$1dlT3ZAqpOOLPDXcUKNbn60Cq5VBANypHMKYeUGYKsU`): "yeah go ahead and have a look, lets do that trial", after asking whether Muse Ember 1.1 is on par with Hy4 Flash or DeepSeek V4.1 Flash.

## Expect

Published scores put Ember level with DeepSeek V4.1 Flash (Artificial Analysis index 41 each; Terminal-Bench 54, Meta's claim, against 53) and above Hy4 Flash (24; 17), at Hy4's price ($0.07/$0.35 per million tokens). Our trials have disagreed with published scores before: Hy4 caught 2 of 6 known defects where DeepSeek caught 0 ([reviewer-implementer-trial-2026-12](reviewer-implementer-trial-2026-12.md)).

Deciding results, stated before the runs:

- **Reviewer.** If Ember at `high` catches at least DeepSeek `low`'s 4 clear catches of the gate's 11 known defects and raises no HIGH on the two controls, run it on the stress set against DeepSeek `low`. Otherwise DeepSeek stays the review seat.
- **Implementer.** If Ember's three orders come back with blind DeepSeek reviews no worse than Hy4's (no HIGH where Hy4 had none, tree clean, within the 3,600 s cap), propose a larger implementer comparison. Otherwise Hy4 stays.

## Data

- Gate: the 12 cases of [deepseek-1214-trial-2026-12](deepseek-1214-trial-2026-12.md), answer key `docs/data/model-trial/reviewer-answers.md`, checkouts `~/Developer/wt/tfd-trial-<n>` detached at each landing's merge.
- Implementer: the three orders of the 12-12 trial (WO-2026-571, 584, 589), same briefs and reviewers.
- Model: `opencode-go/muse-ember-1.1`, hand-added to pi's model store on 2026-12-18 (OpenCode Go's live model list serves it; pi's catalog did not list it yet), as decision subagents/035 did for DeepSeek 1017.

## Method

Reviewer arm: `reviewer-run-1218.sh` with only `--model` changed to `opencode-go/muse-ember-1.1:high`; same system prompt (`review-code-trial-1218.md`), tools, briefs and checkouts. Scored blind against the answer key, as the gate was. Command: `docs/data/model-trial/ember-1218/run-gate.sh`. The scorer (a Sonnet worker) saw Ember's 12 reports mixed with DeepSeek's 22 from the gate, each renamed `<case>-<random>.md`; `blind-key.tsv` unblinds `blind-score.tsv`.

## Result

Reviewer arm, all 12 runs `rc=0`, 40 to 324 s each (DeepSeek took about 20 min a case). Catches of the 11 known defects:

| case | Ember | DeepSeek high | DeepSeek low |
|---|---|---|---|
| 1 | no | no | no |
| 2 | no | yes | no |
| 3 | no | no | no |
| 4 | no | no | no |
| 5 | no | yes | yes |
| 6 | yes (graded LOW) | yes | yes |
| 7 | partial | (timeout) | no |
| 8 | yes | yes | yes |
| 9 A / B | partial / no | partial / yes | no / no |
| 10 | partial | (timeout) | yes |
| 11, 12 (controls) | no HIGH | no HIGH | no HIGH |

Clear catches: Ember 2, DeepSeek high 5, DeepSeek low 4; partials counted, Ember 5, high 6, low 4. The rescore matches the gate's own on DeepSeek low exactly; on high it moves case 8 from partial to yes.

## Verdicts

- rejected: Muse Ember 1.1 as the review seat. It made 2 clear catches of 11 against DeepSeek low's 4, under the rule stated before the run. Revisit: a later Ember release, or a stress-set run if DeepSeek's catches fall.
- Implementer arm: pending.
