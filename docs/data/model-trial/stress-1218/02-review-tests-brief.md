Round 5 review — tests — pi-config branch `pi-subagent-2cdce49e9917`, worktree `/home/agent/Developer/wt/subagents/pi-config-2cdce49e9917`, base `1587f76` (`origin/main`), tip `7e3a82e`.

Diff: `git diff 1587f76..7e3a82e` (19 files, +2209/-24). The commits since round 4 are `b9f2769` and `7e3a82e`.

Read first, in full: `work-orders/WO-seat-supervisor.md` (pinned order), `work-orders/WO-seat-supervisor-pass.md` (this chunk), `work-orders/WO-seat-supervisor.plan.md` (resolved policy), `docs/design/seat-supervisor.md`, `agents/review-tests.md`.

Round 4's findings, for closure checking:
- MEDIUM: the state file was written with `writeFileSync` (truncate in place) while `readState` treats a truncated file as fatal before any alert — a kill mid-write would silence the pass. Ruled fix: write `${file}.${pid}.tmp` and `renameSync`, re-pointing S18 at a read-only root.
- LOW: two dead guards in `seat-supervisor.ts` (`:171`, `:185`); a comment at `tests/seat-supervisor.test.ts:209` describing a case D1 removed.
- HIGH: a mutation acting on only the first actionable seat stayed green on all rows, while the design doc claimed the opposite invariant. Ruled fix: rows S22 (two down permanent seats both start, roster order) and S23 (a woken seat starts while a seat with no `who` row alerts, one pass), and the doc line "one `alert` per seat that needs one".
- MEDIUM: structure-trend base count said 94, actually 103 at `960751b`; the `PERMANENT_EXTRA` row said `pi-aux` where the value is the pi session id.
- LOW: T3 asserted on `"future-integrator"`, a name not in `INTEGRATORS`, so it held whatever the code did.
- Records: the pass order and the design doc had to describe `CLAUDE_SEATS`, the `[...PERMANENT_SEATS, ...CLAUDE_SEATS]` entry call, and `SEAT_SUPERVISOR_DIR` as a test seam (chatd's `WAKE_DIR` is fixed).

Do not run the full suite or the cross-repo run; the integrator gates those. Single files are fine (`bin/heavy -- bun test <file>`; never a bare `bun test --parallel`).

Answer as your checklist's verdict block: CRITICAL/HIGH/MEDIUM/LOW per finding, file:line, the smallest fix, `re_review_required` yes or no. Under 500 words.

- **review_policy**: skip (set by orchestrator on the subagent call — do not spawn reviewers; orchestrator will review the diff directly)