# Checkpoint tools

`extensions/checkpoint.ts` registers `checkpoint`, `checkpoint_fork` and `wait_for`. Archives live under `.pi/checkpoints/`. Shared helpers: `extensions/lib/read-tracking.ts` (read-window tracking: path normalization, window merging, per-file `{offset, limit, mtimeMs, size}` regions that feed the staleness guard, and the preserved-tail scan). `wait_for` and the wait state: `docs/design/checkpoint-waits.md`.

## `checkpoint(summary{goal,filesTouched,decisions,triedAndFailed,constraints}, nextSteps?, continue?, relevantPaths?)`

Archives the current session to `.pi/checkpoints/session-<id>-<timestamp>.jsonl` (+ `.meta.json`, thinking stripped), overrides compaction with the supplied summary, and continues with `nextSteps` as the kickoff prompt. Compaction fires at the turn's end, never inside the tool call.

`continue` unset continues unless a lane wait is pending; `true` and `false` override (`docs/design/checkpoint-waits.md`).

### Summary

`summary` is a fixed schema and every field is required: `goal`, `filesTouched`, `decisions`, `triedAndFailed`, `constraints`.

- Each `triedAndFailed` entry names an approach tried, what happened and why it failed. The fresh window retries what it is not told about.
- An empty field is the literal `"none"` or `["none"]`, never an omitted field or `[]`.
- A checkpoint with neither a decision nor a failed approach is rejected: nothing to resume.
- Every violation comes back in one tool error and lands nothing.

One renderer turns the fields into the sectioned text that the compaction window, the meta and the fork message all receive, with `nextSteps` as its `Next:` slot.

The compaction's stored summary is that text verbatim, then a machine block of facts only tooling knows:

- the git ref: branch, short HEAD, clean or dirty, ahead-behind from the upstream;
- the files read and modified, merged across preceding checkpoints;
- the archive path with its `rg` hint;
- the injected file block;
- tokens before, and `after: unknown` (pi estimates the after count only once the entry exists; the notify and the meta carry it).

### Meta

The meta carries the structured fields, the authored summary, the context tokens before compaction, pi's estimate after it, and the git binding. `git` is `null` outside a repo: a checkpoint never fails or waits on git.

### `relevantPaths`

Entries are re-read from disk after compaction. Only the line ranges actually read this session are injected, behind a one-line header saying the block is a checkpoint-time snapshot of ranges chosen from an earlier read.

The block names every requested path with its outcome:

- already in the preserved tail;
- over budget;
- changed since the read (re-read instead of a stale window);
- never read through the read tool (re-read after compaction).

The block rides the summary, so `continue: false` keeps the file context too.

## `checkpoint_fork(newCwd, summary{…same schema…}, nextSteps?, continue?, relevantPaths?)`

Stages a fork into `newCwd`, which must exist. The switch happens on the next `/go`.

- Archives the source session. The meta binds the source cwd's git ref and records `newCwd`.
- Creates a session file in the target cwd with the rendered summary as its initial context.
- Injects `relevantPaths`, read from the source cwd, into the new session.
- Writes a pending manual wait onto the new session's branch as a `checkpoint-wait` entry (decision `checkpoint/003`, ruling 4). Derived waits do not travel, since each belongs to a process and a source.
- Writes nothing to the old session.
