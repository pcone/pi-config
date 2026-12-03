# WO-triage-34b — the seat-burn pin reads a machine format, not the console reporter

### Metadata

- **work_order_id**: WO-triage-34b
- **parent_plan_id**: pi-config#34 (bug triage)
- **sequence_position**: 1 of 1
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: trivial
- **review_policy**: required

### Task Summary

**One-sentence description**: Make `tests/seat-burn-deadline.test.ts` take its evidence from bun's junit report instead of the console reporter's `(pass)` lines.

**Goal**: the pin passes under a Claude Code session (`CLAUDECODE=1`) exactly as it passes under pi, and still reds for every mutation it reds for today.

### Premise

bun's agent mode suppresses per-test console lines while keeping the summary, and it honours `--reporter=junit`, whose per-testcase element carries the row's name, its duration in seconds, and a `<skipped />`/`<failure>` child.

Probes run at `8091be0` (pi-config main):

- `CLAUDECODE=1 bun test tests/seat-burn.test.ts --timeout=100` prints `2 pass / 0 fail / Ran 2 tests across 1 file. [2.27s]` and **no** `(pass)` line: `grep -c '^(pass)'` → 0. Same for `AGENT=1`. `CLAUDE_CODE_ENTRYPOINT=cli`, `CURSOR_AGENT=1`, `CODEX_SANDBOX=1` alone do not trigger it.
- `bun test tests/seat-burn.test.ts --reporter=junit --reporter-outfile=/tmp/j.xml` writes `<testcase name="passes every fixture case and the live-table case" classname="seat_burn.py --selftest" time="2.19489" file="tests/seat-burn.test.ts" line="22" assertions="1" />`. With `it.skip` on that row the same element carries `<skipped />` and the suite counts `skipped="1"`; with a failing row it carries `<failure …>` and `failures="1"`. The console output is still printed alongside, so a red can quote it.
- The full suite under `CLAUDECODE=1` at `8091be0`: 1589 pass, 15 skip, 1 fail — the only red is this pin's row.

If the junit element turns out to lack a per-testcase duration, or the reporter is ignored under agent mode, stop and report `PREMISE FALSIFIED` with the output; nothing lands.

### Preparatory refactor

**`none`** — one row in one file replaces its own parsing; no copy, no second mechanism, no other reader of the console lines exists (`rg -n '\(pass\)' tests/` finds only this file).

### Rulings

None. Author's choice, for the record: read the junit report rather than strip the agent env vars in the pin's child env. Stripping is a list of the markers bun keys on, each handled, and it was already patched once for colour; asking for the format makes the pin independent of the reporter's mode.

**Rejected alternatives**: none from the owner.

### Scope

