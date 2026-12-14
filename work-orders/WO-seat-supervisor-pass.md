# WO-seat-supervisor-pass — one pass that keeps permanent seats up, starts named pi seats on mail, and alerts the owner when a seat cannot start

Chunk B of pi-config's `WO-seat-supervisor.md`, whose pinned mechanism and acceptance rows this
order implements. Plan and shared policy: `WO-seat-supervisor.plan.md`. Slug-only until dispatch
(`rules/work-order-numbering.md`); the plan's § No renumbering keeps it unnumbered.

### Metadata

- **work_order_id**: WO-seat-supervisor-pass
- **parent_plan_id**: WO-seat-supervisor
- **sequence_position**: 2 of 2
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: critical
- **estimated_complexity**: complex
- **review_policy**: required

### Task Summary

**One-sentence description**: a oneshot pass, run every 2 minutes by a systemd user timer, reads
chatd's `who` rows and the wake directory, starts any down permanent or woken pi seat in a tmux
window `main:<seat>` on its own session id, and DMs the owner when a seat cannot start.

**Goal**: the six acceptance rows of `WO-seat-supervisor.md` § Acceptance hold, against a fake chatd
and a tmux server on their own socket, with one pane finder shared with `bin/reload-pi-seats`.

### Premise

`who` answers an **unregistered** connection, and `alert` posts an owner DM from one. Chunk A
(agent-chat `WO-seat-wake` plus the two access rows) lands both; this order's fake chatd is the
contract, so no agent-chat sha is waited for.

**Probe** (do this first, one scratch row or a throwaway script): a bake-off against the agent-chat
worktree named in § Context — if its `apps/chatd/daemon.ts` `case "who"` and its new `case "alert"`
do not both answer a connection that sent no `hello`, report `PREMISE FALSIFIED` with what the socket
answered. Do not build a client that sends `hello`.

### Preparatory refactor

**Refactor commit** (one commit, before the change): the tmux plumbing behind `TmuxIo` moves out of
`bin/reload-pi-seats` into a new `extensions/lib/reload-seats/tmux.ts`, and grows the one pane
walker both callers use.

- `export interface Window { session: string; window: string; pane: string; command: string; path: string }`.
- `export function tmuxExec(args: string[]): string` — today's `execFileSync("tmux", args)`.
- `export function tmuxWindows(exec: (args: string[]) => string = tmuxExec): Window[]` — one
  `list-panes -a -F '#{session_name}\t#{window_name}\t#{pane_id}\t#{pane_current_command}\t#{pane_current_path}'`,
  tab-split, no filtering. **This is the one pane finder**: it is the only `list-panes` in the repo.
- `export function tmuxIo(exec = tmuxExec): TmuxIo` — `piPanes()` becomes `tmuxWindows(exec)` filtered
  on `command === "pi"`, keeping today's label rule (the footer's `• name`, else the pane id);
  `capture`/`sendReload`/`sleep`/`now` unchanged.
- `bin/reload-pi-seats` becomes a thin entry: `tmuxIo()` and the existing flag parsing.

**Characterization**: `tests/reload-seats.test.ts`'s rows are unedited and still pass (they drive a
fake `TmuxIo`). Add, in that file, the rows that pin the moved code, since it had none: `tmuxWindows`
parses the five-field line and keeps every pane; `tmuxIo(fake)` finds exactly the `pi` panes and
labels them from the captured footer, else the pane id. Their red-turning mutations are in the matrix
below (R1, R2). If either existing describe block must change, behaviour moved: stop and report.

### Rulings

- `decisions/sessions/008-seats-are-supervised.md` (owner 2026-12-13): "Permanent seats are restarted
  when down." / "Every other named pi seat starts when chatd holds an undelivered DM for it. This is
  general, never a list of project seats." / "A seat that cannot start alerts the owner loudly … by
  chat DM, naming the seat and the error. A seat that does not come online after a start counts. The
  alert repeats until the seat is up." / "Claude seats are alert-only. Nothing starts a Claude
  process … so a down Claude seat alerts the owner."
