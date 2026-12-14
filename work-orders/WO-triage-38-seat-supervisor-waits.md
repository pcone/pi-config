# WO-triage-38-seat-supervisor-waits — the seat supervisor's rows wait on events and a clock, not on a poll budget

Status: dispatched 2026-12-14. Parent: pi-config#38, the comment recording the fixture poll budget added at
`9389662` and the row default raised at `7e817ad`. Both commits come out in this landing.

## Metadata

- **work_order_id**: WO-triage-38-seat-supervisor-waits
- **parent_plan_id**: pi-config#38 (timing-race class; this is the seat-supervisor half)
- **sequence_position**: 1 of 1
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

## Task Summary

**One sentence**: replace every wall-clock wait in `tests/seat-supervisor.test.ts` with an event or the injected clock, and delete the two fixture budgets.

**Goal**: the file carries no poll budget, no `setTimeout`, and no `Bun.sleep`; a row's pass or fail never turns on how loaded the box is; all 55 rows assert what they assert today.

## Premise

A row in this file waits on one of four things, and each has a real event source: the stub's start line (a file write), a seat's online flag (the fixture chatd, in this process), a pane's foreground command and output (tmux's control-mode protocol), and elapsed pass time (`SuperviseIo.now`, already a port).

The probes behind the tmux leg were run against tmux 3.5a on this box with `-f /dev/null -C attach -t main` and a scripted stdin:

- `refresh-client -B 'panes:%*:#{window_name}|#{pane_current_command}|#{pane_id}'` — the argument must be quoted; unquoted `#{…}` answers `parse error: syntax error` and no subscription is added.
- Reports arrive unbounded: an initial one for each pane that exists at subscribe (`%subscription-changed panes $0 @0 0 %0 : probe|zsh|%0`), one for a window created later (`… @1 1 %1 : dog|zsh|%1`), and one when a pane's command changes (`… : dog|sleep|%1`).
- Man (`refresh-client`): a subscription is checked **at most once a second**; latency up to ~1 s is expected and no row may assert latency.
- `%output <pane-id> <escaped>` arrives for panes of the attached session, including a non-current window.

If the quoting requirement or the two report kinds cannot be reproduced in one bounded attempt (`timeout 20`, scripted stdin, the client killed by name), stop and report `PREMISE FALSIFIED` with the transcript: the pane waits then need another event source, and that is a replan, not a variant to invent here.

## Preparatory refactor

`none` — the waits live in one fixture each (`seatFixture`, `decisionFixture`, and now one helper), no production file changes, and there is no second implementation of a pane or a start-log wait to unify: `waitStarts`/`waitForPane`/`waitSeat` are replaced at their single site, not extracted from two.

## Rulings

- [APPEND_SYSTEM § Testing](../../APPEND_SYSTEM.md) (owner 2026-12-14): "we shouldn't be relying on real timers in any tests - if we need to test daemon timeouts it should use a simulated clock somehow". "A test of a timeout, a retry or a hold drives an injected clock; it never sleeps or waits out a wall-clock deadline. A real wait makes the suite slow and its result depend on machine load."
- [WO-seat-supervisor](WO-seat-supervisor.md) (owner 2026-12-13, [sessions/008](../decisions/sessions/008-seats-are-supervised.md)): the pass is the thing these rows test; its rules and rows are unchanged.
- Author's choice (orchestrator, this dispatch): a control-mode client is the event source for pane state, because tmux exposes no other notification of `pane_current_command` and a poll of `list-panes` is the budget being removed.
- Author's choice: `tests/preload-subagent-roots.ts` is the one home of the row deadline, so the file's own `setDefaultTimeout` goes rather than being set to a third number.

