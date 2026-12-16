# WO: every permanent session keeps its main checkout on its upstream, all session long

Slug-only until dispatch (`rules/work-order-numbering.md`). Ruling (owner 2026-12-17, DM to charlie):
"You should be keeping your main checkout up to date rather than using a worktree to work around it"
(`$Kd3iJRkUHHZ7kvzEk9rTjO-aYXUfJQ3sUpUaygKo_mM`); "Likewise for all permanent sessions - keep branch up to
date for all" (`$DZmRZvS4IL6xen6UHwscyfVRRAbIUgOv5Nu1_DLWFR8`); "Update context docs and/or mechanical
processes to ensure this" (`$uVpUVligmnPIj6vfLw3S6GT_A0nRe9HayiD4CEcHtUQ`). Extends
`decisions/sessions/002-seat-checkout-sync.md`.

## What holds after it lands

- A permanent session's main checkout fast-forwards to its upstream at session start and again while the
  session runs, whatever harness runs it: pi (`extensions/seat-sync.ts`) and Claude Code (a hook).
- A checkout that cannot fast-forward says so with the evidence, every time it is checked, not only once.

## Findings that shape the mechanism

1. On 2026-12-17 charlie's checkout (`~/Developer/tfd-charlie`, a Claude Code seat) was 808 commits behind
   `origin/hamster`. Project skills load from it, so `/fable-sweep` ran without its synthesis step (R136).
   `seat-sync` is a pi extension, so no Claude Code seat is covered.
2. `seat-sync` runs at `session_start` only. A permanent session runs for days, so a pi seat drifts too.
3. Decision 002 fast-forwards only a clean tree. charlie's checkout carries uncommitted `binary/` deletions
   the owner has said to leave, yet `git merge --ff-only` succeeded, because no incoming commit touches
   those paths. git refuses a fast-forward that would overwrite a dirty path, so "clean" is stricter
   than safety needs.

## Mechanism

1. **Re-sync while running** (`extensions/seat-sync.ts`). Run the same gate and decision at turn start,
   no more than once per five minutes per checkout, joining `owner-asks`' existing fetch
   (`extensions/lib/git-fetch.ts`) rather than adding one.
2. **Claude Code** (a SessionStart and UserPromptSubmit hook, same throttle). Call
   `extensions/lib/seat-sync.ts` through a small CLI entry; do not copy its logic. Print the warning as
   hook context, so the session sees it.
3. **Dirty tree** (decision 002 amended by note). Attempt `--ff-only` when the tree is dirty, and report
   git's refusal when the dirty paths collide. Ahead or diverged stays a warning.

## Preparatory refactor

A CLI entry over `syncSeat` so a non-pi caller reaches the one implementation (decision 002's shared-fetch
argument applies).

## Acceptance

1. Rows: a sync at a later turn fast-forwards; the throttle skips inside five minutes; a dirty tree whose
   paths are untouched upstream fast-forwards; a colliding one warns with git's message. Each is red with
   its piece removed.
2. A Claude Code session started in a clone behind its upstream is fast-forwarded before its first prompt
   returns, and again after a later push to the upstream.