- `WO-seat-supervisor.md` § Pinned before dispatch, bullet 1 (pinned by vps-setup 2026-12-13, not the
  owner): "chatd's `classify` already decides a `direct` push. When it decides one for a registered
  pi seat with no live registration, chatd writes `~/.cache/seat-supervisor/wake/<seat>`, an empty
  file, idempotent. The supervisor starts seats with a wake file and removes the file once the seat
  is online."
- `WO-seat-supervisor.plan.md` § Resolved policy (the two chunks' policy, not re-litigable):
  "**Reading a seat's facts.** `who` becomes attach-only … No new verb, no roster file" and "**The
  owner alert.** … `{verb:"alert", text}` → `owned.systemDm(owner, text)`, from `@pi-system`, empty
  text refused. The supervisor uses it for every owner alert the order names; a rejection from chatd
  is the alert's failure and goes to the journal, never swallowed." and "**The start path.**
  `extensions/lib/reload-seats/reload.ts`'s pane machinery is the one pane finder." and
  "**Isolation.** Every test runs against a fake chatd and a tmux server on its own socket, with
  `CHATD_SOCKET=/nonexistent/x.sock`."

**Author's choices** (not owner rulings), each with its reason below:

1. `PERMANENT_EXTRA` holds one roster name: this seat's `pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae`.
   It is a pi session with no path to a `/`-command, so it cannot rename itself. The Claude seats
   are `CLAUDE_SEATS` in `triage-seats.ts`, derived from `INTEGRATORS` (D1 ruling:
   `decisions/sessions/008-seats-are-supervised.md` item 4, owner 2026-12-13): every Claude integrator
   is alert-only, never started, so a new integrator needs no second edit. Agent-chat's
   `tests/chatd/sweep-due-counts.test.ts` census counts one `"charlie"` literal across both repos and
   forced the derivation. The entry passes `[...PERMANENT_SEATS, ...CLAUDE_SEATS]` so a down Claude
   seat alerts, with no process launch.
2. The pass's `pi` comes from `PATH` (typed into the seat's shell as `pi --session <id>`), so tests
   shim `pi` and no config key is added.
3. The wake file is removed on the pass that finds the seat online, not at start: a seat started but
   still coming up keeps its file, so a failed start is retried with its mail still marked.
4. Repeat cadence and grace are module constants, not settings: `GRACE_MS = 3 * 60_000`,
   `ALERT_REPEAT_MS = 30 * 60_000`.

Rejected (by the order or the plan, not to be re-proposed): a `roster` verb, a chatd-written
`seats.json`, a local session-store scan, chatd triggering the pass, a short-lived `subagent`
registration to send the alert, a second pane walker, any `claude` process.

### Scope

**Invariants** (must not change):

- `classify`, delivery and every chatd behaviour: this order touches no agent-chat file.
- `bin/reload-pi-seats`'s behaviour: the same panes are reloaded, the same ones skipped, with the
  same messages (`tests/reload-seats.test.ts` unedited).
- The `main` tmux session's existing windows: the pass adds or types into `main:<seat>` only, and
  never switches the client's current window (`new-window -d`).
- Nothing here starts, kills or types into a `claude` process, and nothing kills any process.
  The alert-only seats are the one `CLAUDE_SEATS` table; they are not permanent roster entries.
- `~/.cache/pi-config`, `~/.cache/chatd` and `~/.cache/spend-pace`: untouched.

**Files expected to change**:

- `extensions/lib/seat-supervisor.ts` (new) — cache root, state file, the pass, its ports.
- `extensions/lib/reload-seats/tmux.ts` (new, refactor commit) — `Window`, `tmuxWindows`, `tmuxExec`, `tmuxIo`.
- `extensions/lib/reload-seats/reload.ts` — unchanged, or a re-export only if the move needs it.
- `bin/reload-pi-seats` — the thin entry (refactor commit).
- `bin/supervise-seats` (new) — the entry: lock, real ports, one line per action.
- `extensions/lib/triage-seats.ts` — `PERMANENT_EXTRA`, `CLAUDE_SEATS`, `PERMANENT_SEATS`,
  `permanentSeats()`; `bin/supervise-seats` passes both tables as the pass's permanent names.