**Rejected alternatives**:
- Raise the fixture budget to wall clock (pi-config#38's comment, `9389662`): rejected by the ruling above; a bigger budget is still a wall-clock wait.
- A marker file written by the fixture command, then the row's own capture: rejected because the writer of the marker is not always the process `pane_current_command` names (a shell script writing before `exec` marks the shell, not `sleep`), so the row would still race the exec.

## Scope

**Invariants** (what must not change):
- The 55 rows, their titles and their assertions. A row's `expect(…)` lines are untouched; only the waits inside it move.
- Production behaviour: no file under `extensions/` or `bin/` changes. The pass's own waits (`bin/supervise-seats` `sendText`'s prompt and confirm loops) are the behaviour A11, A15 and A16 test; they stay exactly as they are.
- Suite deadline ownership: `tests/preload-subagent-roots.ts` sets it (`DEFAULT_TEST_TIMEOUT_MS`, `PI_TEST_TIMEOUT_MS` from `bin/test --timeout`). No file-level default remains in this test file.
- Fixtures still reap: the tmux server, chatd, the stub processes, the control client and every temp root, in the existing `teardown`/`afterAll` order.
- Fixture isolation: no row reaches the live chatd, the `main` session of the live box, or a real `pi`.

**Files expected to change**:
- `tests/seat-supervisor.test.ts` — delete `FIXTURE_WAIT_BUDGET_MS` and `setDefaultTimeout` (and its import); `waitSeat`, `waitStarts`, `waitForPane` and A16's inline capture loop become awaits on events; `decisionFixture` takes its time from `fakeClock()` and rows step it with `advance`.
- `tests/helpers/fake-chatd.ts` — `watchSeat(name, online): Promise<void>` on the fixture chatd: resolves on the transition, checking the current value first; notified from the stub's hello and from `markOffline`. No timer.
- `tests/helpers/tmux-watch.ts` (new) — the control-mode client: `watchTmux({ env, session })` returning `command(seat, command)` and `output(seat, text)` promises plus `stop()`.
- `docs/design/seat-supervisor.md` (§ Tests) — one paragraph: each fixture wait is an event, the control-mode subscription is the pane event source, no poll budget exists, the deadline is the suite preload's.
- `docs/bug-triage-queue.md` — the "class — `wait on A, assert B` timing races" row's closing sentence currently prescribes raising the fixture budget; it is superseded by the ruling above.
- `decisions/sessions/009-seat-supervisor-rows-wait-on-events.md` (new) — the ruling, the mechanism, the two rejected alternatives above.

**Files to read (reference only, do not modify)**:
- `extensions/subagent-async/clock.ts`, `tests/helpers/fake-clock.ts` — the `Clock` interface and `fakeClock().advance`.
- `tests/subagent-sleep-guard.test.ts` — `fakeClock` and `_testSetClock` in use.
- `tests/helpers/seat-stub.ts`, `bin/supervise-seats`, `extensions/lib/seat-supervisor.ts` — the pass under test.
- `docs/design/seat-supervisor.md` — the pass's rules, especially § Tests.

**Files NOT to modify**:
- `extensions/lib/seat-supervisor.ts`, `bin/supervise-seats`, `extensions/lib/reload-seats/*` — the behaviour under test.
- `tests/helpers/seat-stub.ts` — it already writes the start line the row watches; no stub change is needed.
- `tests/preload-subagent-roots.ts` — the deadline's one home.

**Out of scope**: the owner-asks hook half of pi-config#38; any other test file; any production change to the pass's own waits.

## Prohibitions

Each is checked at the tip, and the completion report quotes the check's output.

- No wall-clock wait in the touched test files: `rg -n 'Bun\.sleep|setTimeout|FIXTURE_WAIT_BUDGET' tests/seat-supervisor.test.ts tests/helpers/tmux-watch.ts tests/helpers/fake-chatd.ts` returns nothing.
- No poll loop under a bound: `rg -n 'for \(let i = 0; i < [0-9]+' tests/seat-supervisor.test.ts tests/helpers/tmux-watch.ts` returns nothing.
- No file-level deadline: `rg -n 'setDefaultTimeout' tests/seat-supervisor.test.ts` returns nothing.
- No bound raised and no new one added anywhere in the diff: `git diff` adds no numeric literal used as a wait or a deadline.
- No row assertion edited: `git diff -U0 -- tests/seat-supervisor.test.ts | rg '^[-+].*expect\('` returns nothing.
- Production untouched: `git diff --stat` names no path under `extensions/` or `bin/`.
- The row count is 55 before and after: `rg -c '^\tit\(' tests/seat-supervisor.test.ts` prints `55` at the tip.

