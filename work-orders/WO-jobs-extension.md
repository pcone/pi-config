# WO-jobs-extension — background jobs: `bash_background` and `job_output`

Status: **ready**. Implements `work-orders/WO-pi-background-jobs.md` (read it first: it is the Ask and the Mechanism of record, and this order pins the mechanism only where that one leaves a choice).

## Metadata

- **work_order_id**: WO-jobs-extension
- **parent_plan_id**: WO-pi-background-jobs
- **sequence_position**: 1 of 1
- **routed_to**: implement
- **invariant_exhaustiveness**: implicit
- **priority**: normal
- **estimated_complexity**: complex
- **review_policy**: required

### Task Summary

**One-sentence description**: A pi session starts a long command detached, keeps answering, and is woken once with the exit code and log tail when the command finishes.

**Goal**: `extensions/jobs.ts` (two tools and the completion watcher), `extensions/lib/jobs.ts` (the job directory rule, start, read, report, sweep), one cleanup call in the reap pass, the docs, and the rows that pin every acceptance row.

### Premise

`spawn("setsid", …)` with stdout/stderr on files returns to the caller immediately, and the detached wrapper keeps running and writes its exit file after the pi process that started it is gone. Probe: a throwaway script in `/tmp` that spawns `setsid sh -c 'sleep 2; printf 7 > <dir>/exit'`, exits its parent at once, and is checked after 2 s for `7` in `<dir>/exit`. Falsified → stop with `PREMISE FALSIFIED` and the probe's output; nothing lands.

Second fact the mechanism needs, already used in-tree: `pi.sendUserMessage(text, { deliverAs: "followUp" })` starts a turn on an idle session (`extensions/checkpoint.ts`, the checkpoint kickoff; agent-chat `extensions/chat/index.ts` `deliverOnce`). If a probe shows it does not, that is `PREMISE FALSIFIED` too.

### Preparatory refactor

**`none`.** The extension is new. The only existing structure it joins is the reap pass's cleanup chain, which already takes one step per directory of cruft (`dropIdleNotesBuildOutput` → `{dropped, problems}`, `report.notesDropped`); the jobs sweep is a second step of that shape, not a second pass, not a second lock, not a timer of its own (`docs/design/checkout-reaper.md` § Entry points). The two steps are different rules over different roots — notes: `CACHEDIR.TAG` + 4 h + a cwd probe; jobs: one root, seven days — so a shared implementation would have to branch on which rule applies, which is the parallel-path shape this order forbids in reverse.

### Rulings

- Owner 2026-12-14 `$zwX6wj16J2oDOMTio_SOSsToo6I0XjOeSt00ZmijFO4` (corrected in `$aVWRGTln0Y2234tpGH6K7wvhT5dBZMqn4WgNg0SqTWs`): **"Agree on the background system too"** — approves the tool surface `bash_background` and `job_output`, no more (quoted in the spec order § Ask).
- Owner 2026-12-14, relayed by charlie (DM `$GBXCJ7q4Aw6feDIGnJf_VtLkhtrPUavoY9AADuZ_UWs`): **"We should also work out a good system for backgrounding test runs etc so that sessions can keep communicating while waiting on builds and tests"**.
- **Author's choices** (this order's orchestrator, not the owner): the module split, the on-disk file layout, the job-id encoding, the tail cap, the timer interval and lifetime, the marker-before-send ordering, the exact tool-result and notice strings, and the `_testSetJobsHome` seam. All are in § Pinned before dispatch and are open to review as ordinary design choices. The tool surface, the job directory path, the wrapper shape, the notice line and the cleanup owner are the spec's, not mine, and change only by an owner ruling.
- **Rejected alternatives** — owner-rejected, do not propose or land: changing pi's built-in `bash` tool; a second heavy or slot mechanism; starting or driving a Claude process (external-tools/013). Each is repeated under § Prohibitions with the check that shows it holds.

## Scope

**Invariants** (the blast radius):

