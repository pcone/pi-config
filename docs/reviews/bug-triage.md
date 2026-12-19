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
| BT4 | — | Should the asks-dir lifetime row state that the start's own directory with both asks paths goes with dispose, create both directories at start, or have chatd create the base directory? (recommended: state the guarantee) (ruled: state the guarantee) | answered | landed | 2026-12-09 | — | — | — |
| BT5 | — | Should the start row's deadline count the owner-login wait and rise to 65 000, or stay 55 000 with the residual recorded on the issue? (recommended: count it and raise to 65 000) (ruled: keep 55 000; record the residual) | answered | landed | 2026-12-09 | — | — | — |
| BT6 | — | When a reloaded seat's subagent finishes afterwards, should its result deliver to the live instance, drop as decision 026 says, or record and re-deliver at the next session_start? (recommended: deliver to the live instance) (ruled: deliver to the live instance) | answered | landed | 2026-12-09 | — | — | — |
| BT7 | later | Should the asks page redraw once every requested grammar has settled, including a failed one, or only when every requested grammar loaded? (recommended: redraw once every requested grammar has settled, including a failed one) | open | not-started | — | — | bug-triage-tools | — |
| BT8 | later | Should the redraw gate be accepted as unpinned with its gap recorded, or should the highlighter step move into a module a row can drive? (recommended: move the step so a row pins the gate) | open | not-started | — | — | bug-triage-tools | — |
| BT9 | — | Should reload-pi-seats accept the stray-line risk once the console writer is fixed, filter known writer prefixes, or ask the seat for its editor state? (recommended: accept the residual) (ruled: accept the residual) | answered | dropped | 2026-12-15 | — | — | — |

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

## BT4

**Ruled 2026-12-09 (owner):** Option **(a)** — "Agree" (chat event `$Gz18IyTrK6z8Y7vmmBfMzRz7keL3fDsDUvOVMBuNO7Y`). The row states that the start's own dir, with its two asks paths named under it, goes with `dispose()`; it does not claim the paths are created. Original question: The order asserted that a chatd start's `asks/base` and `asks/cache` "exist during the run". They do not: `asksDirs()` names both paths, `asks/base` is a discovery root chatd only reads, and `asks/cache` appears only once a registry read fills it. So the row can only assert that the start's own dir, with its two asks paths named under it, goes with `dispose()`. Options: **(a)** state that in the row's text (recommended — least code, matches `docs/design/chat.md:297`); **(b)** have the helper create both dirs at start so the row pins create-and-remove; **(c)** have `apps/chatd/` mkdir the base dir (a separate order; WO-triage-22 prohibits it).

## BT5

**Ruled 2026-12-09 (owner):** settled **(ii)** at 55 000. The owner challenged the premise ("a total limit less than the sum of individual limits isn't really unusual?"), and he is right: a row deadline is a hang detector, not a guarantee against every ceiling being approached at once. Recorder's reading supporting it: the start path is sequential and every stage throws its own error at its own ceiling — Tuwunel ready 15 s, owner login 10 s, chatd ready 20 s — all below 55 s, so a real start failure reports itself and never the row's timeout; only four near-miss stages at once would reach 55 s, and then the box is unusable anyway. The bound row keeps `START_DEADLINE_MS = 55 000`; the residual (deadline below the sum, no attempt to bound the five-attempt port retry) is recorded on agent-chat#22. Original question: `START_DEADLINE_MS` is 55 000 = Tuwunel 15 s + chatd 20 s + two 10 s dispose graces. The start path's own bounded worst case also includes `waitForOwner`'s unnamed 10 s (`tests/helpers/tuwunel.ts:229`), i.e. 65 s. Options: **(i)** count it and set the bound to 65 000 (recommended — otherwise a start that satisfies every ceiling can be killed at 55 s, the false red #22 exists to remove); **(ii)** keep 55 000 and record the residual on issue #22.

## BT6

**Ruled 2026-12-09 (owner):** Option **(a)**. Asked what a reloaded seat should get when its subagent finishes afterwards, with (a) deliver to the live instance, (b) drop as decision 026 does for an ended session, (c) record and re-deliver at the next `session_start`, recommendation (a). The owner replied "Agree" (chat event `$rV1SjYROJDvak8Bqtw4MiK7G3CBWneF5-Acpv6iIOX0`, thread `$4rZIfJj8a__5LMg_gr-30gLHXh7WG09fpgmmW95t9x8`): **(a)**. So a delivery outlives a `/reload` of the seat that spawned the child — the session survived, and the result reaches it through the live instance. Recorder's reading: the registry stores the live extension API beside its ctx and every async delivery goes through one funnel that refuses to send through any other instance; a stale instance never sends, and no delivery may throw from a dead API. **Landed** at `d7cb9fc` (WO-triage-42): `deliverToParent(text, what)` in `extensions/subagent-async/sleep-guard.ts` is the one send site, and the `pi` parameter is gone from every delivery entry point. Rows: `tests/subagent-session-lifetime.test.ts`, `tests/subagent-delivery-drop-log.test.ts`.

## BT7 — Redraw after a failed grammar

**Question** If one of several requested grammars fails, should the page redraw its code blocks when every requested grammar has either loaded or failed, or only when every requested grammar has loaded?
Not asking: whether the failed grammar's own code block stays plain, or when the banner appears.

**Terms**
- **syntax highlighting** — replacing a code block's plain text with coloured token spans.
- **banner** — the page's error notice when a grammar fails to load.

**Gap** `docs/design/chat.md:309` says the highlighter loads each fence language in view and re-renders that block, that a failed grammar leaves that language plain and shows a banner, but not whether a failed grammar suppresses the render's redraw of other loaded languages. WO-triage-23's branch makes `load()` answer whether every requested language loaded, so a mixed window with one failure asks for no redraw.

