Round 2 review of WO-seat-supervisor-pass. Bare brief, no implementer completion report exists.

- Work orders, read at the tip: `work-orders/WO-seat-supervisor-pass.md` and `work-orders/WO-seat-supervisor.md`.
- Role checklist: `agents/review-code.md`.
- Whole diff: `git diff 960751be0846f53b0f268b1bf8cb8c8540e41ca8..db79362` in the current checkout (base `960751be0846f53b0f268b1bf8cb8c8540e41ca8`, tip `db79362e468197eb9abed45358a19b8f5100f2ad`). No exclusions.

Round-1 findings answered by the rework (judge these answers, do not re-find them):
- HIGH 1 (missing docs): `docs/design/seat-supervisor.md`, a `README.md` bin line, and a `docs/investigations/structure-trend.md` snapshot are now in the diff.
- HIGH 3 (who-failure alert): answered, not changed. The dispatcher's instruction relaying the owner's words is that a `who` refusal must surface as the "cannot start" alert path rather than a silent no-op, with no state gate: "the row proves a second pass alerts again rather than waiting out the 30 minutes". The design doc states the cadence and why it self-clears.
- HIGH 2 (sendText retry): kept deliberately. The ordered "command plus Enter" alone left A1/A2 red on this box: a newly created shell swallowed the first keystrokes, so the seat never started and nothing was logged. The order sanctions a `sendText` throw as a start error; the retry plus a throw when the command never leaves the prompt is reported as a departure for the owner to rule. It is documented in the design doc (§ Seat rules, step 4 note).
- MEDIUM 4 (sessionFile absent): now no check rather than a start failure in `bin/supervise-seats`.
- MEDIUM 7 (process leak): fixture teardown now kills its tmux servers and every stub it started.
No other round-1 findings were declared answered; review the whole diff and keep standing any you find still open.

Return your verdict (APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK), the `re_review_required` flag, and every CRITICAL/HIGH/MEDIUM finding with file:line. Read-only: no edits, commits, or pushes.