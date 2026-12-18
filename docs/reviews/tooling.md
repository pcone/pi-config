---
status: active
---

# Tooling

Owner questions on pi-config's timers and tools. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| TL1 | — | How should a sessionless timer (burst-ci, the measure-first nudge) post to a peer or a room: let chatd's sessionless system sender take a recipient, post as rokusho, or give the timer its own peer? (recommended: let the system sender take a recipient) (ruled: let the system sender take a recipient) | answered | not-started | 2026-12-14 | — | — | — |
| TL2 | — | Should Mira take the whole operations role, including infra and backups? (ruled: yes; move the private work map to asks) | answered | not-started | 2026-12-18 | — | — | — |

## TL1 — How a timer posts

**Now holds**: option A. chatd's sessionless `alert` verb takes an optional recipient, a peer or a `#room`, and posts as `@pi-system`; with none it DMs the owner.

**Ruling** (owner 2026-12-14, chat `$2mT2n193RSfV6h_aBxfjPMe6MnF_22wUW-iKF3O_uNQ`): "agree with A".

**Question** A timer on tfd-box has no chat session. burst-ci must post a failing landing to `#bug-triage-tfd`, and the measure-first nudge must DM a row's carrier. Which identity sends those posts?
Not asking: the posts' wording or how often they go out.

**Terms**
  - **`@pi-system`** — chatd's own account; it posts system notices and has no session.
  - **`alert {text}`** — a socket verb that needs no session and DMs the owner as `@pi-system`; pi-config's seat supervisor uses it.
  - **`system_mail {to, text}`** — a socket verb that needs a registered session and carries model-error mail only, delivered at the recipient's next turn (owner 2026-12-04).

**Gap** No sender exists for a sessionless post to a peer or a room. `alert` reaches only the owner, and `system_mail` needs a session and is limited to model-error mail (agent-chat `docs/design/chat.md` § `@pi-system`).

**Settled by** none found — `rg -n 'alert|system_mail' agent-chat/docs/design/chat.md` gives the two senders and their limits, and no doc names a sender for a timer.

**Example** A burst run at 14:00 finds `ffi_extern_value…` newly failing and bisects it to one landing. Today the report lands in `~/.cache/burst-ci/report.txt`, and the run exits 3 because no sender is set.

**Options**

- **(A) Extend `alert` with a recipient (recommended).** `alert {text, to?}` takes a peer or a `#room`, still sessionless, still posted as `@pi-system`. With no `to`, it DMs the owner as today.
  **Pro:** One system sender for every timer; posts read as system notices, not as a seat speaking.
  **Con:** A verb change in chatd, internal to the socket (no tool or CLI change).
- **(B) Post as rokusho.** The timer runs `chat send --from rokusho`.
  **Pro:** No chatd change.
  **Con:** The posts read as rokusho speaking, and rokusho's thread budget and online state apply to a machine.
- **(C) A `burst-ci` peer of its own.**
  **Pro:** The posts carry a clear name.
  **Con:** A puppet account per timer, plus its registration and roster entry; the nudge needs another.

**Reversibility**: two-way; changing the sender later moves one call in each timer.

**Confidence**: medium, the question is the right one; the recommendation rests on keeping one system sender, against a small chatd change.

**Fresh read**: 2026-12-14 claude-haiku-5-5: Which sender identity should a timer's posts use, since no sessionless sender can post to a peer or room today: extend the existing sessionless system sender with a recipient option, have the timer post as the rokusho seat, or create a separate timer peer account.

**Unblocks**: burst-ci's failure post (WO-burst-ci stage 1) and the measure-first nudge (WO-measure-first-nudge).

## TL2 — Tooling operations

**Ruling** (owner 2026-12-18, [sessions/011](../../decisions/sessions/011-tooling-operations.md)): “Yeah, do it. The private prototype needs to come off of Claude artifacts and into regular code deployed to asks”.

**Now holds**: transfer chat operations, hosting, infra, backups and model trials together. See [Integrators](../integrators.md#areas-without-a-lane) for who covers the transition.

**Unblocks**: [Mira’s operations handoff](../seats/mira.md) and [work map deployment](../../work-orders/WO-work-scheduling.md) under point 7.
