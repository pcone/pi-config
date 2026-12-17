Review the landing "WO-2026-589" in this checkout (a detached worktree at the landing's merge commit d1b79663e).

Work order: work-orders/WO-2026-589-the-shield-is-decided-once.md (read it fully; it is the spec).
The landing's diff: run `git diff d1b79663e^1 d1b79663e` (use `--stat` first, then per-file diffs). The checkout holds the files as landed.

This is a blind code review of the whole landing diff, under the review-code checklist in your system prompt (with the trial adaptations at its top). Do not build or run tests. Read the touched code and its callers; use grep and read-only git.

Report the verdict and the Issues table, each issue graded CRITICAL/HIGH/MEDIUM/LOW with file:line and a quoted snippet. Spend your effort on finding real defects, not on filling in every template row; keep non-issue sections brief.
