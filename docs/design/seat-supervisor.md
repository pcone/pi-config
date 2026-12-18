# The seat supervisor

A oneshot pass that keeps the permanent seats up, starts a named `pi` seat when chatd holds mail
for it, and DMs the owner when a seat cannot start. Ruling:
`decisions/sessions/008-seats-are-supervised.md`. Order: `work-orders/WO-seat-supervisor-pass.md`.

## Entry points

| Entry | Who runs it | What it does |
|---|---|---|
| `systemd/seat-supervisor.timer` | the user's systemd | `OnCalendar=*:0/2`, `Persistent=true`: one pass at every even minute |
| `systemd/seat-supervisor.service` | the timer | `Type=oneshot`, `ExecStart=<repo>/bin/supervise-seats` |
| `bin/supervise-seats` | the service, or an operator | takes the pass lock, builds the pass's ports, prints one line per action |
| `extensions/lib/seat-supervisor.ts` | `bin/supervise-seats` only | `superviseOnce`: the decision table below |

The pass has no chat session and sends nothing to a seat or a room. Its only outbound calls are
chatd's `who` and `alert`, both attach-only (no `hello`), over the socket `chatdSocketPath()`
resolves.

## Files it owns

One cache root, `~/.cache/seat-supervisor`, resolved by `seatSupervisorDir()`.
`SEAT_SUPERVISOR_DIR` is a test seam, not a deployment setting: chatd writes to the fixed
`~/.cache/seat-supervisor/wake` path (`WAKE_DIR` in `agent-chat:apps/chatd/wake.ts`), so a live override loses
on-mail starts with no alert.

| Path | Holds |
|---|---|
| `wake/<seat>` | an empty file chatd writes for a seat with undelivered mail; `<seat>` is a roster name |
| `state.json` | `startedAt`, `alertedAt`, `command`, `error`, `noSessionAlerted` per seat |
| `state.json.bad-*` | a state file the pass could not read, kept for diagnosis |
| `pass.lock` | the pass lock (`extensions/lib/run-lock.ts`), so two passes never overlap |

State is an optimization, not a source of truth: everything but the alert and start times is
recomputed each pass, and losing it costs one alert for the broken file at worst.

### The wake file

chatd writes `wake/<name>` when its `classify` decides a `direct` push for a registered `pi` seat
with no live registration. The pass starts a seat that has one and removes the file on the pass
that finds the seat online: a seat started but still coming up keeps its file, so a failed start is
retried with its mail still marked.

## Seat rules

**Planned cutover.** [Dynamic lanes](../../work-orders/WO-dynamic-lanes.md) take project, model family and a word as their name. Keep the three fixed tfd seats supervised until the launcher works, their work is handed back or finished and the owner confirms their retirement. A disconnected seat has not surrendered its name.

The entry passes `[...PERMANENT_SEATS, ...CLAUDE_SEATS]` as `permanent` (`bin/supervise-seats`);
the wake names follow. `CLAUDE_SEATS` derives from `INTEGRATORS` (its values, deduplicated, order
kept): every Claude integrator is an alert-only supervised seat, so a new integrator needs no second
edit (decisions/sessions/008 item 4). A name also in `PERMANENT_SEATS` is deduped and decided by
chatd's `who` kind, which would start a pi row; no integrator is in the permanent roster today.
agent-chat's `tests/chatd/sweep-due-counts.test.ts` census counts one `"charlie"` literal across both
repos and forced the derivation. Per seat in `[...permanent, ...wakeNames]`, deduped, in that order:

| Condition | Action |
|---|---|
| a `who` row says `online` | clear its state entry and, when it has a wake file, the file. A line only when there was something to clear: `seat-supervisor: <seat> is online` |
| no `who` row (permanent or woken) | one alert, `noSessionAlerted` set, never start: a seat with no session id cannot be started |
| `kind !== "pi"` | never start. A permanent or woken one alerts `<seat> is down; it is a <kind> seat, so start it yourself` |
| `session === ""` | one alert, `noSessionAlerted` set, never start |
| `cwd === ""` | alert naming the missing cwd, repeat rule, never start |
| down, not permanent, no wake file | nothing at all |
| a `main:<seat>` pane already running `pi`, with no state entry | nothing: something started this seat, and the pass does not know when, so it has no grace to count |
| down, startable | start it (below) |

A start, in order:

