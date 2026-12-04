# WO: the reaper removes build output nothing will use again

Slug-only until dispatch. Status: **plan**, 2026-12-04. Evidence: `~/Developer/notes/disk-cruft/report.md` (inventory, producers, R1–R9).

## Rulings carried

- **Recommended set** (owner 2026-12-04, `$g-w3kuw0OzcUBULiVjt4L1twjkLHEXseG3VuAqBO1Bk`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "agree on recommended"), to vps-setup's list: R2 drop the build output of landed work after 1 day idle (recommended); R3 turn off cargo's incremental cache (not yet: measure first); R4 cap the shared cargo cache at 15 GB (recommended); R7 no build output under `notes/`, large notes folders flagged, never auto-deleted (recommended).
- **R4 narrowed** (owner 2026-12-04, `$sPvGbqrXV57WnRIXiyt7YBVGn5VfLjOgzrFRo0y7Q1o`: "we don't want to lose the shared cargo cache"). No size cap: the 9 live clones hold 17 of its 24 GB. R4 removes only `~/.cache/cargo-target/<clone>` folders whose clone no longer exists (7 folders, 7.1 GB on 2026-12-04).
  - Recorder's reading (vps-setup): a folder is "gone" when no `~/Developer/<name>` or `~/Developer/wt/<name>` checkout exists; told to the owner in the same thread.

- **"Landed" for R2 is "every commit pushed"** (owner 2026-12-04, `$-ndGLl9fru9z-t0lD__fdP2U0MxFSSBqWQRJR1pRiIY`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "agree"), to vps-setup's (a) pushed counts (recommended) over (b) merged only: a pushed but unmerged branch idle a day also loses `target/`; only a rebuild is at stake. The reaper's existing gate 2 (every commit on a remote ref) is the check.

## Stages

1. **D1 (pi-config reaper):** R2 and R4 in `checkout-reaper.ts` / `build-output-reaper.ts`, reusing their probes (`removeWorktreeTarget`, `enforceCargoTargetBound`, `planCargoBound`). R2: a landed, clean, nothing-unpushed, process-free tree idle 1 day loses `target/`; the tree itself keeps the 7-day rule. R4: gone-clone folders removed; no cap.
2. **D2 (pi-config rule + report):** R7 in APPEND_SYSTEM § Scratch locations (no cargo target under `notes/`) and a reaper report row per `notes/<topic>` over 500 MB idle N days, never deleted.
3. **R3** waits for a measurement of rebuild time with and without incremental; no work until then.

## D3: finished trees are removed whole (ruled 2026-12-04)

- **(a)** (owner 2026-12-04, `$Np2MA0pGzePvio3mEnhzMZuYSxByEBEiI8Pjb7JGo28` in `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "Agree on a"), after he asked "Finished worktree dirs should just be completely cleaned out, no? Assuming their work is merged in with mainline on completion?" (`$JGbTXSo2ZsOlkpo_r0aa2uZqujUVQ5dx4lM8UvnX_JI`), to vps-setup's options: (a) remove the whole tree once its work is merged into mainline, it is clean, and nothing has touched it for a day; the existing no-process and nothing-unpushed gates still apply; one "is it in mainline" git check per tree (recommended); (b) the same with no idle wait; (c) keep the 7-day rule.
  - Recorder's reading (vps-setup): "merged into mainline" = the tree's HEAD is an ancestor of the remote mainline (`origin/<default branch>`); the 1-day idle reuses `TARGET_IDLE_DAYS`'s file-mtime rule. Supersedes decision 051's 7-day idle for merged trees; an unmerged tree keeps the 7-day rule.