- `extensions/lib/chatd-socket.ts` (new) — one request over chatd's socket; `socketPath` imported
  from `agent-chat/apps/chatd/config.ts`, never copied.
- `systemd/seat-supervisor.service`, `systemd/seat-supervisor.timer` (new).
- `bin/setup` — install both units (service write-only, timer enabled), after the reaper's.
- `tests/setup-install.test.ts` — `SYSTEMD_FILES` and `TIMER_ENABLE` gain the two units (a mandated
  fixture correction; every other row stays unedited).
- `tests/seat-supervisor.test.ts` (new), `tests/helpers/fake-chatd.ts` (new),
  `tests/helpers/seat-stub.ts` (new).
- `tests/reload-seats.test.ts` — the two characterisation rows of § Preparatory refactor only.
- `docs/design/seat-supervisor.md` (new), `README.md` (one line in the `bin/` list),
  `docs/investigations/structure-trend.md` (one snapshot).

**Files to read (reference only)**:

- `extensions/lib/triage-seats.ts` — `LANES`, `TRIAGE_SEATS`, `INTEGRATORS`; where the table goes.
- `extensions/lib/reload-seats/reload.ts` — `paneState`, `TmuxIo`; `paneState` is not needed by the
  start path, the pane `command` is.
- `extensions/lib/run-lock.ts` — `acquireLock`; the pass takes it like `bin/reap` does.
- `extensions/lib/checkout-reaper.ts` and `bin/reap` — the oneshot entry shape: one line per action,
  exit 1 on a failure the operator must see.
- `tests/setup-install.test.ts` (`skeleton`, `SYSTEMD_FILES`, `TIMER_ENABLE`) and
  `tests/helpers/setup-shims.ts` — how a row writes a `PATH` shim and a fake `systemctl`.
- `tests/helpers/reaper-fixtures.ts` — the fixture-cache shape this order's helpers follow.
- `docs/design/checkout-reaper.md` — the design-doc shape a pass gets (entry points table, rules,
  cost).

**Files NOT to modify**: `apps/chatd/*` (agent-chat), `extensions/lib/spend-pace/*`,
`extensions/lib/waits.ts`, `agents/*`, `APPEND_SYSTEM.md`, `decisions/*`.

**Out of scope**: chatd's wake write and its `who`/`alert` access (chunk A); any restart of a seat
that is online; anything that kills a process; the plan doc's chunk table (its one writer updates it).

### Prohibitions

Each with the check that shows it at the tip:

- **No second pane finder**: `rg -n 'list-panes' extensions/ bin/` shows one call site,
  `tmuxWindows`.
- **No `claude` anywhere**: `rg -n 'claude' extensions/lib/seat-supervisor.ts bin/supervise-seats
  extensions/lib/reload-seats/tmux.ts` prints nothing.
- **No kill**: `rg -n 'kill|SIGTERM|SIGKILL|process\.kill' extensions/lib/seat-supervisor.ts
  bin/supervise-seats` prints nothing.
- **No hard-coded seat list**: `rg -n '"(delta|sigma|theta|bug-triage-tfd|bug-triage-tools|charlie|
  vps-setup)"' extensions/lib/seat-supervisor.ts bin/supervise-seats` prints nothing; the names live
  in `triage-seats.ts` only.
- **One cache root**: `rg -n '\.cache' extensions/lib/seat-supervisor.ts` shows `seatSupervisorDir`'s
  single `join(home, ".cache", "seat-supervisor")`; `wake/` and `state.json` are joined to it there.
- **No socket path copy**: `rg -n 'chatd.sock|XDG_RUNTIME_DIR' extensions/ bin/` shows only the
  agent-chat import.
- **No `hello`**: `rg -n '"hello"' extensions/lib/chatd-socket.ts tests/helpers/fake-chatd.ts` prints
  nothing (the seat stub's hello is the stub's, in `tests/helpers/seat-stub.ts`).
- **No test reaches the live chatd or the live tmux server**: every row spawns with
  `CHATD_SOCKET=/nonexistent/x.sock` overridden to the fixture path it started, and with
  `TMUX_TMPDIR` set to a fixture dir; `rg -n 'TMUX_TMPDIR' tests/` shows it set before any tmux use.
