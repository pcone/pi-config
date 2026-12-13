# WO-pi-background-jobs: pi sessions run long commands in the background and are woken when they finish

Status: **ready**. Queued for the pi-aux seat behind WO-seat-supervisor, 2026-12-14. Integrator: vps-setup.

## Ask

Owner 2026-12-14, relayed by charlie (DM `$GBXCJ7q4Aw6feDIGnJf_VtLkhtrPUavoY9AADuZ_UWs`, relay `$mpmYqDnA30bygkXC-DxA0_raOL_cqcB_lNOG707fphc`): "We should also work out a good system for backgrounding test runs etc so that sessions can keep communicating while waiting on builds and tests".

What prompted it: Jerry ran tfd's full suite as a foreground `bash` call (timeout 2400 s). The run took 30+ minutes, and Jerry could not answer chat during it.

**Tool surface approved.** Owner 2026-12-14, `$zwX6wj16J2oDOMTio_SOSsToo6I0XjOeSt00ZmijFO4` (corrected in `$aVWRGTln0Y2234tpGH6K7wvhT5dBZMqn4WgNg0SqTWs`): "Agree on the background system too". This answers vps-setup's ask to add `bash_background` and `job_output`.

## What exists (checked 2026-12-14)

- **pi's `bash` tool runs in the foreground only.** It has `command` and `timeout`, and no background mode (`pi-coding-agent/dist/core/tools/bash.js`). Claude Code seats already have `run_in_background` and a completion notice.
- **tfd's suite already takes a heavy slot.** `tests/run_tests.py` holds a heavy job for the whole run (`_heavy_slot`, external-tools/010). Jerry's run was in `heavy.slice` with its job lock (pid 774310), so it did not bypass heavy. It ran for 32 minutes because eight heavy jobs shared eight cores (`jobs_at_start` 8, one core each). That is heavy's fair share working as designed, and it is out of scope here.
- **A pi extension can wake an idle session.** `pi.sendUserMessage(text, { deliverAs })` starts a turn on an idle session (agent-chat `extensions/chat/index.ts` uses it for chat mail).

## Mechanism

1. **One extension, `extensions/jobs.ts`, owns the job tools.** It registers two tools:
   - `bash_background { command, cwd? }`: starts the command detached and returns a job id and a log path at once.
   - `job_output { id, tail? }`: returns the status (running, or the exit code) and the log tail.
2. **The job outlives the session's process.** The wrapper runs `setsid sh -c '<command>; echo $? > <dir>/exit'` with stdout and stderr going to `<dir>/log`. `<dir>` is `~/.cache/pi-jobs/<session-id>/<job-id>/`, which also holds `cmd` and `pid`. A `/reload` or restart loses no job.
3. **Completion wakes the session.** The extension watches its session's job dirs and delivers one message per finished job: `[job done] <id> exit=<n> (<duration>) log=<path>` plus the last 20 log lines. On `session_start` it rescans, so a job that finished during a reload is still reported, exactly once (a `reported` marker in the dir).
4. **The prompt says when to use it.** The tool description tells the seat: for a command expected to run longer than about two minutes (a full suite, a release build), use `bash_background`, then keep working or end the turn.
5. **Cleanup.** The checkout reaper's pass removes job dirs over seven days old (`docs/design/checkout-reaper.md`). Add no second sweeper.

## Out of scope, with carriers

- **The cargo lock wait is invisible** (charlie, #bug-triage-tfd `$RA-aUevbIjcDVaOsfYIQ5R-3c5cJUUl5jh29NZixAdU`). Carrier: that triage report, in tfd.
- **Suite contention under heavy:** eight jobs on eight cores. Carrier: WO-heavy-sharing.

## Preparatory refactor

None. The extension is new, and its one shared need, waking an idle session, is pi's `sendUserMessage`, which the chat extension already calls directly.

## Acceptance

- `bash_background` returns within a second for a command that sleeps for 60 seconds. The session answers a chat message while the command runs.
- On exit, the session gets one `[job done]` message with the exit code and log tail, including when the session was idle.
- A `/reload` mid-job loses nothing: the job finishes, and the notice arrives once.
- A failing command reports its non-zero exit code.

## Prohibitions

- No change to pi's built-in `bash` tool.
- No second heavy or slot mechanism. A job that needs cores goes through `heavy` itself, as `run_tests.py` does.
- No Claude process is started or driven (external-tools/013).
