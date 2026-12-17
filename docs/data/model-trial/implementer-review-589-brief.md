Review the implementation of "WO-2026-589" in this checkout (a detached worktree; the implementation is the commits ee15e4f36..HEAD).

Work order: work-orders/WO-2026-589-the-shield-is-decided-once.md (read it fully; it is the spec).
The diff: run `git diff ee15e4f36 HEAD` (use `--stat` first, then per-file diffs).

This is a blind code review of the whole diff, under the review-code checklist in your system prompt (with the trial adaptations at its top). Do not build or run tests. Read the touched code and its callers; use grep and read-only git.

Report the verdict and the Issues table, each issue graded CRITICAL/HIGH/MEDIUM/LOW with file:line and a quoted snippet. Spend your effort on finding real defects, not on filling in every template row; keep non-issue sections brief.
