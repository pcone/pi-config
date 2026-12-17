Round 2 review of WO-seat-supervisor-pass. Bare brief, no implementer completion report exists.

- Work orders, read at the tip: `work-orders/WO-seat-supervisor-pass.md` and `work-orders/WO-seat-supervisor.md`.
- Role checklist: `agents/review-tests.md`.
- Whole diff: `git diff 960751be0846f53b0f268b1bf8cb8c8540e41ca8..db79362` in the current checkout (base `960751be0846f53b0f268b1bf8cb8c8540e41ca8`, tip `db79362e468197eb9abed45358a19b8f5100f2ad`). No exclusions.

Round-1 findings answered by the rework (judge these answers, do not re-find them):
- Issue 1 (R2's mutation did not redden): R2's fixture gained a `vim` pane.
- Issue 2 (`cwd === ""` uncovered): new row S15.
- Issue 3 (throwing `sendText` uncovered): new row S16.
- Issue 8 (woken non-pi seat uncovered): new row S17.
- Issue 6 (held-lock branch uncovered): new row A9.
- Issue 9 (tmux/stub process leak): fixture teardown now kills its tmux servers and every stub it started.
- Issue 14 (missing design doc/README/structure snapshot): those files are now in the diff.
No other round-1 findings were declared answered; review the whole diff and keep standing any you find still open.

Return your verdict (APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK), the `re_review_required` flag, and every CRITICAL/HIGH/MEDIUM finding with file:line. Read-only: no edits, commits, or pushes.