**Invariants** (must not change):
- The pin still reds for every mutation it reds for today: row deadline removed, `it.skip` on the row, row deleted, child replaced by a fast process, and the pin file run against `2454e6e` (the pin's base, where the row has no deadline).
- `tests/seat-burn.test.ts` is unchanged: same row deadline, same ordering row.
- No repo-wide env change: `childEnv` keeps its contract, `bunfig.toml` keeps its preload line only.

**Files expected to change**:
- `tests/seat-burn-deadline.test.ts` — the spawn gains `--reporter=junit --reporter-outfile=<temp>`; the console-line parse is replaced by a parse of the testcase element; the temp dir is removed afterwards.

**Files to read (reference only)**:
- `tests/seat-burn.test.ts` — the row under test and its two constants.
- `tests/subagent-global-append.test.ts:48,78` — the repo's `mkdtempSync(join(tmpdir(), …))` + `rmSync` convention.
- `tests/subagent-worktree-root-isolation.test.ts:185-195` — the repo's nested-`bun test` row, including its "quote the child's report" rule.

**Files NOT to modify**:
- `tests/seat-burn.test.ts` — the pin's subject.
- `tests/helpers/subagent-env.ts` — no new scrubbing there; see the author's choice above.
- `bunfig.toml`, `docs/`, `package.json`, `bun.lock`.

**Out of scope**: the row's 30 s margin, the ordering row's scope, the queue doc, the issue text.

### Prohibitions

- No console-reporter parsing left in the pin: `rg -n 'startsWith\("\(pass\)"|"\(pass\)' tests/seat-burn-deadline.test.ts` → no hits.
- No change outside the one file in code: `git diff --name-only ffbaea3..HEAD -- tests/` lists `tests/seat-burn-deadline.test.ts` only. The other path in `8091be0..HEAD` is this order's own file, from its reservation and this round's correction.
- No new dependency: `git diff 8091be0..HEAD -- package-lock.json extensions/package.json` is empty.
- No temp residue: after a run, no `seat-burn-pin-*` directory survives under `$TMPDIR` (the row removes it in a `finally`).

### Implementation Specification

**Detailed requirements**:

1. In the pin's row, make a temp dir with `mkdtempSync(join(tmpdir(), "seat-burn-pin-"))` and an outfile inside it.
2. Spawn `process.execPath` with `["test", "tests/seat-burn.test.ts", \`--timeout=${RUNNER_DEFAULT_MS}\`, "--reporter=junit", \`--reporter-outfile=${outfile}\`]`, `cwd: REPO`, `timeout: SPAWN_TIMEOUT_MS`, `env: childEnv({ FORCE_COLOR: "0" })`. Keep the existing comment about plain output: it is now for the quoted diagnostics, not for the match.
3. Read the outfile. Find the `<testcase …>` element whose `name` is exactly `passes every fixture case and the live-table case`.
4. Fail hard, with the child's console report quoted, when: the spawn exited non-zero, the outfile is missing or unreadable, the element is absent, the element contains `<skipped`, or it contains `<failure`. Each message names the case.
5. Read the element's `time` attribute (seconds), convert to ms, and keep the existing vacuity assertion with its message: the duration must exceed `RUNNER_DEFAULT_MS`. A child that gets faster than the default reds the pin instead of vacating it.
6. Remove the temp dir in a `finally`.
7. Update the file's docblock: the evidence is the junit report because the console reporter's shape depends on the environment (agent mode, colour).

**Required test boundary**: the pin drives `bun test tests/seat-burn.test.ts` as a child process; that is the boundary and it stays. No unit test of the XML parse.

**Behavior and failure matrix** — each row is a mutation the implementer runs and reports:

| # | Case | Expected |
|---|---|---|
| 1 | Tip, plain env | 1 pass |
| 2 | Tip, `CLAUDECODE=1` (the bug) | 1 pass |
| 3 | Row's `{ timeout: ROW_TIMEOUT_MS }` removed | red, message quotes the child's `timed out after 100ms` |
| 4 | `it.skip` on the selftest row | red, message says the row did not pass (skipped) |
| 5 | Selftest row deleted | red, message says the row is absent |
| 6 | Child replaced by `python3 -c ""` and the deadline removed | red, the vacuity message names the pin going vacuous |
| 7 | Pin file run at `2454e6e` (base, no deadline) | red |
| 8 | Tip, plain env, full suite | 0 fail |
| 9 | Tip, `CLAUDECODE=1`, full suite | 0 fail |

**Integration contract**: none — test-only.

**Reference patterns**: `tests/subagent-global-append.test.ts:48,78` for the temp dir; `tests/subagent-worktree-root-isolation.test.ts:185-195` for the quoted-report habit.

### Invariants

- `RUNNER_DEFAULT_MS = 100`, `SPAWN_TIMEOUT_MS = 120_000`, `ROW_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 30_000` keep their values.
- `childEnv()` is used for the spawn; no bare `process.env`.
- A red names the case and quotes the child's report.

### Verification Criteria

**Entry points that must work**:
- `bun test tests/seat-burn-deadline.test.ts` → 1 pass.
- `CLAUDECODE=1 bun test tests/seat-burn-deadline.test.ts` → 1 pass.

**Tests that must pass**:
- The matrix above, each mutation's red quoted in the report.
- `bun test tests/seat-burn.test.ts` → 2 pass.

**Build requirements**: no build step; `bun test` is the harness.

### Structural Risks

- [ ] **Test surface**: the pin still drives the real row through a real `bun test`; the XML parse is not the thing under test.
- [ ] **Recovery logic**: the temp dir is removed on the red path too (`finally`).
- [ ] **No unrequested changes**: one file.
- [ ] **No parallel path**: the console parse is replaced, not kept beside the junit parse.

### Context

**Prior work**: pi-config#34 landed at `776edea` — the row deadline (`CHILD_TIMEOUT_MS + 30_000`), the ordering row, and this pin. Reviewers rejected round 1 for the pin's timing margin and vacuity, both of which the current shape closes; this order changes only how the pin reads its evidence.

**Upcoming work**: none.

### Completion Report Format

status / invariant_exhaustiveness / files_modified / tests (each row with its command and the red or green output) / structural_checks (each prohibition with its command output, then the four risks) / deviations_from_spec / notes_for_orchestrator. `deviations_from_spec` is `none` alone or a list of departures; anything else goes in `unexpected_changes` or `notes_for_orchestrator`.
