# WO: the reaper removes build output nothing will use again

Slug-only until dispatch. Status: **plan**, 2026-12-04; D4 ruled 2026-12-07. Evidence: `~/Developer/notes/disk-cruft/report.md` (inventory, producers, R1–R9).

## Rulings carried

- **Recommended set** (owner 2026-12-04, `$g-w3kuw0OzcUBULiVjt4L1twjkLHEXseG3VuAqBO1Bk`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "agree on recommended"), to vps-setup's list: R2 drop the build output of landed work after 1 day idle (recommended); R3 turn off cargo's incremental cache (not yet: measure first); R4 cap the shared cargo cache at 15 GB (recommended); R7 no build output under `notes/`, large notes folders flagged, never auto-deleted (recommended).
- **R4 narrowed** (owner 2026-12-04, `$sPvGbqrXV57WnRIXiyt7YBVGn5VfLjOgzrFRo0y7Q1o`: "we don't want to lose the shared cargo cache"). No size cap: the 9 live clones hold 17 of its 24 GB. R4 removes only `~/.cache/cargo-target/<clone>` folders whose clone no longer exists (7 folders, 7.1 GB on 2026-12-04).
  - Recorder's reading (vps-setup): a folder is "gone" when no `~/Developer/<name>` or `~/Developer/wt/<name>` checkout exists; told to the owner in the same thread.

- **"Landed" for R2 is "every commit pushed"** (owner 2026-12-04, `$-ndGLl9fru9z-t0lD__fdP2U0MxFSSBqWQRJR1pRiIY`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "agree"), to vps-setup's (a) pushed counts (recommended) over (b) merged only: a pushed but unmerged branch idle a day also loses `target/`; only a rebuild is at stake. The reaper's existing gate 2 (every commit on a remote ref) is the check.

## Stages

1. **D1 (pi-config reaper):** R2 and R4 in `checkout-reaper.ts` / `build-output-reaper.ts`, reusing their probes (`removeWorktreeTarget`, `enforceCargoTargetBound`, `planCargoBound`). R2: a landed, clean, nothing-unpushed, process-free tree idle 1 day loses `target/`; the tree itself keeps the 7-day rule. R4: gone-clone folders removed; no cap.
2. **D2 (pi-config rule + report):** R7 in APPEND_SYSTEM § Scratch locations (no cargo target under `notes/`) and a reaper report row per `notes/<topic>` over 500 MB idle N days, never deleted.
3. **R3** measured 2026-12-17 ([docs/investigations/cargo-incremental-2026-12.md](../docs/investigations/cargo-incremental-2026-12.md)): off saves 1.35 GB a worktree and adds about 23 s to each rebuild after an edit. Ruled (owner 2026-12-17, `$pFtlwp32brfzRfox3bvA9FzlYGRn_8sLlXZFRP_juIY`: "Agree", to keep it on): incremental stays on; R3 is closed with no work.

## D3: finished trees are removed whole (ruled 2026-12-04)