- **No test enables a systemd unit**: `tests/setup-install.test.ts` rows use `SYSTEMD_USER_DIR`.

### Implementation Specification

**Detailed requirements**

1. **`extensions/lib/triage-seats.ts`** — one derived table, no second copy:
   ```ts
   /** Seats the supervisor keeps up. Roster names: the name `who` lists and a DM addresses. */
   export const PERMANENT_EXTRA: readonly string[] = [
     "pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae", // this pi seat: a pi session cannot run `/`-commands, so it cannot rename itself to `pi-aux`
   ];
   export const CLAUDE_SEATS: readonly string[] = [...new Set(Object.values(INTEGRATORS))]; // sessions/008 item 4: alert-only
   export const PERMANENT_SEATS: readonly string[] = [
     ...Object.values(LANES).flat(), ...Object.keys(TRIAGE_SEATS), ...PERMANENT_EXTRA,
   ].filter((name, i, all) => all.indexOf(name) === i);
   ```
   `INTEGRATORS` is the only source of Claude seat names; `permanentSeats()` still keeps the first
   occurrence when roster sources overlap, and T1 pins that with overlapping inputs. The pass's
   second list is the alert-only `CLAUDE_SEATS`, passed as permanent names by `bin/supervise-seats`
   and never started (D1 ruling, sessions/008 item 4). A name shared with `PERMANENT_SEATS` is
   deduped and decided by chatd's `who` kind, which would start a pi row; none is shared today.
2. **`extensions/lib/chatd-socket.ts`** — `export async function chatdRequest(socket: string, req:
   Record<string, unknown> & { verb: string }, timeoutMs = 5_000): Promise<unknown>`: connect a unix
   socket, write `{id: 1, ...req}\n`, read one line, close, parse. `{ok: true}` returns `result`;
   `{ok: false}` throws `Error(<error>)` naming the verb; no line or a socket error throws naming the
   socket. `export function chatdSocketPath(env = process.env): string { return socketPath(env); }`
   — the agent-chat import, one line, so the rest of the module never touches the rule.
3. **`extensions/lib/seat-supervisor.ts`** — the pass:

   ```ts
   export const GRACE_MS = 3 * 60_000;
   export const ALERT_REPEAT_MS = 30 * 60_000;
   export const SEAT_SUPERVISOR_DIR_ENV = "SEAT_SUPERVISOR_DIR";
   export function seatSupervisorDir(env = process.env, home = homedir()): string; // env override, else ~/.cache/seat-supervisor
   export const wakeDir = (root: string) => join(root, "wake");
   export const statePath = (root: string) => join(root, "state.json");
   export interface SeatRow { name: string; kind: string; online: boolean; session: string; sessionFile?: string; cwd: string }
   export interface SeatState { startedAt?: number; alertedAt?: number; command?: string; error?: string; noSessionAlerted?: boolean }
   export interface PassState { seats: Record<string, SeatState> }
   export interface SupervisorIo {
     seats(): Promise<SeatRow[]>;            // who
     wakeFiles(): string[];                  // names only, files only
     clearWake(name: string): void;
     window(seat: string): { pane: string; command: string; path: string } | undefined; // main:<seat>, from tmuxWindows
     ensureWindow(seat: string, cwd: string): void;   // main, then main:<seat> with a shell in cwd
     sendText(seat: string, text: string): void;      // the command plus Enter, into that window
     sessionReadable(session: string, sessionFile: string | undefined): string | undefined; // the error text, or undefined
     alert(text: string): Promise<void>;              // chatd `alert`; a rejection is the alert's failure
     now(): number;
   }
   export async function superviseOnce(io: SupervisorIo, opts: { root: string; permanent: readonly string[] }): Promise<string[]>; // the lines it printed
   ```
   `superviseOnce` reads the state, decides, writes it back (`mkdir -p`, JSON), and returns one line per
   action. Rules, per seat in `[...permanent, ...wakeNames]` in that order, deduped:

   | condition | action |
   |---|---|
   | a `who` row says `online` | clear the seat's state entry; `clearWake` when it has a file. Nothing logged when there was no state or file, else `seat-supervisor: <seat> is online` |
   | a permanent name with no `who` row | alert once (see § Alerts, "no session"), `noSessionAlerted` set; never start |
   | a woken name with no `who` row | the same alert, once; never start |
   | `kind !== "pi"` (a Claude seat, or a subagent) | never start. A permanent one may alert: "`<seat>` is down; it is a `<kind>` seat, so start it yourself" — first at once, then every `ALERT_REPEAT_MS`, cleared when it comes online. A woken one with no file logged nothing |
   | `kind === "pi"`, `session === ""` | alert once ("no session id"), `noSessionAlerted` set; never start |
   | `kind === "pi"`, `cwd === ""` | alert (the same repeat rule) naming the missing cwd; never start |
   | down, not permanent, no wake file | nothing at all |
   | down, startable | start it (below) |

   The start, for a seat that must be up and is startable:
   - `window(seat)` is the `main:<seat>` pane. If it exists and its `command === "pi"`, the seat is
     already starting or running: no start and no window work; go to the alert check.
   - Otherwise, if the state's `startedAt` is set and `now - startedAt < GRACE_MS` and its `error` is
     unset, return (inside the grace: no second start).
   - Otherwise: `ensureWindow(seat, cwd)` (create `main` with `new-session -d` when absent, then
     `new-window -d -t main: -n <seat> -c <cwd>`; never `select-window`, never `kill-*`), then the
     preflight `sessionReadable(session, sessionFile)`; on an error, or a throw from `sendText`, record
     `{startedAt: now, command, error}` and alert at once. On success record `{startedAt: now, command,
     error: undefined}` and, when the seat had a wake file, alert "`<seat>` was down, starting it".
   - The command is `pi --session <session>` — one string, built once in the module
     (`seatCommand(session)`), used by the start and by every alert that names it.
