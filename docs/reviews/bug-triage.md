---
status: active
---

# Bug triage

Owner questions on what the bug-triage seat takes next. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| BT1 | — | Fix the cargo-artifact bug or the reply-wait bug first? (recommended: the cargo one) (ruled: the cargo one) | answered | in-progress | 2026-12-08 | — | — | — |

| BT2 | — | How should mail reach a print-mode session, so it neither preempts the prompt nor is lost? (recommended: hold until the run exists) (ruled: hold until the run exists) | answered | in-progress | 2026-12-08 | — | — | — |
| BT3 | — | In a one-turn print session, may every delivery kind go in as `steer`, and a mid-run `nextTurn` be left unacked to replay? (recommended: yes) (ruled: no steering mid-run; mid-run mail replays) | answered | in-progress | 2026-12-08 | — | — | — |
## BT2

**Question** agent-chat#19: chat-review's analysis phase (`pi -ne -e extensions/chat --print …`) dies with `Agent is already processing` whenever chatd has mail waiting, because the chat extension injects with `pi.sendUserMessage` at `session_start`, which starts a turn, and the print prompt then hits a streaming session. Which mechanism should make print-mode delivery non-preempting?

**Terms**
  - **print mode** — a `pi --print` run: one prompt, one turn, exit.
  - **steer / followUp / nextTurn** — the extension's delivery kinds; the first two queue only while a run is already streaming.

**Gap** None of the design docs states how mail reaches a print-mode session. `docs/design/chat.md` § Delivery timing defines `nextTurn` as "queued for the session's next run and wakes nothing" but never applies it to a print-mode child.

**Settled by** nothing found — `rg -ln 'print|scripted' docs/design/chat.md` leaves the peer naming and liveness rules, neither about delivery.

**Options**
- **Hold until the run exists** (recommended): in `deliver()`, wait while the session is print-mode and no run has started, then inject as today (`steer`). Mail arrives early in the turn, later mail still reaches it, and nothing is acked before a run exists — which also closes agent-chat#20's lost-mail path for this failure.
- **`nextTurn`**: a push waits for the next run and rides in with it. Measured to work for mail waiting at start, but mail arriving after the turn started waits for a run that never comes in a print process.
- **`sendMessage` without a turn**: appended as a custom message, not a user message; untested.

**Reversibility** two-way — the delivery kind is one value at one site (`extensions/chat/index.ts` `deliver()`), and the rows pin it.

**Weight** real — the run reports daily, and today its analysis phase loses the owner's reply to yesterday's report.

