# WO-reviewer-model-trial — trial three other-lab models as regular reviewers

Status: **in progress**, 2026-12-12. Integrator: vps-setup.

## Rulings

- Owner, 2026-12-12, DM thread to vps-setup `$uKs85UoFoaVpU3D19tGlDPFiew1Jhje77o5d28KojmM`: "As a separate exercise, can you give a shortlist of models on open code go with equivalent or higher capacity per month that we could trial as decorrelated regular review agents?" (`$2izoNfNUX1d8z7DuC1w_9lTACv7LZPD2fg3xdk8dins`).
- To the shortlist (Hy4 Flash, Muse Spark 1.3 contributor, GLM-5.3 Flash as the control): "Yeah let's trial all three, fine with muse getting a little bit of data just to see how well it does" (`$2ehFeQR_c5RGOWG6q_20Ok9tGwqQtg1KrqmbUv9QNkg`).

**Recorder's reading.** Muse Spark 1.3 is a contributor model: Meta may train on what it is sent. The owner's OK covers the trial's inputs only, which are a handful of tfd diffs. Regular use would need a new ask.

## Method

Replay landings whose first reviews passed a defect that the Fable sweeps later found (tfd `docs/investigations/first-review-misses-2026-12.md`). Each candidate reviews each diff with tfd's review-code brief, blind to the known defect. A candidate scores when it raises the known defect at MEDIUM or above. False positives are counted too.

The runs are one-off manual model calls (APPEND_SYSTEM § No real model calls in a regular suite). Results go to `~/Developer/notes/reviewer-trial/`.