4. **Alerts** — `alert(text)`; a rejection is logged (`seat-supervisor: the owner alert failed: …`)
   and never thrown out of the pass. Every alert's text names the seat, and a start failure's also
   names the command and the error. The repeat rule is `state.alertedAt`: alert when unset or
   `now - alertedAt >= ALERT_REPEAT_MS`, then set it. The once-only alerts (`noSessionAlerted`) never
   repeat while the flag is set, and the flag clears when the seat is online or startable.
5. **`bin/supervise-seats`** — `#!/usr/bin/env bun`; take `acquireLock(join(root, "pass.lock"))`;
   when it is held print `seat-supervisor: another pass is running` and exit 0; build the real
   `SupervisorIo` (chatd `who`/`alert` over `chatdSocketPath()`, `tmuxWindows`/`tmuxExec` for the
   window ops, `readdirSync(wakeDir)` for the wake files, `readFileSync` for the session file
   preflight); run `superviseOnce`; print each returned line, or `seat-supervisor: nothing to do`;
   exit 1 when `who` fails, since a pass that cannot see the roster saw nothing.
6. **Units** — `systemd/seat-supervisor.service` follows `reaper.service`'s shape (`Type=oneshot`, the
   same `Environment=PATH=`, `ExecStart=@REPO@/bin/supervise-seats`);
   `systemd/seat-supervisor.timer` follows `reaper.timer`'s (`OnCalendar=*:0/2`, `Persistent=true`,
   `WantedBy=timers.target`). `bin/setup` installs the service `write-only` and the timer `enable`,
   after `reaper.timer`.
7. **Docs** — `docs/design/seat-supervisor.md`: the entry points table (the timer, `bin/supervise-seats`,
   the pass), the seat rules table above, the cache root and its two paths, the wake-file contract and
   who writes and removes it, what the pass never does (start a Claude seat, kill anything, touch an
   online seat), the alert repeat rule, and one cost line measured on this box (one pass with two
   seats). `README.md`: one `bin/` line beside `bin/reload-pi-seats`. `structure-trend.md`: one
   snapshot per that file's shape.

