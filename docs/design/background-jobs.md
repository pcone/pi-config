# Background jobs

`extensions/jobs.ts` registers `bash_background` and `job_output`. `extensions/lib/jobs.ts` owns the directory rule and every path under it. The two tools appear in every seat's prompt because `extensions/` is auto-discovered; no settings entry is added. pi's built-in `bash` is unchanged. A job takes no heavy slot and never starts or drives a Claude process.

## Job directory

```
~/.cache/pi-jobs/<session-id>/<job-id>/   { cmd, pid, log, exit, reported }
```

`jobsHome()` is the in-process test override or `os.homedir()`; `jobsRoot()` is `<jobsHome()>/.cache/pi-jobs`. `sessionJobsDir(sessionId)` and `jobDir(sessionId, jobId)` are the only constructors of a job path and validate each segment against `^[A-Za-z0-9][A-Za-z0-9._-]*$`, throwing `jobs: invalid <what> "<value>"`. The watcher, tools and sweep call these; no other module builds a job path.

`cmd` holds the command text verbatim plus one newline and is written first. A dir without `cmd` is not a job: the watcher skips it, `job_output` throws naming it, and the sweep removes it as stale. `cmd`'s mtime is the start time. `log` is created at start and takes stdout and stderr. `pid` holds the wrapper's pid. `exit` holds one integer in `0..255`, written by the wrapper. `reported` holds an ISO timestamp, written by the reporter before it sends.

## Start and status

`startJob({sessionId, command, cwd})` checks `cwd` with `stat` before creating anything, then creates the dir, writes `cmd`, opens `log`, and spawns `setsid sh -c 'sh "$1/cmd"; printf "%s\n" $? > "$1/exit"' sh <dir>` with stdout and stderr on the log fd. `$0` is `sh` and `$1` is the dir, so a command with either quote kind needs no escaping. `detached` is not set: setsid would fork and the recorded pid would name the process that exits. The parent closes its fd after the spawn and unrefs the child, so the session process can exit while the job runs. It waits for the spawn event for the pid. A spawn error removes the dir and throws; a job that never started is not a job. The job id is a UTC timestamp and four lowercase hex digits, unique within the session.

`readJob({sessionId, id})` reads only files. No dir or unreadable `cmd` throws naming the job and path. No `exit` is `{state: "running", elapsedMs}`, where elapsed is now minus `cmd`'s mtime. An `exit` that is not one decimal integer in `0..255` (leading zeros accepted) throws naming the job, the file and its content. A valid exit is `{state: "exited", code, durationMs}`, where duration is `exit`'s mtime minus `cmd`'s mtime. Every reader of `exit` either reports running or throws; none invents a status.

`readTail(file, n)` reads at most the last 256 KiB, drops a first line that started mid-file and one trailing empty element, then returns the last `n` lines. An unreadable log throws naming it. `formatDuration` floors at zero and renders `<1 s` as one decimal, `<1 min` as seconds, `<1 h` as minutes and seconds, and hours and minutes above that.

## Tools

`bash_background { command, cwd? }` says in its description that commands expected to run longer than about two minutes (a full test suite, a release build) belong here, and that the session is woken when they finish. Its guideline keeps a command whose output the next step needs in `bash`. `cwd` defaults to the session cwd. It returns `job <id> started (pid <pid>)`, the log path and `job_output id=<id> for status`, with `{id, pid, logPath}` in details.

`job_output { id, tail? }` defaults `tail` to 40, clamps it to `1..1000`, and rejects a non-integer. A running job answers `job <id> running (<elapsed> elapsed)`; a finished one answers `job <id> exit=<code> (<duration>)`. Both then print the log path, `--- last <k> lines ---` and the tail. Details are `{id, state, exit?, logPath, tail}`. Tool throws become `isError` with the throw's message, including an id that fails segment validation. Both tools take the session id from `ctx.sessionManager.getSessionId()`.

## Completion

`reportFinishedJobs({sessionId, send})` is the only reporter. A missing session dir returns no ids: a session that never started a job has nothing to report. Job dirs are read in name order, which is creation order by the id's timestamp prefix. Each dir with `cmd` and `exit` but no `reported` produces one notice:

```
[job done] <id> exit=<n> (<duration>) log=<path>
<last line of the log>
…
```

The notice carries the last 20 log lines and nothing else. An `exit` that is not one integer throws at the first such dir; the tick catches it, leaving that dir and every dir sorting after it in the session unreported until the file is fixed or the seven-day sweep removes them. No separate error surface exists. The reporter writes `reported` before sending. `send` is fire-and-forget: a notice pi refuses is reported by pi's own error path and is not re-sent. Marking first means a process killed between mark and send loses one notice at most; marking after would duplicate notices on every kill in that window. The log and `exit` stay, so `job_output` still answers.

`extensions/jobs.ts` runs one 1000 ms, unref'd interval per session. Each tick reports, and clears the interval when nothing was reported and no unreported running job remains. A throw from a read is caught there; a later tick reports the dirs left unmarked. `bash_background` arms the interval when it starts a job: a session that starts a job has no reload to arm it. `session_start` rescans once and arms the interval only for an unreported running job, so a job that finished during a reload is reported exactly once. `session_shutdown` clears the interval.

## Cleanup

`dropOldJobDirs({cutoffMs, root?})` uses the reaper's shared `treeNewestWithin` probe to remove a job dir whose newest file mtime is at or before the cutoff, then removes a session dir left empty. A missing root removes nothing. The shared newest-file probe treats an uninspectable dir as stale; a failed removal is a `problems` entry naming the path and the dir stays. The step never throws. The checkout reaper's one pass calls it with `cutoffMs = Date.now() − IDLE_DAYS * 86_400_000`, sets `report.jobsDropped` and appends its problems. There is no second sweeper, timer, lock or `bin/` script for jobs. `docs/design/checkout-reaper.md` is the pass's home.