**Answer** 2026-12-08: hold the mail until the run has started (`$GVQeo9X58gx_3WrztXeyOwy1RECcbjZR_UYtNOF8XB4`, "Agree" to the recommendation). `deliver()` returns while the session is print-mode and no run is under way; the `agent_start` handler delivers then, as today (`steer`). A record of a print session never receiving mail was not chosen, and `nextTurn` was not chosen either. Scope as landed (round 2a, order's reading): a `nextTurn` push is outside the hold, because pi drains the pending next-turn queue before the run emits `agent_start` (`dist/core/agent-session.js:1585`), so holding it would ack mail the one-prompt process never shows.

## BT3

**Question** agent-chat#19's fix holds print-mode mail until the run starts and then delivers each group as its own kind. Two cases do not land in the one turn a `--print` process runs: a broadcast waiting at the start is skipped by the run-boundary rule (`busy && broadcast`, `extensions/chat/index.ts:292`) and re-held at settle, and a broadcast arriving mid-run is queued as `followUp` for a turn that never comes. May print mode deliver every group as `steer`, and leave a mid-run `nextTurn` unacked so chatd replays it to that name's next process?

**Terms**
  - **print session** — one `pi --print` run: one prompt, one turn, then exit, with no later run.
  - **broadcast** — a room or thread message, delivered `followUp` so it waits out a running turn.

**Gap** No design doc states what a print session does with mail that cannot fit its one turn; `docs/design/chat.md` § Group discussion's broadcast rule carries no owner citation.

**Settled by** nothing found — `rg -ln 'broadcast|nextTurn' docs/design/chat.md` leaves the delivery timing table and model-error mail, neither about a one-turn session.

**Options**
- **Every kind as `steer`, `nextTurn` replayed** (recommended): the two arms become `busy ? (nextTurn ? skip : steer) : (nextTurn ? deliver : skip)`. A broadcast reaches the turn; a mid-run `nextTurn` stays unacked and comes back at the name's next hello. Measured today: the broadcast is lost for that run, and a mid-run `nextTurn` is acked and dropped with the process.
- **Document the non-delivery**: a print session never receives a waiting broadcast or a mid-run `nextTurn`; pinned by a row so it is a decision rather than a gap. Costs chat-review's analysis phase every thread answer that arrived while it was down.

**Reversibility** two-way — one predicate in `deliver()`, rows either way.

**Weight** real — the analysis phase is the only print-mode client, and its whole job is reading what it missed.

**Answer** 2026-12-08: mid-run steering is not worth having; mail that arrives while the run is under way stays unacked and comes to that peer's next registration (`$GmKtODyEo8kdp-RYqSAx8WkX1_dXKOEORvRldjtRfBQ`, "Yeah that sounds good", with a request to sanity-check the flow). Mail waiting at the start still goes in, as BT2 ruled. The recorder's correction: the rule as first put to him ("deliver everything when idle") would re-break #19, because the pre-run idle window is where a delivery starts a competing turn. The landed predicate is therefore: a `nextTurn` group is delivered only while idle (it rides `_prepareRun`), every other group only in the release pass at `agent_start`, and nothing while the run is under way.

Recorder's reading, 2026-12-08, on the settle window round 2b found: `agent_settled` fires with `busy` false while the process is about to exit, so an `!busy` arm alone admits a `nextTurn` push at the settle boundary — queued for a run that never comes, then acked. That is the case BT3 ruled out ("stays unacked and replays"), so a `nextTurn` push is delivered only before the session's first run has started and never after it (`!busy && !ranOnce`). Not a new choice: it is the ruling applied to the last window the process has.

## BT1

**Question** Two known bugs are unfixed and either could be the next fix: one can run another checkout's build output, the other can end a chat wait on the wrong message. Which comes first?
Not asking: whether both are fixed, or their order against anything not listed here.

**Terms**
  - **cargo artifact** — a compiled build output kept in one shared directory and reused by whichever worktree asks.
  - **reply-wait** — the chat wait a session holds while another is preparing its answer.

**Gap** Neither repo orders the two: `pi-config` gh #18 and `agent-chat` gh #6 both stand open, and `docs/bug-triage-queue.md` lists them without a priority.

**Settled by** none found — `rg -ln 'cargo|reply-wait' docs/ decisions/` leaves the two issues, and the queue doc names no order.

**Options**
- **The cargo one** (recommended): a wrong binary can make any worktree's run pass or fail for the wrong reason.
- **The reply-wait one**: a wait ending on the wrong message can answer the wrong prompt.

**Reversibility** two-way — the other bug stays queued either way.

**Weight** fyi

**Fresh read** 2026-12-08 claude-opus-5-5: which of two known, unfixed bugs this seat repairs next, the shared-build one recommended, and both repaired either way. The reader named one unused term and the weight label; the unused term is gone.

**Unblocks** The triage seat's next fix.

## Open owner questions (bug-triage seat)

**BT4 (2026-12-09, agent-chat#22 / WO-triage-22) — answered: (a).** Owner: "Agree" (chat event `$Gz18IyTrK6z8Y7vmmBfMzRz7keL3fDsDUvOVMBuNO7Y`). The row states that the start's own dir, with its two asks paths named under it, goes with `dispose()`; it does not claim the paths are created. Original question: The order asserted that a chatd start's `asks/base` and `asks/cache` "exist during the run". They do not: `asksDirs()` names both paths, `asks/base` is a discovery root chatd only reads, and `asks/cache` appears only once a registry read fills it. So the row can only assert that the start's own dir, with its two asks paths named under it, goes with `dispose()`. Options: **(a)** state that in the row's text (recommended — least code, matches `docs/design/chat.md:297`); **(b)** have the helper create both dirs at start so the row pins create-and-remove; **(c)** have `apps/chatd/` mkdir the base dir (a separate order; WO-triage-22 prohibits it).

**BT5 (2026-12-09, agent-chat#22 / WO-triage-22) — settled: (ii), 55 000.** The owner challenged the premise ("a total limit less than the sum of individual limits isn't really unusual?"), and he is right: a row deadline is a hang detector, not a guarantee against every ceiling being approached at once. Recorder's reading supporting it: the start path is sequential and every stage throws its own error at its own ceiling — Tuwunel ready 15 s, owner login 10 s, chatd ready 20 s — all below 55 s, so a real start failure reports itself and never the row's timeout; only four near-miss stages at once would reach 55 s, and then the box is unusable anyway. The bound row keeps `START_DEADLINE_MS = 55 000`; the residual (deadline below the sum, no attempt to bound the five-attempt port retry) is recorded on agent-chat#22. Original question: `START_DEADLINE_MS` is 55 000 = Tuwunel 15 s + chatd 20 s + two 10 s dispose graces. The start path's own bounded worst case also includes `waitForOwner`'s unnamed 10 s (`tests/helpers/tuwunel.ts:229`), i.e. 65 s. Options: **(i)** count it and set the bound to 65 000 (recommended — otherwise a start that satisfies every ceiling can be killed at 55 s, the false red #22 exists to remove); **(ii)** keep 55 000 and record the residual on issue #22.

**BT6 (2026-12-09, pi-config#42) — owner ruling.** Asked what a reloaded seat should get when its subagent finishes afterwards, with (a) deliver to the live instance, (b) drop as decision 026 does for an ended session, (c) record and re-deliver at the next `session_start`, recommendation (a). The owner replied "Agree" (chat event `$rV1SjYROJDvak8Bqtw4MiK7G3CBWneF5-Acpv6iIOX0`, thread `$4rZIfJj8a__5LMg_gr-30gLHXh7WG09fpgmmW95t9x8`): **(a)**. So a delivery outlives a `/reload` of the seat that spawned the child — the session survived, and the result reaches it through the live instance. Recorder's reading: the registry stores the live extension API beside its ctx and every async delivery goes through one funnel that refuses to send through any other instance; a stale instance never sends, and no delivery may throw from a dead API. **Landed** at `d7cb9fc` (WO-triage-42): `deliverToParent(text, what)` in `extensions/subagent-async/sleep-guard.ts` is the one send site, and the `pi` parameter is gone from every delivery entry point. Rows: `tests/subagent-session-lifetime.test.ts`, `tests/subagent-delivery-drop-log.test.ts`.

**BT7 (2026-12-09, agent-chat#23 / WO-triage-23) — open.** `load()` now answers "every language this call asked for is loaded", so one requested grammar failing makes the answer false and the page does not redraw: the *other*, loaded languages stay plain for that render. Base answered true there and redrew (with the failed one plain). Realistic trigger: the runtime-fetched `tfd` grammar failing while another language is loaded. Options: **(a)** keep the literal `every`, record in `docs/design/chat.md` that a failed grammar suppresses that render's redraw, and keep the mixed-window row at false (landed, green); **(b)** quantify over *settled* languages — record a `failed` set in `fetchGrammar`'s catch and answer `every(loaded.has(id) || failed.has(id))` — so a mixed window redraws, the failed language stays plain and is named in the banner, and the row flips to true with a mixed-window row of its own. Recommendation: **(b)**, because a grammar that failed should not blank the languages that loaded.

**BT8 (2026-12-09, agent-chat#23 / WO-triage-23) — open.** `apps/asks-page/app.js:159`'s `if (allLoaded)` redraw gate can be replaced by `if (false)` with the suite green: the vendored shiki build is gitignored and absent in the suite, `mock.module` cannot intercept a missing specifier, and a boot-level row is unreachable because the starting render's redraw already sweeps every cached card. Options: **(a)** accept it and record the gap with the mutation it would miss; **(b)** move the render's highlighter step out of `app.js` into `asks.js` as a function taking `redraw`/`onError`, so a row exercises the real step and the gate is pinned. Recommendation: **(b)** if the branch is worth pinning, else **(a)** with a decision record.

**BT9 (2026-12-09, pi-config#48) — open.** `bin/reload-pi-seats` calls a pane "draft" when any non-blank line sits between the editor's last two rules (`extensions/lib/reload-seats/reload.ts:19`), so a stray warning line makes it skip a seat the owner never typed in. A pane's visible text cannot say who wrote a line. Options: **(a)** accept it once issue #47's writer fix lands — no extension in this repo writes to stdout under a live TUI, so the residual is "the next writer that does"; **(b)** filter known writers by prefix, which is enumeration and complete only until a new writer prints; **(c)** give `reload-pi-seats` a real answer from the seat itself, which is new surface (pi exposes no extension API for editor content, so this is a design decision, not wiring). Recommendation: **(a)** now, **(c)** only if reload-skips recur.