**Required test boundary**: rows go through `superviseOnce` with a fixture `SupervisorIo` for the
decision rules, and through `bin/supervise-seats` as a subprocess for the six acceptance rows, against
`tests/helpers/fake-chatd.ts` (a unix socket server answering `who` and `alert` with no `hello`,
recording alert texts) and a tmux server the row starts with `TMUX_TMPDIR=<fixture>`. The `pi` a row's
start finds is `tests/helpers/seat-stub.ts` behind a `PATH` shim: it records one start line, looks up
its seat by `--session` in the fixture map, sends `hello` to the fake chatd (which then reports that
seat online), and waits for `SIGTERM` from the test. No row reaches a real pi, the live chatd, or the
`main` tmux session.

**Behavior and failure matrix** — each row names the mutation that reddens it, run alone:

| Row | Case | Mutation that reddens it |
|---|---|---|
| R1 | `tmuxWindows` parses the five field lines and keeps every pane | drop `pane_current_path` from the format and index the fields positionally |
| R2 | `tmuxIo(fake)` lists exactly the `pi` panes, labelled from the footer else the pane id | filter on `command !== "sh"` |
| T1 | `PERMANENT_SEATS` is the union of `LANES`, `TRIAGE_SEATS`, `PERMANENT_EXTRA`, each name once | drop the dedupe |
| T2 | `PERMANENT_SEATS` contains no project seat (`release-ci`, `pi-config-qa`) | add `"release-ci"` to `PERMANENT_EXTRA` |
| S1 | a permanent pi seat that is down, no wake file, no window → `ensureWindow` then `sendText("pi --session <id>")`, state `startedAt` set | skip the start when there is no wake file |
| S2 | a non-permanent pi seat that is down with no wake file → nothing: no window, no state, no alert | treat every `who` row as permanent |
| S3 | a non-permanent pi seat that is down **with** a wake file → starts, and one alert "`<seat>` was down, starting it" | drop the start line |
| S4 | two passes back to back, the second before any `pi` pane appears → one `sendText` (state grace) | drop the `startedAt` grace |
| S5 | a window whose pane `command` is `pi`, seat still offline → no `sendText`, no `ensureWindow` | check `window === undefined` only |
| S6 | an online seat → no window, no start, no alert; its state entry and its wake file are gone | skip `clearWake` |
| S7 | started, still offline after `GRACE_MS` → one alert naming seat, command and the wake file's absence; a third pass at `+29 min` silent, at `+31 min` alert again | drop the `ALERT_REPEAT_MS` compare |
| S8 | start fails (the fixture's session file is unreadable) → one alert naming the seat, the command and the read error; the same repeat rule | alert without the error text |
| S9 | a permanent name with no `who` row → one alert, and no repeat on the next pass; no start | drop `noSessionAlerted` |
| S10 | a pi row with `session === ""` → one alert naming it, no start | start with the empty session |
| S11 | a down permanent Claude seat → one alert, no window, no `sendText` | start it through the pi path |
| S12 | a down Claude seat that is not permanent and has no wake file → nothing | treat every Claude seat as permanent |
| S13 | `alert` rejects → the pass carries on, prints the failure line, writes the state and exits 0 | let the rejection escape |
| A1 (E2E) | a permanent seat is running and online, the row kills its pid, one pass → the stub starts again on the same `--session` id, and the fake chatd reports it online | skip the start when the window exists |
| A2 (E2E) | a named non-permanent seat, down, its wake file written by the fixture → one pass starts it on its session id, one alert names it, and the wake file is gone once it is online | drop the wake-file removal, or start without the wake file |
| A3 (E2E) | A2's seat with no wake file → the pass does nothing and the stub records no start | treat every row as startable |
| A4 (E2E) | two passes in a row with the stub's file as the observable → one start line in total | drop the pane check **and** the grace together, to show both hold it |
| A5 (E2E) | a down permanent Claude seat in the fixture → one alert, and no stub ever starts | start it |
| A6 (E2E) | the pass env carries `CHATD_SOCKET=/nonexistent/x.sock` and `TMUX_TMPDIR` inside the fixture; the row's fake chatd received both requests and no other socket was opened | point `chatdSocketPath` at `$XDG_RUNTIME_DIR/chatd.sock` |
| A7 | `bin/setup` in a main-checkout fixture writes both units and enables the timer after `reaper.timer` | install the timer with `write-only` |

**Integration contract**: `bin/supervise-seats` is the only caller of `superviseOnce`;
`extensions/lib/triage-seats.ts` is the only home of the seat names; `extensions/lib/reload-seats/tmux.ts`
the only tmux caller; `extensions/lib/chatd-socket.ts` the only socket client. `reload.ts` keeps
`paneState` and `reloadSeats` unchanged.

**Reference patterns**: `extensions/lib/checkout-reaper.ts` and `bin/reap` (a pass and its oneshot
entry), `extensions/lib/run-lock.ts` (the pass lock), `tests/helpers/setup-shims.ts` (a `PATH` shim and
a fake `systemctl`), `tests/reaper-fixtures.ts` (fixture cache dirs under `tmpdir()`).

### Invariants

- `bin/reload-pi-seats` reloads the same panes with the same messages; `tests/reload-seats.test.ts`'s
  existing rows are unedited.
- `permanentSeats()` order and dedupe: lanes, triage seats, extras, first occurrence kept.
- The `main` tmux session is created only when absent, and the pass never changes its current window.
- Every alert that names a start names `pi --session <id>`; every alert names the seat.
- `SEAT_SUPERVISOR_DIR` unset means `~/.cache/seat-supervisor`; tests always set it, and nothing in
  the pass writes outside that root.
- A pass that cannot read `who` exits 1 and writes no state; a pass that cannot write the state file
  exits 1 after its alerts.
- Error handling: `alert` rejections never escape; every other failure is named in the journal.

### Verification Criteria

- `export CHATD_SOCKET=/nonexistent/x.sock` in every command.
- `bash bin/setup` once in the worktree, then `bin/test tests/seat-supervisor.test.ts tests/reload-seats.test.ts
  tests/setup-install.test.ts` for the loop, and `bin/test` (the full suite, under the heavy slot) at
  the tip.
- The two refactor-phase rows (R1, R2) pass at the refactor commit, before the new module exists.
- Each matrix row has its mutation run alone, with the row's own output pasted in the report.
- `python3 scripts/registry_check.py` and `bin/sibling-imports . pi-config` run; the latter's output is
  pasted in the report (this landing adds one agent-chat import, `apps/chatd/config.ts`, which the
  list already carries through the hermeticity row).
- No test enables a systemd unit on the box: the setup rows use `SYSTEMD_USER_DIR`.

### Structural Risks

- [ ] **Test surface**: rows go through `superviseOnce` and `bin/supervise-seats`, never a private
      helper; the six acceptance rows are the subprocess ones (A1–A6).
- [ ] **Recovery logic**: an alert failure is logged, not retried and not swallowed; a failed start is
      retried on the next pass outside the grace, with its error kept.
- [ ] **No unrequested changes**: only the files listed; `deviations_from_spec: none` or a list.
- [ ] **No parallel path**: no second pane walker, no second chatd client, no second seat list, no
      second cache root. If the change needs one, stop and return `REFACTOR FIRST`.

### Context

**Prior work**: chunk A (agent-chat `WO-seat-wake` and the `who`/`alert` access rows) lands the fake
chatd's contract; its worktree is `~/Developer/wt/subagents/agent-chat-7ac77f70fb45`. The order this
implements is `work-orders/WO-seat-supervisor.md`; the plan is `WO-seat-supervisor.plan.md`.

**Upcoming work**: `agent-chat:work-orders/WO-owner-tag-split.md` starts when this lands; it must not
need a change here.

### Completion Report Format

`implement`'s schema: status / invariant_exhaustiveness / files_modified / tests (each new row with its
red-turning mutation and that mutation's output) / structural_checks (each prohibition with its
check's output, then the shared risks) / deviations_from_spec / notes_for_orchestrator, plus
assumptions_made, unexpected_changes, issues_encountered, test_coverage, adversarial_reviews,
review_cap_reached. Add the `bin/sibling-imports . pi-config` output, the measured pass cost, and the
`bin/test` result.