**Settled by** none found; ran `rg -n -i 'failed grammar|grammar.*fail|redraw|highlighter|shiki|asks-page' decisions docs/design work-orders --glob '*.md'` in agent-chat and `rg -n -i 'failed grammar|grammar.*fail|redraw|highlighter|shiki|asks-page|BT7|BT8' decisions docs --glob '*.md'` in pi-config. The hits describe lazy loading and the banner; none rules on the mixed window.

**Example** A card has one `tfd` block and one `rust` block. The runtime `tfd` grammar fetch returns 404 while the `rust` grammar loads. Under option (a) the answer is false and the render does not redraw, so the `rust` block stays plain too; under option (b) the render redraws, `rust` gets syntax highlighting, and `tfd` stays plain under the banner.

**Options**

- **(a) Redraw only when all have loaded.** The check asks whether every requested language loaded; record that one failed grammar stops that render from redrawing, and keep the mixed-result row expecting no redraw.
  **Pro:** Keeps the literal postcondition and the branch's existing rows, with no second state beside `loaded`.
  **Con:** One failed grammar leaves the languages that did load plain for that render.
- **(b) Redraw when all have loaded or failed (recommended).** Record each failed language in a `failed` set in the fetch catch, and answer whether every requested language is loaded or failed. A mixed result redraws, the failed language stays plain, and the banner names it.
  **Pro:** A failed grammar no longer blanks the languages that loaded; the failed one stays plain under the banner.
  **Con:** Adds a failed-language set and redraws even when a requested grammar failed; the mixed-result row flips to true and gains a companion row.

**Reversibility** two-way — one producer in `asks.js` and its test rows change; reversing restores the literal check.

**Confidence** medium — the mixed window's behavior is measured on the branch; how often a grammar fetch fails in production is unmeasured.

**Fresh read**: 2026-12-20 claude-haiku-5-5: Should a page redraw its code blocks once every requested grammar has either loaded or failed, even when one failed, or only when all of them loaded?

**Unblocks** agent-chat#23 / WO-triage-23; not dispatched today (the branch is evidence, not a ready landing).

## BT8 — Pinning the redraw gate

**Question** Should we accept that no test pins the redraw gate and record that gap, or move the highlighter step into a module a test can run?
Not asking: whether to keep loading grammars only when needed, or the highlighting fixture's deadline.

**Terms**
- **redraw gate** — the condition in the page script that decides whether highlighted blocks repaint.

**Gap** WO-triage-23's `if (allLoaded)` gate at `apps/asks-page/app.js:159` can be replaced by `if (false)` with the suite green. The vendored shiki build is gitignored and absent from the suite, `mock.module` cannot intercept a missing specifier, and a boot-level row never reaches the gate because the starting render's redraw sweeps every cached card.

**Settled by** none found; ran `rg -n -i 'failed grammar|grammar.*fail|redraw|highlighter|shiki|asks-page' decisions docs/design work-orders --glob '*.md'` in agent-chat and the matching search in pi-config. The hits describe lazy loading, the banner and the gate; none rules on test coverage of the gate.

**Example** Replacing the gate with `if (false)` keeps the current suite green. Under option (b), a row calls the moved highlighter step with fake `redraw` and `onError` callbacks and a second render that joins a load already in flight; replacing the gate turns that row red.

**Options**

- **(a) Accept the unpinned gate.** Leave the code as it is and record the breaking edit the suite would not catch.
  **Pro:** No code move; the gap is written down.
  **Con:** A future change that disables the gate stays green.
- **(b) Move the highlighter step (recommended).** Move the render's highlighter step out of `app.js` into `asks.js` as a function taking `redraw` and `onError`, so a row exercises the real step and pins the gate.
  **Pro:** A row drives the real step; replacing the gate with `if (false)` turns it red.
  **Con:** The two page scripts gain another internal function contract to carry, and the suite still lacks the vendored shiki build for other paths.

**Reversibility** two-way — moving one function between the two page scripts and adding a row is a local refactor; reversing moves it back.

**Confidence** medium — the `if (false)` mutation stays green today; the move is a local refactor with no new user surface.

**Fresh read**: 2026-12-20 claude-haiku-5-5: Should we accept that no test checks the screen-refresh trigger and record that as a known gap, or move the code-highlighting step into its own module so a test can run it and check the trigger?

**Unblocks** agent-chat#23 / WO-triage-23; not dispatched today.

## BT9

**Ruled 2026-12-15 (owner):** "Agree on all but 69" (Matrix, `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`), recorded on pi-config#48.
**Recorder's reading:** accept the residual console writers (option (a)); record that the next writer is the risk.

`bin/reload-pi-seats` calls a pane "draft" when any non-blank line sits between the editor's last two rules (`extensions/lib/reload-seats/reload.ts:19`), so a stray warning line makes it skip a seat the owner never typed in. A pane's visible text cannot say who wrote a line. Option (a) accepts it now that issue #47's writer fix landed (`3099604`, with `86ea580`): no extension in this repo writes to stdout under a live TUI, so the residual is "the next writer that does". **Implementation:** dropped — no code change beyond #47's writer fix; pi-config#48 closed.

Options asked (2026-12-09): **(a)** accept it once issue #47's writer fix lands; **(b)** filter known writers by prefix, enumeration that is complete only until a new writer prints; **(c)** give `reload-pi-seats` a real answer from the seat itself, new surface (pi exposes no extension API for editor content). Recommendation: **(a)** now, **(c)** only if reload-skips recur.