- **(a)** (owner 2026-12-04, `$Np2MA0pGzePvio3mEnhzMZuYSxByEBEiI8Pjb7JGo28` in `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "Agree on a"), after he asked "Finished worktree dirs should just be completely cleaned out, no? Assuming their work is merged in with mainline on completion?" (`$JGbTXSo2ZsOlkpo_r0aa2uZqujUVQ5dx4lM8UvnX_JI`), to vps-setup's options: (a) remove the whole tree once its work is merged into mainline, it is clean, and nothing has touched it for a day; the existing no-process and nothing-unpushed gates still apply; one "is it in mainline" git check per tree (recommended); (b) the same with no idle wait; (c) keep the 7-day rule.
  - Recorder's reading (vps-setup): "merged into mainline" = the tree's HEAD is an ancestor of the remote mainline (`origin/<default branch>`); the 1-day idle reuses `TARGET_IDLE_DAYS`'s file-mtime rule. Supersedes decision 051's 7-day idle for merged trees; an unmerged tree keeps the 7-day rule.

## D4: hourly passes, a 4-hour wait, notes build output, action at 80% (ruled 2026-12-07)

- **Ruling** (owner 2026-12-07, `$H0QRe6eJ3-MZ7Hkz5-Q16je-z4Ut1IT9y2eVpG4X3BU`: "This sounds good to me"), after he asked "Our disk space issues are getting pretty dire, please prioritize long term solutions" (`$j5uPE568tl205OFeCriDRW5KPyoFHPx9eSPPQb4OQVE`). It answers vps-setup's plan, which asked "OK to build 1–4, with 4 hours as the wait in 2 and 3?":
  1. The reaper runs every hour, not only at a pi session start, with the same gates.
  2. A landed checkout (every commit pushed, R2) idle 4 hours loses its `target/`, and a merged one is removed whole (D3). This supersedes R2's and D3's 1 day.
  3. Build output under `notes/` goes after 4 hours idle; text notes stay. This supersedes R7's "never auto-deleted" for build output only. A notes folder itself is still never deleted.
  4. When chatd's disk watch crosses 80%, the box runs the reaper at once, then DMs whoever owns the largest remaining checkouts. The 80/90 alarm itself stays (decision `settings/011`).
  5. R3 (cargo's incremental cache off) still waits on a measurement. vps-setup brings numbers, with charlie.
  6. A bigger disk only if 1–4 are not enough.
- **Holding now:** D4 1–4 built and live on 2026-12-07 (pi-config 411cc03, 99e13a5, 7db5265; agent-chat 59271d0). R3 unmeasured. S5 and S6 open.
- **Evidence** (vps-setup, 2026-12-07): the disk reached 100% at about 17:40 NZDT. Each tfd worktree carries its own 5–8 GB `target/`, about 3 GB of it `debug/incremental`. Mutation copies under `notes/` added 35 GB in one afternoon. Seats cleared 60 GB by hand.

### D4 stages

1. **S1 (pi-config: one pass, two triggers).**
   - Preparatory refactor: `reapFinishedWorktrees` takes its `selfSessionId` in `deps` and no `pi`/`ctx`.
   - Extract the session-start chain (`reapFinishedWorktrees` then `reapCheckouts`) from `extensions/subagent-async/index.ts` into one exported pass function.
   - The session start and a new `bin/reap` both call that function. A pass lock means a second concurrent pass skips and says so.
   - `systemd/reaper.{service,timer}`: hourly, installed by `bin/setup`.
2. **S2 (pi-config: 4 hours).** `TARGET_IDLE_DAYS` (1) becomes a 4-hour window that both the `target/` drop and the D3 merged removal read. The 7-day rule for unmerged trees is unchanged.
3. **S3 (pi-config: notes build output).** The pass removes a cargo `target/` under `~/Developer/notes`, found by its `CACHEDIR.TAG`. It needs the newest file 4 hours old or more and no process cwd inside. Nothing else under `notes/` is touched, and the report row names the bytes.
4. **S4 (agent-chat: act at 80%).** When a path rises into `warn` or `critical` (`apps/chatd/disk.ts` `observe`), chatd does the following after the `#ops` post:
   - **Clean:** runs one reaper pass (`systemctl --user start reaper.service`, which waits for the oneshot; a configured timeout), then re-reads the path's usage.
   - **Measure:** sizes the entries of `~/Developer/wt`, `~/Developer/wt/subagents` and `~/Developer/notes` with one batched `du -xsk`, and keeps the 8 largest at 1 GiB or more.
   - **Attribute:** an entry belongs to the registered peer whose `cwd` is the entry or lies inside it. Failing that, for a worktree, it belongs to the peer whose `cwd` is the worktree's main clone, read from the `gitdir` its `.git` file names. Anything else is unowned.
   - **Tell:** DMs each owning peer its entries with sizes, asking it to remove what is finished. Then one DM to the owner: the level, what the pass freed, the list with each entry's peer or "unowned", and who was asked.
   - **Seams:** the paths, the unit name and the commands are config or `core.deps` seams, so tests run with no systemd and no real tree. A failed step is reported in the owner DM, not swallowed.
   - Recorder's reading (vps-setup): the owner DM is added to "DMs whoever owns the largest remaining checkouts" because the `warn` post to `#ops` mentions nobody, so a seat-only message would leave him unaware.
5. **S5 (agent-chat: one lock).** agent-chat's `apps/headless-run/lock.ts` is replaced by an import of pi-config `extensions/lib/run-lock.ts`, which S1 moved there. Carries S1's copy.
6. **S6 (pi-config: subagent trees in the hourly pass).** `bin/reap` runs as no session, so 027's reap adopts no finished subagent tree. Those trees still go only at their parent's next session start. Design before dispatch: whether D3's merged-and-idle gates may judge a meta-named tree whose owner process is gone.
7. **S7 (pi-config: usage after each pass).** Owner 2026-12-07 (`$9Vzk4xBdz5SUGnJiI6VlAbvRHkGdURlNcW8RtGEJnFU`): "Can you track post cleanup size on disk as part of the automatic cleanup too - that's the clearest signal we have that the cleanup is missing things". After each pass, `bin/reap` appends `<ISO time>\t<used KiB>\t<size KiB>` for the filesystem holding `~/Developer` to `~/.cache/pi-config/reap-usage.tsv`, and drops lines older than 30 days. Only the hourly trigger logs, so the series has one point an hour. A session-start pass does not log.
8. **S8 (agent-chat: the review reads it).** The disk-review collector writes `<date>/after-cleanup.tsv`, giving the lowest used after cleanup for each of the last 8 UTC days. The report states today's low against 1 day and 7 days back. A 7-day rise of 2% of the disk or more is a finding with `covered_by: null`, so the verdict is `creeping`.
   - Recorder's reading (vps-setup): the daily low is the signal the owner asked for. The low is what the cleanup could not remove, and the 2% threshold (about 4 GB here) is the recorder's, open to change.