## Implementation Specification

**Detailed requirements**

1. **Deadline.** Delete `const FIXTURE_WAIT_BUDGET_MS = 150_000;`, `setDefaultTimeout(180_000);` and the `setDefaultTimeout` import member. Leave `tests/preload-subagent-roots.ts` alone.

2. **Time waits use the injected clock.** `decisionFixture` builds `const clock = fakeClock(opts.now ?? 1_000)` from `tests/helpers/fake-clock.ts`, sets `io.now: () => clock.now()`, and exposes `advance(ms)` and a `now()` reader. Every row that called `setNow(<absolute instant>)` calls `advance(<delta>)` reaching the same instant; rows that passed `now:` seed the same instant through `fakeClock(start)`. The C3/S20 rows that build a second `io` object with `now: () => 1_000 + GRACE_MS + 1` use the one fixture clock and `advance(GRACE_MS + 1)`. No timer is scheduled anywhere: `fakeClock` is used for `now()` and `advance()` only, and `_testSetClock` is not installed, because `superviseOnce` reads time through its own `SuperviseIo.now` port and nothing in this path reads `extensions/subagent-async/clock.ts`.

3. **`waitSeat`.** `startFakeChatd` gains `watchSeat(name, online)`: if the seat's flag already equals `online`, resolve at once; otherwise register a waiter, resolve it when the flag reaches `online`, and drop it. Call the notifier after the stub's hello sets a seat online and after `markOffline`. `seatFixture.waitSeat` becomes `chatd.watchSeat(name, online)`; its 2000-iteration loop goes.

