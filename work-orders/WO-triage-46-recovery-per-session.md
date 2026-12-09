# One attempt per orphan: a throw in one session no longer ends the recovery pass

**order**: WO-triage-46
**issue**: pcone/pi-config#46
**status**: open

## Task summary

`recoverOrphanedSubagents` (`extensions/subagent-async/recovery.ts:415`) opens a `try` before the whole scan and closes it at `:606` with `catch {}`. Its comment says "one torn session is not the pass", but the span is the pass: a throw handling one orphan ends the scan, later orphans never connect, and nothing is recorded. Reported by vps-setup while landing WO-spend-why stage 1; stage 1's corrupt-`workOrder` refusal is the only per-session answer today.

## Preparatory refactor

Extract the loop body into one per-session function (a move, not a rewrite), so the loop becomes `for (const s of sessions) { try { recoverOne(s) } catch (e) { … } }`. Behaviour at this commit is unchanged: the extracted function is called from the same place, the same order, and the pin below still fails (the catch is still outside). Land it as its own commit so the move is reviewable with `git diff -w`.

## Change

The loop keeps one attempt per session: the `try` wraps the call, the `catch` records `recovery: <sid> not recovered: <message>` through the existing `debugLog` (already gated by `PI_ASYNC_DEBUG`, no new surface) and continues. The outer `try` stays over discovery and the connect factory: a torn metas dir is still absorbed once per pass, not once per session.

## Rows

- `tests/subagent-recovery-ownership.test.ts`, "goes on to the next orphan when handling one throws (one torn session is not the pass)" — connects the survivor after a sibling throws. **Red today** (`git log` shows the pin commit).
- The existing "refuses an orphan with a corrupt work order and recovers the one after it" keeps passing unchanged.
- A torn scan (discovery throwing) still yields no rethrow: assert the call returns without throwing and connects nothing.

## Prohibitions

- Do not move `subagentMetaDir()` inside the `try`: an unusable `PI_SUBAGENT_META_DIR` must still reach the caller (WO-2026-099, stated at `:429-432`).
- No retry, and no per-session `continue` that silently skips the log.
- Do not change the adoption rules or the meta shape.

## Tests

`bun test tests/subagent-recovery-ownership.test.ts tests/subagent-abnormal-stop.test.ts tests/work-record-capture.test.ts`, then report; the landing seat runs `bin/test`.