- pi's built-in `bash` tool keeps its behaviour. It lives in `node_modules`; nothing here shadows, wraps or re-registers it.
- The reap pass stays the only sweeper of anything under a cache root: one call added to its chain, no timer, no `bin/` script, no lock of its own.
- `heavy` keeps sole ownership of core-bound work. A job takes no slot and knows nothing about `heavy` (owner-approved scope: the honest fix for heavy's fair share is WO-heavy-sharing, not this order).
- Every session's existing tools and prompts keep working. `extensions/` is auto-discovered, so the two new tools do appear in every seat's prompt: that is the approved surface, and it is the only prompt change.
- A job survives `/reload` and a pi restart with nothing lost: no state about a job lives only in memory.

**Files expected to change** (guidance, not a limit):

- `extensions/lib/jobs.ts` (new) — the job directory rule, `startJob`, `readJob`, `reportFinishedJobs`, `readTail`, `formatDuration`, `formatJobDone`, `dropOldJobDirs`, `_testSetJobsHome`.
- `extensions/jobs.ts` (new) — registers `bash_background` and `job_output`; `session_start` rescan; the 1 s tick that reports only what is unmarked; `session_shutdown` clears it.
- `extensions/subagent-async/reap-pass.ts` — one call to the jobs step beside the notes step, its result into the report.
- `extensions/lib/checkout-reaper.ts` — `jobsDropped` on `ReaperReport`, its row in `formatReport`, its count in `describePassRemovals`, its line in `summarizeReport`.
- `docs/design/background-jobs.md` (new) — the rules and why.
- `docs/design/checkout-reaper.md` — § Job dirs, the entry-point table's line, the report field.
- `README.md` — two bullets (`extensions/jobs.ts`, `extensions/lib/jobs.ts`), in the existing list's voice.
- `tests/background-jobs.test.ts` (new).

**Files to read (reference only, do not modify)**:

- `extensions/lib/notes-build-output.ts` and `extensions/subagent-async/reap-pass.ts` — the shape a cleanup step returns (`{dropped, problems}`) and where the report is written again with it.
- `extensions/lib/checkout-reaper.ts` `IDLE_DAYS`, `reaperHome`, `formatReport`, `describePassRemovals`, `summarizeReport` — the seven-day constant this step reuses and the report's three renderers.
- `extensions/checkpoint.ts` (`pi.sendUserMessage` kickoff) — the wake's call shape.
- `extensions/bug-triage.ts` (module shape: a `default export function (pi: ExtensionAPI)`, a name compare, no work outside its seat) and `extensions/lib/checkout-reaper.ts`'s `_testSetReaperHome` — the test-seam precedent.
- `tests/reap-pass.test.ts` — the temp-home + `_testSet*(undefined)` teardown pattern for a row that drives a pass.

**Files NOT to modify**:

- `node_modules/@earendil-works/pi-coding-agent/**` — pi's own `bash` tool (Prohibition 2).
- `extensions/lib/build-output-reaper.ts`, `extensions/lib/notes-build-output.ts` — other sweeps; no unification is in scope.
- `bin/heavy`, `bin/heavy_slot.py`, `systemd/heavy.slice` — the slot mechanism.
- `settings.json` — `extensions/` is auto-discovered, so no entry is needed; this order adds none (`git diff --stat <base> -- settings.json` is empty).
- `APPEND_SYSTEM.md`, `agents/*.md`, `extensions/rules.ts` — the order adds a tool, not prompt law. If the tool description alone does not steer a seat (§ Implementation 5's wording), report the finding; do not write a rule.

**Out of scope**: the cargo lock wait's invisibility (carrier: tfd's triage report in `#bug-triage-tfd`, `$RA-aUevbIjcDVaOsfYIQ5R-3c5cJUUl5jh29NZixAdU`); eight jobs on eight cores (carrier: WO-heavy-sharing); a stop/cancel surface for a job; notifying chat or peers that a job finished; Claude Code's `run_in_background`; job dirs for a session that never started one.

## Prohibitions

Each answers with a check at the tip. Breaking one is a departure.

1. **No third tool, and no parameter beyond the approved two signatures.** `bash_background { command: string, cwd?: string }`, `job_output { id: string, tail?: number }`. Check: `rg -n "name: \"" extensions/jobs.ts` prints two lines; the two `Type.Object({...})` blocks list exactly those keys.
2. **No change to pi's built-in `bash`.** Check: `git diff --stat <base> -- 'node_modules/**' settings.json` is empty, and `rg -n "pi\.registerTool\(\{[^}]*name: \"bash\"" extensions/` finds nothing.
3. **No second heavy or slot mechanism.** Check: `rg -ni "heavy|slot" extensions/jobs.ts extensions/lib/jobs.ts` prints nothing.
4. **No Claude process started or driven.** Check: `rg -ni "claude" extensions/jobs.ts extensions/lib/jobs.ts` prints nothing.
5. **No second sweeper.** Check: `rg -n "pi-jobs" extensions/ bin/ --glob '!extensions/lib/jobs.ts'` names only `extensions/subagent-async/reap-pass.ts`, plus `rg -n "setInterval|setTimeout" extensions/lib/jobs.ts` prints nothing.
6. **No fallback that treats a missing exit file as failure, and none that manufactures a status.** Check: row R7 and `rg -n "exit" extensions/lib/jobs.ts` read at the diff — every reader of `exit` reports "running" or throws naming the job.
7. **One reporter.** Check: `rg -n "sendUserMessage" extensions/jobs.ts` prints one line.
8. **No new environment variable, config key, CLI flag or slash command.** The test seam is an in-process function (`_testSetJobsHome`), as `_testSetReaperHome` is. Check: `rg -n "process\.env" extensions/jobs.ts extensions/lib/jobs.ts` prints nothing.
9. **No raw console call.** `tests/no-raw-console.test.ts` globs `extensions/**/*.ts`, so it covers the new files; it must stay green.

## Implementation Specification

Rules to record in `docs/design/background-jobs.md` as the normative text; the code implements them.

### 1. One home for the directory rule (`extensions/lib/jobs.ts`)

```
~/.cache/pi-jobs/<session-id>/<job-id>/   { cmd, pid, log, exit, reported }
```

- `jobsHome()` = `_testSetJobsHome` override ?? `os.homedir()`; `jobsRoot()` = `join(jobsHome(), ".cache", "pi-jobs")`; `sessionJobsDir(sessionId)` and `jobDir(sessionId, jobId)` are the only constructors of a job path, and both validate their segment against `^[A-Za-z0-9][A-Za-z0-9._-]*$`, throwing `jobs: invalid <what> "<value>"` otherwise. No other module builds a job path — the tools, the watcher and the sweep all call these.
- `cmd` holds the command text, exactly as given, one trailing newline. It is written **first**: a directory with no `cmd` is not a job (a creator died between `mkdir` and the write). The watcher skips it; `job_output` on it throws naming the job; the sweep removes it like any other stale dir.
- `cmd`'s mtime is the job's start time. `log` is created at start. `pid` holds the wrapper's pid. `exit` holds the command's status, one integer, written by the wrapper. `reported` holds an ISO timestamp, written by the reporter before it sends.

### 2. `startJob({sessionId, command, cwd}) → Promise<{id, dir, logPath, pid}>`

Order, each step failing hard (throw, and the tool returns `isError`):

1. `id = jobId()` — `<YYYYMMDDTHHMMSS in UTC>-<4 lowercase hex>`, unique within the session.
2. `mkdirSync(dir, {recursive:true})`, then write `cmd`.
3. Open `log` append-create; `spawn("setsid", ["sh", "-c", 'sh "$1/cmd"; printf "%s\\n" $? > "$1/exit"', "sh", dir], { cwd, stdio: ["ignore", fd, fd] })`, close the parent's fd after the spawn, `child.unref()`. Do **not** pass `detached: true`: the child would already be a session leader and `setsid` would fork, leaving the recorded pid naming a process that exits. `$0` is `sh` and `$1` is the job dir, so a command containing quotes needs no escaping.
   - **Superseded in part** (owner 2026-12-23, `docs/reviews/tooling.md` TL15): the wrapper writes the status to `.exit.tmp` and renames it to `exit` (`printf … > "$1/.exit.tmp"; mv "$1/.exit.tmp" "$1/exit"`), so a reader sees no `exit` or a complete one. The `;` keeps a failed write surfacing as a bad `exit`. `docs/design/background-jobs.md` states the current write.
4. Await the spawn event (`once(child, "spawn")` raced against `error`) for the pid; write `pid`. An `error` (bad `cwd`, no `setsid`) removes the job dir and throws — a job that never started is not a job.
5. Validate `cwd` with a `stat` before step 2, so the common failure leaves no directory.

### 3. `readJob({sessionId, id}) → {state:"running", elapsedMs} | {state:"exited", code, durationMs}`

- No directory, no `cmd`, or an unreadable one: throw `jobs: no job <id> in this session` / `jobs: job <id> has no cmd`, naming the path. Never an empty result.
- No `exit`: `running`, `elapsedMs = now − cmd.mtimeMs`.
- `exit` must parse as an integer in `0..255`; anything else throws naming the file and its content (a wrapper that half-wrote is a bug to surface). `durationMs = exit.mtimeMs − cmd.mtimeMs`.

### 4. `reportFinishedJobs({sessionId, send}) → Promise<string[]>`

The only reporter. Reads the session dir (`ENOENT` → `[]`: a session that started no job has nothing to report — that is not an unreadable job dir), takes the job dirs in name order (the id's timestamp prefix makes that creation order), and for each with `cmd`, `exit` and no `reported`:

**Amended 2026-12-14 (orchestrator), answering the implementer's Q-jobs-a:** §4 as first dispatched had the reporter delete `reported` and retry when sending failed. That arm has no producer: the wake is `pi.sendUserMessage`, typed `void` on `ExtensionAPI` and wired to swallow rejections into pi's error path, so a refused notice cannot reach this module. The retry was this order's addition, not the spec's — `WO-pi-background-jobs.md` §3 asks for one message per finished job and a `reported` marker, which the shape below keeps. The seam is `(text: string) => void`, the `as Promise<void>` cast goes, and no `catch` exists to be unreachable.

1. Build the message with `formatJobDone` (`JOB_DONE_TAIL_LINES = 20`).
2. Write `reported` **before** sending. `send` is `(text: string) => void`: `pi.sendUserMessage` is fire-and-forget (`ExtensionAPI.sendUserMessage(): void`, `dist/core/extensions/types.d.ts`; the `Promise<void>` shape belongs to `ReplacedSessionContext`, a different interface), so nothing here can observe a refused notice. Mark, send, return the id — no `try`/`catch`, no marker deletion, no retry. Marking first is what makes a reload that kills the process between the two lose at most one notice, while the log and exit file remain and `job_output` still answers; marking after would duplicate the notice on every kill in that window. A refused notice is pi's own error path's to report.
3. Return the reported ids.

`formatJobDone` produces exactly the spec's line, then the tail lines, one per line, nothing else:

```
[job done] <id> exit=<n> (<duration>) log=<path>
<last line of the log>
…
```

`readTail(path, n)`: read at most the last 256 KiB, drop a first line that started mid-file, drop one trailing empty element, return the last `n` lines. Unreadable → throw naming the path.

`formatDuration(ms)` (ms floored at 0): `<1000` → `0.4s` (one decimal); `<60 000` → `12s`; `<3 600 000` → `1m 3s`; else `2h 5m`.

### 5. `extensions/jobs.ts` — tools and the watcher

- `bash_background`: after `startJob` returns, call `ensureWatcher(ctx)` **before** returning the result, so a job started in a live session is reported by that session's tick. Description says what it is and when to use it — *for a command expected to run longer than about two minutes (a full test suite, a release build), start it here and keep working or end the turn; the session is woken when it finishes*. `promptGuidelines` adds the complement: a command whose output the seat needs before its next step stays in `bash`. `cwd` defaults to the session's cwd (`ctx.sessionManager.getCwd()`), as `bash` does. Result text: `job <id> started (pid <pid>)`, `log <path>`, and the line `job_output id=<id> for status`. `details: {id, pid, logPath}`.
- `job_output`: `tail` defaults to 40, clamped to `1..1000`; a non-integer is an error. Result text for a running job: `job <id> running (<elapsed> elapsed)`, then `log <path>`, then `--- last <k> lines ---` and the tail. For a finished job: `job <id> exit=<code> (<duration>)` and the same two sections. `details: {id, state, exit?, logPath, tail}`. Every throw from `readJob` becomes `isError: true` with the throw's message.
- Both tools take the session id from the execute `ctx.sessionManager.getSessionId()`.
- Watcher: `ensureWatcher(ctx)` captures the session id, starts a 1000 ms `setInterval` (`unref()`d) if none runs, and each tick calls `reportFinishedJobs({sessionId, send: (text) => pi.sendUserMessage(text, {deliverAs: "followUp"})})`; when it reports nothing and no job dir of this session is unreported-and-running, it clears the interval. A throw from the tick's reads is caught by the tick (nothing to warn into without a ctx) and the next tick reports the dirs left unmarked (§4, fire-and-forget).
- `session_start`: capture the session id, run one `reportFinishedJobs` (the rescan), and `ensureWatcher` only if that left an unreported running job. This is what makes a job that finished during a reload report exactly once.
- **Amendment 2026-12-14 (orchestrator):** §5 as first dispatched armed the watcher only from `session_start`, which runs before the session holds any job, so a job started in the session was never reported until a reload. The spec order §3 ("The extension watches its session's job dirs and delivers one message per finished job") and acceptance 2 ("On exit, the session gets one `[job done]` message … including when the session was idle") require the tick to cover a job this session started, with no reload. `bash_background` therefore arms it (the bullet above), and row R13 pins the production order. The reviewer's F14 found this; the gap was the order's, not the implementer's.
- `session_shutdown`: clear the interval.

### 6. Cleanup (`dropOldJobDirs`) and the reap pass

- `dropOldJobDirs({cutoffMs, root?}) → Promise<{dropped: string[], problems: string[]}>`: for every job dir whose newest file mtime is `<= cutoffMs`, remove it recursively; then remove a session dir left empty. A removal failure is a `problems` entry naming the path, and that dir stays. Shape and error handling copy `dropIdleNotesBuildOutput`'s.
- `reap-pass.ts` `chain()`: call it beside the notes step with `cutoffMs = Date.now() − IDLE_DAYS * 86 400 000` (imported from `extensions/lib/checkout-reaper.ts` — the seven-day rule keeps one home), set `report.jobsDropped`, push its `problems`.
- `checkout-reaper.ts`: `jobsDropped?: string[]` on `ReaperReport` (absent when the general pass ran alone, like `notesDropped`); a `job dirs dropped (n):` section in `formatReport`; a `dropped job dir(s)` clause in `describePassRemovals`; a `job dirs dropped` count in `summarizeReport` when non-zero.

## Behavior and failure matrix

Rows live in `tests/background-jobs.test.ts`, each in a temp home via `_testSetJobsHome` (cleared in `afterEach`), no real model call, no live `~/.cache`. Duration controlled by the fixture: `exec sleep 60` (killed by pid in teardown, so the suite does not wait), `printf`, `exit N`.

| row | case | mutation that reds it alone |
|---|---|---|
| R1 | `bash_background` with `exec sleep 60` returns in < 1000 ms with an id and log path; `cmd`, `pid`, `log` exist; the process is alive; the log path is under the temp home (acceptance 1: the session is free while the command runs) | await the child's close before returning |
| R2 | a `printf` job, then `reportFinishedJobs`: exactly one message, `^\[job done\] <id> exit=0 \(\d` and the log path; a 30-line log yields exactly its last 20 (acceptance 2) | report every finished job without writing/reading `reported` |
| R3 | the notice arrives with no turn running: a fresh module state, no tool call in this process, one `reportFinishedJobs` → one message (acceptance 2, idle) | require a captured session-start ctx before reporting |
| R4 | reload mid-job: start a job, build a second reporter instance against the same session dir, let the job finish, report → exactly one message; a rescan after it → none (acceptance 3) | delete the `reported` check in the mark loop |
| R5 | `exit 3` → the notice says `exit=3`, and `job_output` says `exit=3` (acceptance 4) | hard-code `exit=0` in `formatJobDone` |
| R6 | `job_output` on an unknown id → `isError`, message names the id; on `../x` and on `a/b` → `isError`, nothing created inside or outside the root | return a "no such job, empty log" result |
| R7 | `job_output` on a job with `cmd`+`log` and no `exit` → running, no failure, elapsed ≥ 0 | report `exit=?`/failure when `exit` is missing |
| R8 | the sweep: two job dirs backdated 8 days and one fresh → the two go, the fresh stays; an emptied session dir is removed; the report carries `jobsDropped` and `formatReport` names it; a dir it cannot remove is a `problems` entry | drop the sweep call from `chain()` |
| R9 | a nonexistent `cwd` → `isError` naming it, and no job dir is left behind | let the spawn error leave the dir and return success |
| R10 | `tail: 5` returns 5 lines; no `tail` returns at most 40; `tail: 0` and `tail: 5000` are errors/clamped as the spec says | ignore the `tail` argument |
| R11 | surface: two tools, `bash_background` params exactly `{command, cwd?}`, `job_output` params exactly `{id, tail?}` | add a third tool |
| R12 | a command whose text contains both quote kinds (`sh -c 'echo "it'"'"'s"'`) runs and its exit is reported, so the wrapper needs no escaping | inline the command into the `-c` string |
| R13 | production order, no reload: `session_start` on a session with no job → `bash_background` a `printf` job → wait past one tick → exactly one `followUp` notice naming the job, and the interval is cleared afterwards | drop `ensureWatcher(ctx)` from `bash_background.execute` (F14) |
| R13b | a `send` that throws leaves the job marked, so a later rescan sends nothing (the marker precedes the send) | write `reported` after `send` instead of before |

R11/R12/R13 need the tools' `execute` driven through a captured `pi` (`registerTool`/`on` stub); R2–R8 drive `extensions/lib/jobs.ts` directly. Total added wall time ≤ ~4 s.

## Verification Criteria

- `bin/test tests/background-jobs.test.ts` green; each new row's red run (mutation applied, that row alone) shown in the report.
- `bin/test tests/reap-pass.test.ts tests/checkout-reaper.test.ts tests/no-raw-console.test.ts` green (the touched existing rows).
- `pair the docs`: `docs/design/background-jobs.md` and `docs/design/checkout-reaper.md` describe what the code does, with no forward-looking claim.
- `git status` clean of scratch copies: no draft work orders, no notes, no probe scripts committed.

## Structural Risks

- [ ] **Test surface**: rows drive the registered tools' `execute` and the lib's public functions, not internals reached around them.
- [ ] **Recovery logic**: the marker precedes the send, so no path reports twice and a reload reports a finished job once; a refused notice is pi's error path's to report (§4 amendment), and a throw from a tick's reads leaves the unmarked dirs for the next tick.
- [ ] **No unrequested changes**: nothing outside § Scope's file list, or `unexpected_changes` says why.
- [ ] **No parallel path**: no second sweeper, no second reporter, no second job-path constructor. If one is needed, stop and return `REFACTOR FIRST`.

## Completion Report Format

`status / invariant_exhaustiveness / files_modified / tests (each new row with the mutation that reds it, run alone) / structural_checks (each of the 9 prohibitions with its check's output, then the four shared risks) / deviations_from_spec / notes_for_orchestrator`, plus `assumptions_made / unexpected_changes / issues_encountered / test_coverage / adversarial_reviews / review_cap_reached`. `deviations_from_spec` is `none` alone or a list of departures, nothing after `none`.

### Q-jobs-a — resolved 2026-12-14 by the order's author

**Not an owner question.** The retry was this order's addition, not the spec's: `WO-pi-background-jobs.md` §3 asks for one message per finished job and a `reported` marker, and says nothing about a failed delivery. The implementer's finding stands — `pi.sendUserMessage` is `void` on `ExtensionAPI` and swallows rejections, so no rejected send can reach the reporter, and the `as Promise<void>` cast was a false claim about the API. Shaping it away is closing a fallback on the change's own path, which no ruling is needed to allow.

Taken: **option (a)**, in the §4 amendment above — the seam is `(text: string) => void`, the cast goes, the marker is written before the send and the `catch` is deleted. Nothing owner-approved changes; the wake's shape, the notice text and the marker are the spec's and stay. Option (b) — a promise-returning wake API in pi — is a pi-side order, not this one, and no such order exists yet.