4. **`waitStarts`.** Watch the fixture root with `fs.watch` and re-read `startLog` on entry and on every event, resolving once it holds `count` non-empty lines; close the watcher on resolve (and on the row's teardown, so a killed row leaks no fd). Truncation by `writeFileSync(startLog, "")` (A1) is an event too.

5. **Pane waits.** New `tests/helpers/tmux-watch.ts`:

   ```ts
   export interface TmuxWatch {
     /** Resolve when the window named `seat` runs `command`; resolves at once when it already does. */
     command(seat: string, command: string): Promise<void>;
     /** Resolve when the pane of window `seat` has printed `text` since the watch started. */
     output(seat: string, text: string): Promise<void>;
     stop(): void;
   }
   export function watchTmux(opts: { env: NodeJS.ProcessEnv; session: string }): TmuxWatch;
   ```

   It spawns `tmux -f /dev/null -C attach -t <session>` with the fixture env (`TMUX_TMPDIR`, `TMUX` unset), sends the quoted subscription `refresh-client -B 'panes:%*:#{window_name}|#{pane_current_command}|#{pane_id}'` on the `%session-changed` line, and parses control-mode lines: `%subscription-changed <name> <session> <window> <index> <pane> : <value>` and `%output <pane> <escaped>` (decode `\ooo` octal before searching). It keeps the latest `{ window, command }` per pane id and the accumulated output per pane id, both from attach, and evaluates registered waiters after every line, so a print that lands before its pane's first report is still found once the report arrives. `command` matches on `#{window_name}` and an exact `pane_current_command`; `output` matches on the pane of that window. `stop()` kills the client and does not wait on it; a `%exit` (server killed) is not an error.

   `seatFixture` starts one watch when it creates the tmux server itself (`opts.windows !== undefined`), pushes `stop` into `teardown`, and `waitForPane` awaits `command(seat, command)`; a row that calls `waitForPane` on a fixture with no watcher throws naming it (`fail hard`). A16's inline `capture-pane` loop becomes `await watch.output("alpha", "fake-prompt")`, keeping the `capture-pane` assertion that follows it.

6. **A16 ordering.** The `capture-pane` assertion after the `output` await stays: tmux writes the pane's screen before it forwards the bytes to a control client, and the row is the check that holds on this tip. If it turns out false under load, stop and report rather than deleting the assertion.

**Required test boundary**: the file's own 55 rows, unchanged. No new row is needed; the change is to how a row waits.

**Behavior and failure matrix** — each existing row must still pin its case through the new wait:

| Wait kind | Rows that depend on it | What the row must still catch |
|---|---|---|
| clock `advance` inside the grace | C3, S20, S19 | a second start inside the grace; a retry after it expires |
| clock `advance` past `ALERT_REPEAT_MS` | S7, S8, S14 | the repeat is not early and is not dropped |
| stub start line (file event) | A1, A2, A4, A8, A10, A13, A14, L1 | a start the pass did not make, or one it made twice |
| seat online flag (fixture chatd) | A1, A2 and every row that spawns a stub | the pass believing a seat is up when it is not |
| pane command (control-mode report) | A8, A11, A15, A16, A17 | keys typed into a pane that is not a shell in the seat's cwd |
| pane output (control-mode `%output`) | A16 | a pane treated as prompted that printed a line and slept |
| process exit (`p.exited`) | every `pass()` | a pass that hangs or crashes |

**Integration contract**: `seatFixture` and `decisionFixture` keep their present fields; `waitStarts`, `waitForPane` and `waitSeat` keep their signatures so rows read the same; `teardown` keeps reaping.

**Reference patterns**: `tests/helpers/fake-clock.ts` + a row in `tests/subagent-sleep-guard.test.ts` for the clock; `tests/helpers/request-log-harness.ts` is *not* the pattern to follow (it sleeps).

## Invariants

- **Cross-file conventions**: helpers live in `tests/helpers/`, export a typed interface plus one factory, and own their cleanup.
- **Ordering assumptions**: the watch client attaches before the row acts on a pane (the fixture creates `main` first); `waitStarts` re-reads on entry so a start that already happened is not missed.
- **Error handling conventions**: a wait with no event source for its fixture throws, naming the fixture; nothing falls back to a poll.
- **No fallbacks on this path**: no `_`/`else` arm answering "not yet" for a wait; no `?? []` standing in for a pane table; a malformed control-mode line that is not one of the two documented notifications is ignored only if it is a `%begin`/`%end`/`%exit`/`%window-add`/`%layout-change`/`%unlinked-window-close` echo, and anything else throws.

## Verification Criteria

**Tests that must pass**:
- `bun test tests/seat-supervisor.test.ts` (three consecutive runs, at whatever load the box is under) — 55 pass, and the run's wall time recorded.
- `bin/test --timeout=300000 tests/seat-supervisor.test.ts` — green through the repo's own runner, which is the evidence the file inherits the suite deadline rather than setting one.

**Mutation evidence** (each applied, the named row observed red running alone, then reverted; quote the red line for every one):
- `extensions/lib/seat-supervisor.ts`: make the start path skip `sendText` → A2 (and A10) red on `waitStarts`.
- `bin/supervise-seats`: drop the `SHELL_COMMANDS`/cwd refusal in `sendText` → A17 red on the alert text.
- `extensions/lib/seat-supervisor.ts`: change the repeat comparison to `>` plus an hour → S7 red.
- `tests/helpers/seat-stub.ts` temporarily made to skip `appendFileSync` → A2 red, proving `waitStarts` is still pinned to a real start rather than resolving on entry.

**Build requirements**: no dependency added; `git diff --stat` names only the files in Scope.

## Structural Risks

- [ ] **Test surface**: rows still drive `superviseOnce` and `bin/supervise-seats`, not the helpers directly.
- [ ] **Recovery logic**: none added; a killed fixture still reaps (client, server, chatd, stubs, roots).
- [ ] **No unrequested changes**: no production file, no other test file, no preload.
- [ ] **No parallel path**: one pane-event source, one start-log wait, one clock; no second poll beside them, and no second implementation of `waitForPane`.

> Each risk is exercised by a named row: the test surface by A1/A2/C3, reaping by A9 (held lock, no server) and the shared `afterAll`, no-parallel-path by the prohibitions' `rg` output.

## Completion Report Format

Status / invariant_exhaustiveness / files_modified / tests (per-row wall times for the slowest rows, the three runs, the four mutations with their red lines) / structural_checks (each prohibition with its check output, then the four risks) / deviations_from_spec (`none` alone, or a list) / notes_for_orchestrator.