1. `main:<seat>` exists and its pane runs `pi` → the seat is up or coming up: no start.
2. `startedAt` inside `GRACE_MS` (3 minutes) with no `error` recorded → no second start.
3. Otherwise `ensureWindow` creates `main` when absent and `main:<seat>` with a shell in the
   seat's `cwd` (`new-window -d`, never `select-window`), the session file is checked readable,
   and `pi --session <id>` is typed into the pane. An absent or empty `sessionFile` means chatd
   named no file to check: `sessionReadable` answers no error, and the start proceeds.
4. A start failure — the check, or the typing — records `{startedAt, command, error}` and alerts
   at once. A success records `{startedAt, command}` and, when the seat had a wake file, alerts
   that it is starting.

**Normative.** A `main:<seat>` window whose shell is in the wrong cwd is reported and never
repaired: the pass sends no keys to it. `sendText` checks the foreground command is a shell in the
seat's cwd and refuses a mismatch, naming the command and the paths it saw; the refusal alerts like
any other start failure. Non-empty captured text is not a prompt: a program that printed a line and
then slept would swallow the command.

A shell created moments earlier is not reading keys yet, so `sendText` types once the pane's
captured text shows the shell's prompt, and types the command once. It then confirms that the
pane's foreground command replaced the shell; a command that never leaves the prompt throws, and
that throw is the start's error like any other. Nothing is typed twice: a second attempt would
hide the failure the alert path exists for.

## Alerts

`alert(text)` over chatd's socket. Every alert names the seat; a start failure also names
`pi --session <id>` and the error. The repeat rule is `alertedAt`: alert when unset or
`now - alertedAt >= ALERT_REPEAT_MS` (30 minutes), then set it. The once-only alerts
(`noSessionAlerted`) never repeat while the flag is set, and the flag clears when the seat is
online or startable. A chatd rejection of `alert` is logged as
`seat-supervisor: the owner alert failed: <error>` and never thrown out of the pass.

**Normative.** A `who` failure is the "cannot start" path with no state gate: the pass alerts once
per pass (`seat-supervisor cannot read chatd's roster: <error>; no seat was started or checked`)
and exits 1, every 2 minutes until chatd answers again.

The reason: `ALERT_REPEAT_MS` paces a seat that is being retried, and the pass knows its state. A
chatd that refuses `who` is not a seat retrying — the pass cannot see a single seat, cannot write
state it could trust, and has nothing to pace against. Waiting 30 minutes would leave the box
unsupervised for 15 passes, so the alarm repeats at the timer's own cadence and clears itself the
first time `who` answers.

**Normative.** A state file the pass cannot read — unreadable, not JSON, or without a seats table
(an array is not a table) — is the same class of broken invariant. The pass alerts once
(`seat-supervisor cannot read its state: <detail>; starting with an empty state`), renames the file
aside under the same root with its original bytes, and runs with empty state. The next pass finds a
fresh state file, so the alert does not repeat every two minutes. A quarantine that cannot be
renamed fails the pass after that one alert, with the rename error in the journal.

## What the pass never does

- Start, script or type into a `claude` process. A down Claude seat alerts and is left alone.
- Kill, restart or type into a seat that is online.
- Touch a tmux window other than `main:<seat>`, or change the client's current window.
- Write outside its cache root, or reach the live chatd from a test.

## Tests

`tests/seat-supervisor.test.ts` drives `superviseOnce` with a fixture `SupervisorIo` for the seat
and alert rules, and `bin/supervise-seats` as a subprocess against `tests/helpers/fake-chatd.ts`
and a tmux server under a fixture `TMUX_TMPDIR`, with the compiled `pi` stub
(`tests/helpers/seat-stub.ts`) on the fixture `$HOME/bin`. No row reaches a real `pi`, the live
chatd, the `main` session, or a systemd unit.

Every fixture wait is an event. `fs.watch` on the fixture root sees the stub's start line; the
fixture chatd notifies on a seat's hello and on `markOffline`; a tmux control-mode client
subscribes to `panes:%*` and reports window commands and pane output; `fakeClock().advance` steps
the pass's `SuperviseIo.now`. No poll budget, `Bun.sleep` or per-file deadline exists: the suite
preload (`tests/preload-subagent-roots.ts`) owns the row deadline. tmux checks a subscription once
a second, so no row asserts wait latency.

## Cost

One pass makes one `who` and one `alert` per seat that needs one. Window decisions and each
`pane()` sample of a start use `list-panes`; a `pane()` sample also uses `capture-pane`. Measured
on this box by the rows' own timings: a pass with every permanent seat online and no wake file
(A12) finishes in about 100 ms; a pass that starts one seat (A10, including the wait for the
shell's prompt and the confirm that `pi` took the pane) takes about 0.3-0.5 s. The timer's 2-minute
cadence is far above both.
