# A failed quota cycle warns once and the session survives

**work_order_id**: WO-triage-49
**parent_plan_id**: bug-triage (pi-config#49)
**sequence_position**: 1 of 1
**routed_to**: implement
**invariant_exhaustiveness**: explicit
**priority**: normal
**estimated_complexity**: trivial
**review_policy**: required

## Task Summary

**One-sentence description**: Stop a rejecting `refreshQuotaNow` from ending the pi process: one starter wraps the cycle, catches the rejection, and reports it once through the footer's notify sink.

**Goal**: The pin `tests/footer-quota-rejection.test.ts` (branch `bug-triage/footer-quota-rejection`) goes green, and no other `void refreshQuotaNow(...)` remains.

## Premise

The rejection is a `void`-call-site escape: `refreshQuotaNow` can reject from the spend-pace anchor read and from every provider fetch, and bun's default on an unhandled rejection is to exit.

Probe: the pin's repro at the tip prints `still alive` and then exits 1. If it does not repro, stop and report `PREMISE FALSIFIED` with the output.

## Preparatory refactor

**`none`.** Three `void` call sites become three calls to one starter (`rg -n 'void refreshQuotaNow' extensions/` → 3 today, 0 after). No copy is introduced, no branch on duplicated structure, and the starter's failure arm is the new rule, not a fallback for an old one.

## Rulings

- Author's choice, from the issue's two sketches: catch at the call sites (sketch 1), because the throw set includes provider fetches, which cannot be resolved before the chain the way sketch 2 can for the anchor. Sketch 2 alone leaves the network path fatal.
- The design pattern the issue cites (`docs/design/subagent-worktree-root.md:44-46`, resolve what can throw before fire-and-forget) is still satisfied for the anchor: the cycle's first act stays where it is, and the starter is what makes the remaining "can throw" arm non-fatal. State that in the code comment in one line.

**Rejected alternatives**: none from the owner.

## Scope

**Invariants**:
- A successful cycle behaves exactly as today: same fetch, same cache update, same render request, same interval and first-fetch timing.
- The footer's quota block still clears on switch-away from zai and fetches on switch-to, per the `model_select` handler.
- The subagent skip (`PI_IS_SUBAGENT !== "1"`) still prevents any fetch.
- One failure costs one cycle, not the interval: the next tick still runs.

**Files expected to change**:
- `extensions/footer-session-id.ts` — one `startQuotaCycle(fc, requestRenderRef)` beside `refreshQuotaNow`, called from all three sites; a once-per-message guard so a persistent failure warns once, not every 60 s.
- `tests/footer-quota-rejection.test.ts` — the pin, unchanged apart from whatever the once-rule needs to observe a second cycle.

**Files to read (reference only, do not modify)**:
- `extensions/lib/safe-notify.ts:39-43` — `warn` and the sink the footer installs.
- `tests/footer-quota-rejection.test.ts` — the pin's child-process arrangement.

**Files NOT to modify**:
- `extensions/lib/spend-pace/**` — the blank-override rule is #43's and is correct: the error is right, dying is not.
- `extensions/lib/subagent-worktree-root.md` and the design docs — no behaviour change is being specified there.

**Out of scope**: any retry/backoff for a failed cycle, and any change to what `refreshQuotaNow` throws.

## Prohibitions

- No `.catch(() => {})` swallow: `rg -n 'refreshQuotaNow' extensions/` shows every call inside the starter, and the starter's handler calls `warn`.
- No second once-guard mechanism: if `extensions/lib` already has one (`rg -n 'notifyOnce|seenOnce' extensions/` before writing), reuse it; if it lives in `extensions/chat/index.ts` only, a small local `Set` is acceptable but state why extracting was not.
- The interval and first-fetch timings are unchanged: `git diff` shows no change to the `60_000` literal or the `PI_IS_SUBAGENT` guard.

## Implementation Specification

**Detailed requirements**:
1. Add `startQuotaCycle(fc, requestRenderRef)`: calls `refreshQuotaNow`, and on rejection renders the error's message through the installed warn sink (`setWarnSink`), prefixed so the user knows the footer lost a refresh rather than the session. Deduplicate by message so a persistent failure warns once and a new message warns again.
2. Replace all three `void refreshQuotaNow(...)` sites with it.
3. Keep `refreshQuotaNow` exported and unchanged in behaviour (the pin imports it directly).

**Required test boundary**: the pin's child-process arrangement (import `refreshQuotaNow`/the starter, run under a failing env, assert the process exits 0 and the warning text appears once for two cycles).

**Behavior and failure matrix**:
- blank `SPEND_PACE_DIR` → process survives, one warning naming the variable.
- anchor `mkdir` failure (unwritable dir) → survives, one warning.
- provider fetch rejects → survives, one warning; a later successful cycle still updates the footer.
- normal cycle → no warning, cache updated as today.
- two consecutive failures with the same message → one warning; two different messages → two.

**Failure paths**: the warn sink may be unset (a session without a footer) — then `warn`'s console fallback applies, which is the existing behaviour of `warn`, not a new branch.

## Rows

- The pin passes unchanged.
- One row per matrix case the pin does not already cover; the same-message-twice case is required (the once rule is the second half of the fix).
- Revert check: removing the catch reds the pin; removing the guard reds the twice case only.

## Tests

`bun test tests/footer-quota-rejection.test.ts tests/footer-quota.test.ts`, `bin/test`. No cross-repo run: neither file is on agent-chat's import list (`bin/sibling-imports . ../agent-chat`) — confirm and say so.

## Completion report

Also answer: which warning text a user sees, and whether the once-guard survives a `dispose()`/re-`setFooter` cycle (it should, or the same message would warn again after a theme change).
