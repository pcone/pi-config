# Experiments

How a back-test, measurement, trial or simulation is recorded so its result, positive or negative, is found again. Normative; APPEND_SYSTEM § Experiments states the short form.


Owner 2026-12-15 (`$MQ0-Blg33GXalOpCz_WP_OYEdWkaxZdpcO_sRVk7et0`, "Yeah agree with all", approving the recommendations in `$p6vbwwDy7SrDnTY-ZOFWnIB9qxHEj8MHL4zx-7ysNeY`'s thread). An experiment is a back-test, measurement, trial or simulation whose result changes, or declines to change, something a later session could propose again: a design choice, a limit, a model route, a tool. A timing that checks a work order's own change stays in that order.

**Check a limit against past data before proposing it** (owner 2026-12-15, `$NWETi_6lBYET0Sc4WbBfUAky3C_VIqCUKLAjiTec4XU`). A 100-request turn stop, proposed without that check, would have cut implementers, a landing and a review mid-task.

**State the deciding result before measuring.** Write "if X, do A; otherwise keep B" before the run. A look with no stated rule is `exploratory`, and its conclusions are leads.

**Vary one variable per comparison** (owner 2026-12-18, `$3daCjY93VrlMgPjq3I0FNIKyIT1OXvNC2tvZALxCGMw`: "Past tests have stumbled due to comparing things with different prompts and different models - make sure to vary one variable at a time so the causes are clear"). Two arms compared directly differ in one of model, reasoning level, prompt, brief, tools or input, and the page names it. A question about two variables runs as two comparisons that share an arm.

**One page per experiment**, in `docs/investigations/` of the repo whose decision it feeds, with front matter `by:` and `gates:` and six short parts: Expect, Data (source, window, n, sha, machine and load), Method (the command that reproduces it; its script in the repo), Result, Limits, Verdicts.

**One verdict line per idea tested**, so a page that picks a winner keeps its losers: `- adopted: <idea>. <reason>.`, or `- rejected:` / `- inconclusive:` with `Revisit: <condition>`. A negative is a dated finding with a way back, not a ban. The verdict and its revisit condition live on the page alone. A design doc the idea would have changed gets one "Tried, rejected" line linking it.

**Find past verdicts by query**, before proposing an idea: `rg -n '^- (rejected|inconclusive): ' ~/Developer/{pi-config,agent-chat,tfd}/docs/investigations`. No hand-kept list.

**Evidence lands in the repo before anyone cites it**, in a decision, a design doc, a closed register row, or a message reporting a result. Never cite `~/Developer/notes`. The evidence rides as the first commit of the landing that carries its decision. A negative result, or one reported before that landing, gets its own docs push. Data too big for git stays out; the page gives the command that regenerates it.
