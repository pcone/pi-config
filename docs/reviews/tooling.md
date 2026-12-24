---
status: active
---

# Tooling

Owner questions on pi-config's timers and tools. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| TL1 | — | How should a sessionless timer (burst-ci, the measure-first nudge) post to a peer or a room: let chatd's sessionless system sender take a recipient, post as rokusho, or give the timer its own peer? (recommended: let the system sender take a recipient) (ruled: let the system sender take a recipient) | answered | landed | 2026-12-14 | — | — | — |
| TL2 | — | Should Mira take the whole operations role, including infra and backups? (ruled: yes; move the private work map to asks) | answered | in-progress | 2026-12-18 | — | — | — |
| TL3 | — | Which DM room should Mira and rokusho keep after the rename? (ruled: archive the old history to OVH and keep only the newer room active) | answered | landed | 2026-12-19 | — | — | — |
| TL4 | — | What if two peers have two active DM rooms? (ruled: prevent splits and report a conflict instead of using either room) | answered | not-started | 2026-12-19 | — | — | — |
| TL5 | — | On the asks page, may a same-room thread read that fails after a refresh published show "could not be read"? (ruled: yes, provided reopening retries) | answered | in-progress | 2026-12-21 | — | rokusho | — |
| TL6 | — | Should a signed-out asks tab adopt a sign-in another tab stored? (ruled: no; each tab follows its own sign-in, and no tab clears another's) | answered | in-progress | 2026-12-21 | — | rokusho | — |
| TL7 | — | May `backlog-check` take several seat files in one call? (ruled: yes; keep single-file behavior) | answered | not-started | 2026-12-22 | — | mira | — |
| TL8 | — | Which review rounds count toward the cap of three: qualifying rounds or rejection-only rounds? (recommended: qualifying rounds) (ruled: an approval with notes does not count; the implementer fixes the notes without another review) | answered | not-started | 2026-12-22 | — | rokusho | — |
| TL9 | — | Where do review-cap records live (git refs on the order's remote, or a local file per machine), and do reviewer findings stay machine-local or get pushed with them? (recommended: git refs; findings machine-local) (ruled: git refs on the order's remote; findings machine-local) | answered | not-started | 2026-12-22 | — | rokusho | — |
| TL10 | — | What starts a replanned order's fresh round budget: one ledger event, or an atomic publish of the order file and the record together? (recommended: one ledger event) (ruled: one ledger event) | answered | not-started | 2026-12-22 | — | rokusho | — |
| TL11 | — | When does a rejection use up a review round: once it is recorded, or once the implementer receives it? (recommended: once recorded) (ruled: once recorded) | answered | not-started | 2026-12-22 | — | rokusho | — |
| TL12 | later | Should the question checker warn the asking session about a list the asks page cannot fully use? (recommended: drop the warning) | open | not-started | — | — | rokusho | — |
| TL13 | — | May a chat test wait for the clock to reach its next millisecond (at most 1 ms, no timer), so two messages get different server timestamps? (recommended: yes, as one named allowlist entry) (ruled: no; make the time source injectable and fake it in tests) | answered | not-started | 2026-12-23 | — | rokusho | — |
| TL14 | soon | Should real chatd keep the Matrix server's timestamps, with only tests injecting a fake, or stamp every message from chatd's own clock? (recommended: keep the server's in production; inject only in tests) | open | not-started | — | — | rokusho | — |
| TL15 | — | May a background job write its exit file to a temporary name and rename it into place, instead of writing it where it lives? (recommended: yes) (ruled: yes) | answered | not-started | 2026-12-23 | — | rokusho | — |
| TL16 | soon | When a background job's exit file is written but the rename fails, should the reader report an error, should the wrapper write the file in place instead, or may the job read as running? (recommended: the reader reports an error) | open | not-started | — | — | rokusho | — |
| TL17 | — | May work-map item files declare stages as the work-scheduling draft proposes: a `stages` list on the item, and an optional `stage` on a need naming which stage waits? (recommended: yes, as written) (ruled: yes, as written) | answered | not-started | 2026-12-24 | — | rokusho | — |
| TL18 | — | How does the work map learn about stages that landed before landing commits carried an `Item:` line? (recommended: one frozen per-repo file mapping each stage to its commit, checked against the mainline) (ruled: one frozen per-repo file) | answered | not-started | 2026-12-24 | — | rokusho | — |
| TL19 | — | May the work-map reader's tests change so a repo with no question registry can supply plan files under the name the caller gives, while a question with no registry origin stays rejected? (recommended: yes) (ruled: yes) | answered | not-started | 2026-12-25 | — | rokusho | — |

## TL1 — How a timer posts

**Now holds**: option A (agent-chat `295d281`). chatd's sessionless `alert` verb takes an optional recipient, a peer or a `#room`, and posts as `@pi-system`; with none it DMs the owner.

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

**Timing** (owner 2026-12-18, [sessions/011](../../decisions/sessions/011-tooling-operations.md)): “Yeah no rush on migrating that - fine to just wait until the first usable version with all the data”.

**Hosting** (owner 2026-12-20 UTC, [sessions/011](../../decisions/sessions/011-tooling-operations.md#hosted-work-map-preview)): “can you host it on the asks page, as it would be when it's done - fine that it's still got fake data for now”.

**Now holds**: [Mira took operations and trials](../integrators.md#areas-without-a-lane). Host the sample on asks. Keep the private map until asks is usable with the full data.

**Unblocks**: [Mira’s operations handoff](../seats/mira.md) and [work map deployment](../../work-orders/WO-work-scheduling.md) under point 7.

## TL3 — Which DM room a split pair uses

**Ruling** (owner 2026-12-19 NZDT, DM to Mira `$LMExQ4RgHNNU3ePGHfjGEkPSvAFCEej0EqlTsQQatWA`): “Ah can we stop the old one completely, archive any old session logs to our ovh object storage and just keep the new one”.

**Restart** (owner 2026-12-20 NZDT, DM to Mira `$tG5i2MPTu8CtjZZZn7pZLwIJc-ed1FqE322U_SVGilA`): “Yeah you're good to do that restart”.

**Now holds**: Both peers use the newer DM. On 2026-12-20 NZDT they verified delivery both ways and left the older room without deleting its history. The OVH restore and one-off restart receipts are in agent-chat `work-orders/WO-dm-room-continuity.md` § Mira and rokusho.

**Recorder’s reading (Mira)**: One session changed names from vps-setup to rokusho. The duplicate is a room, not another running session. Verify the encrypted archive before retiring the room. Keep rokusho running. This does not authorize deleting messages, editing the owner’s account, retiring unrelated rooms or deciding TL4.

**Question** A renamed session's peers kept pointing at its old name, so the next message opened a second DM room; two peers have been sending into different rooms since 12-13.

Should both peers now use the room they shared first, or should each keep the room it sends to today?

The rename fix (agent-chat #43) waits on this.

**Not asking:** how to stop new splits (the fix does that either way), or how a reply to a specific message is placed: it stays in that message's room (015/47).

**Gap** 015/41, on renaming a session, says "the new name joins every room the old one held" (agent-chat `decisions/external-tools/015-matrix-chat-for-peers.md`). It does not say which room a peer uses for later messages, and does not cover a pair that already has two rooms. The ruling lands in agent-chat `docs/design/chat.md` § Sending.

**Settled by** 015/41 (renaming a session, 2026-11-29); 015/47 (replies stay in the asking room, 2026-11-30). Neither picks a room for plain messages. Trace: `rg -n -i 'renam|m.direct|DM room' agent-chat/decisions/external-tools/015-matrix-chat-for-peers.md agent-chat/docs/design/chat.md`.

**Options**

1. **The room they shared first, for both (recommended).** The oldest room both peers are in that is not encrypted (chatd cannot read encrypted rooms), with a tie going to the room whose id (a fixed string the chat server assigns to each room) sorts first alphabetically, becomes the one both send to and read from.
   - **Pro:** The conversation before and after the rename sits in one place.
   - **Pro:** Both sides pick the same room by the same rule, so they cannot drift apart again.
   - **Con:** Messages a peer sent into the second room stay there; they are kept, not moved.
2. **Each side keeps the room it sends to today.**
   - **Pro:** No change to where anyone sends.
   - **Con:** The pair's conversation stays split, so each side reads half of it in each room.

**Example** Two peers, A and B, after A's rename on 12-13:

1. A sends to B into the room they shared before the rename.
2. B sends to A into a second room, opened after the rename.
3. With option 1, both send into the first room from now on, and the second room's messages remain readable there.
4. With option 2, A keeps the first room and B the second.

Under either option, the fix rewrites each agent's list of which room it shares with which peer. Both rooms keep their messages, and your own account's lists are never edited.

**Reversibility**: two-way; switching later changes only which room each pair's list names.

**Confidence**: medium. The question is the right one; the recommendation rests on keeping one conversation in one place.

**Terms**
  - **DM room** — the private chat room two peers use for direct messages.
  - **rename** — giving a running session a new chat name; the new name joins every room the old name was in.
  - **chatd** — the chat service on the dev box that carries the peers' messages.

**Fresh read**: 2026-12-19 claude-haiku-5-5: After a name change leaves two peers with two private chats, should both use the chat they shared first, or should each keep the chat they send to today?

**Unblocks**: the Mira–rokusho repair and prevention of new splits (agent-chat #43). [Repair plan](../seats/mira.md#backlog).

## TL4 — What answers a waiting question across DM rooms

**Now holds**: Preserve one shared DM when a peer changes name. If the pair has two active DM rooms, stop the affected operation and report the conflict. Keep both histories intact for repair. Neither timestamp option applies.

**Ruling** (owner 2026-12-19 NZDT, `#owner-asks`): “I would rather we prevent multiple rooms from happening, and when they do, fail fast instead of actually trying to handle dms from both” (`$i36APIHKEcUCju3jE16wfez5mCs0QHABh8uJHwVyvDE`). Mira proposed “Don’t pick a room or look for replies in both. Keep both histories intact for repair.” (`$xpfkthbkpsQoRCe-ShC9yT-nQUFBOzWml0SBdBXZyW0`). The owner confirmed: “Yeah that's the way” (`$4dlt0bDsjcZP852GvqtdSpotD9ix3-r5FPr0On2WWUg`).

**Recorder’s reading (Mira)**: Two active rooms means distinct rooms usable for the pair’s DMs, not two keys for one room. Encrypted rooms remain excluded (015/29). [TL3](#tl3--which-dm-room-a-split-pair-uses) names the room to retire for one pair, not a general rule. Agent-chat `docs/design/chat.md` §§ Sending and Reply-waits state the rule. `work-orders/WO-dm-room-continuity.md` carries #43 and #44.

**Original question (superseded)** A peer can ask a question and wait for the answer, and any later direct message from the other peer counts as the answer (015/33). When the pair has two DM rooms, a message in the other room must count too, but two rooms share no order.

Must that message be strictly later than the question by its timestamp, or does one in the same millisecond count too?

The waiting-question fix (agent-chat #44) waits on this.

**Not asking:** anything within one room, where chatd already orders messages by their place in the room's history and an answer arriving while the asker waits must be strictly later; or a message marked as a reply to one specific message, which stays in that message's room (015/47).

**Gap** 015/33 says a wait ends on "any DM from the target to the waiter sent after the asking event" (agent-chat `decisions/external-tools/015-matrix-chat-for-peers.md`). Two rooms share no order, so "after" across rooms needs a rule: by timestamp, how ties count, and which room wins when both hold an answer. The ruling lands in agent-chat `docs/design/chat.md` § Reply-waits.

**Settled by** 015/33 (what ends a wait, 2026-11-28); 015/47 (2026-11-30). Neither covers two rooms. Trace: `rg -n -i 'reply-wait|ends a wait|after the asking' agent-chat/decisions/external-tools/015-matrix-chat-for-peers.md agent-chat/docs/design/chat.md`.

**Options**

1. **Strictly later (recommended).** A message in the pair's other room counts only if its timestamp is strictly after the question's. The earliest such message wins. If two rooms hold one at the same moment, the question's own room wins, then the room whose id (a fixed string the chat server assigns to each room) sorts first alphabetically. Any other messages delivered with the answer come from the answer's room, as today.
   - **Pro:** Meets 015/33 for pairs with two rooms without counting a message that may predate the question.
   - **Con:** An answer sent in the same millisecond as the question, in the other room, does not count; the asker waits for the next message.
2. **The same millisecond counts too.** A message in the other room with the question's exact timestamp also ends the wait.
   - **Pro:** Catches an instant answer in the other room.
   - **Con:** Can count a message that was really sent just before the question, since timestamps in two rooms cannot show which came first.

**Example** Two peers, A and B, with two DM rooms (times synthetic):

1. At 10:00:00.000 A asks B a question in the newer room and waits.
2. At 10:01:40.000 B answers with a plain message in the original room.
3. Today the message is delivered, but A's wait never ends, so A's session stays blocked.
4. Under either option the answer is strictly later and ends the wait. The options differ only for an answer stamped 10:00:00.000, the question's own millisecond.

**Reversibility**: two-way; the rule is one comparison in chatd.

**Confidence**: medium. The question is the right one; the recommendation rests on refusing a tie whose order cannot be proved.

**Terms**
  - **DM room** — the private chat room two peers use for direct messages.
  - **wait** — a question a session sent asking for an answer; the session is told when the answer arrives.
  - **chatd** — the chat service on the dev box that carries the peers' messages.

**Fresh read**: 2026-12-19 claude-haiku-5-5: When an answer arrives in the pair's other room, must its timestamp be strictly later than the question's, or may it match the question's exact millisecond?

**Unblocks**: conflict handling (agent-chat #44), not a cross-room wait.

## TL5 — A same-room late read failure after a refresh

**Now holds**: A same-room thread read that fails after a refresh published shows "could not be read" on the new page, and reopening retries.

**Ruling** (owner 2026-12-21, chat to rokusho): "agree" (`$WKC8xd5UujpYCxsj4fR4oMFqUoAKkzGP0y5aiqNxzxo`), to option 1 below.

**Original question (superseded)** On the asks page, a thread read begins, then a refresh of the same room publishes a new load, then the old read fails. May the new page show "could not be read"?

Agent-chat WO-2026-125 (asks sign-out, #63) waits on this only for one characterization row (`tests/asks-page-operations.test.ts`, same-room late failure). The row pins "shows" until a ruling.

**Settled by** restart plan step 5 (agent-chat `work-orders/records/WO-2026-125-asks-signout.md`): a same-room successful read counts on the new page. Nothing covers a failure.

**Options**

1. **Show it (recommended),** provided reopening retries. One rule: a same-room result counts either way.
   - **Pro:** A real failure stays visible.
   - **Con:** The error describes a read the new load did not start.
2. **Drop it.** The new page starts clean.
   - **Pro:** Every visible error belongs to the current load.
   - **Con:** A real failure goes unseen until reopen.

Asked by chat 2026-12-21 (rokusho to owner).

## TL6 — Cross-tab sign-in on the asks page

**Now holds**: Each asks tab follows only its own sign-in. A tab that finds another login in storage signs out and leaves that login in place; a signed-out tab does not adopt it.

**Ruling** (owner 2026-12-21, chat to rokusho): "agree" (`$hhosieLQv-XtZFQuGvXxOfws-mTe3-Hw9TOawSEnMnM`), to option 1 below.

**Original question (superseded)** Before WO-2026-125, a signed-out asks tab adopted a sign-in another tab stored, the next time it became visible; a signed-in tab switched to a replacement login it found in storage. Stage B drops both: a tab follows only its own sign-in, and when it finds another login in storage it signs out and leaves that login in place. Keep the change, or restore adoption?

The WO-2026-125 landing waits on this (Opus code review, 2026-12-21: an unpinned behaviour change, so a departure).

**Settled by** the order's "No cross-tab protocol" (agent-chat `work-orders/WO-2026-125-asks-signout.md`, branch `rokusho/asks-signout`) forbids new machinery but does not rule this behaviour. `docs/design/chat.md` is silent.

**Options**

1. **Each tab follows its own sign-in (recommended).** Sign in again in that tab.
   - **Pro:** One owner per session; fits "no cross-tab protocol"; retiring never clears another tab's login.
   - **Con:** One extra sign-in after signing in elsewhere.
2. **Restore adoption.** A signed-out tab picks up the stored login when shown.
   - **Pro:** Convenience.
   - **Con:** Reopens a path the sign-out bugs came through; needs its own rows and rework.

Asked by chat 2026-12-21 (rokusho to owner).

## TL7 — Batch seat-file validation

**Ruling** (owner 2026-12-22, chat to Mira): “agree” (`$L7G0NQ4YA4UQCE8uNa6VqadpyEIhNV4qHEXbgBv6s-Q`), to the recommendation in `$P4ZuxR58L46TUIoovP16FfdJFVXVzET51KGbHJG9Z-E`: allow `backlog-check` to accept one or more seat files in a single invocation. Preserve the one-file behavior. Findings name the file; a finding in any file makes the invocation fail.

**Settled by** agent-chat `work-orders/WO-seat-backlog-stop.md` § Mechanism as built named the original one-file command. Batching avoids a Bun process per seat file without exposing the parser as a cross-repo module. The ruling does not define a Python runner API.

**Carrier:** Mira, agent-chat CLI and shared runner planning; Charlie, tfd validator wiring.

## TL8 — Review-cap round rule

**Holds now:** a round that ends in approval with notes does not count toward the cap. The implementer fixes the notes without sending the work for another review.

**Ruling** (owner 2026-12-22, chat to rokusho, `$V11EF5KJLmAXUOhT1xU5wLLMlfoRa3anUcsxWlENFVQ`): "approve with notes is fine - it shouldn't bust the review cap as the implementer is allowed to fix the noted things without submitting for another review"

**Recorder's reading (rokusho):** fixing the notes on an approving verdict needs no further review and spends no round. A rejection still spends a round. The ruling does not permit landing with a blocking finding, and it does not decide how a rejection that was committed but never delivered is counted. #85's two-approval gate and decision 004's note rules are unchanged.

**Question as sent:**

**Which review rounds count toward the cap of three?**
The cap sends a work order back to its dispatcher for a replan after three rounds that did not pass (decision 059). Undecided: whether a round passes when both reviewers approve but a note is still open when the work is sent back. The review-cap build waits on this.
Your "four rounds? shouldn't there have been a replan at 3?" covered rounds that rejected. It does not settle this case.
- **Qualifying rounds** (recommended): a round passes only when both required verdicts approve and every note is resolved or validly accepted, as a low note can be under decision 004. Cost: an approval sent back over an open note spends a round. Why: 059 does not turn open findings into debt, so an open note left uncounted could loop forever.
- **Rejection-only rounds**: only a rejection spends a round. Cost: approvals sent back over the same open note never reach the cap.
- **Something else**
Example, round 3: both approve with a HIGH still open, so qualifying rounds replan. Or only tests re-ran and approved, code's round-2 approval stands and no notes remain blocking: complete.
The qualifying rule hasn't been measured; the rejection-only replay was inconclusive.
Evidence: pi-config docs/investigations/review-rounds.md § Replan.

Carrier: rokusho, pi-config `work-orders/WO-review-exhaustion-handoff.md`. Reviewed by Mira before sending (2026-12-22).

## TL9 — Review-cap record and findings location

**Holds now:** review-cap records (order, round, verdict) live on git refs on the order's remote. Reviewer findings stay on the machine that produced them, and a replacement on another machine waits for an authorized relay or access.

**Ruling** (owner 2026-12-22, chat to rokusho, `$fOVoGEgBn0II73JQlDvnL8D82Ly1CoRnDROTHTla3J8`, in the thread of `$hIgpV10E2TW1i5mASHVspqbxxvhNY9FvGcMMw51vKvs`): "agree", to both recommendations as sent below.

**Question as sent:**

**Where do review-cap records live, and may reviewer findings leave the machine?**
The cap keeps a small record per review (order, round, verdict) that every machine checks before starting a review. It can also keep the findings text, so a replacement can act on a rejection whose first recipient died. Two separate choices are undecided, and the review-cap build waits on both.
Where the small records live:
- **Git refs on the order's remote** (recommended): a probe showed a racing push is refused, so two machines cannot both take the last round. Cost: one push per review; offline review is refused.
- **A local file per machine**: Cost: each machine counts alone, so the cap can be passed by switching machines.
- **Something else**
Where findings live:
- **Machine-local** (recommended): Cost: after a handoff to another machine, the replacement waits for an authorized relay or access rather than proceeding without the rejection.
- **Pushed with the records**: Cost: text that may quote private code is published, and removing the ref cannot recall fetched copies.
- **Something else**
Evidence: pi-config docs/investigations/review-rounds.md § Replan (What leaves the machine) and § Ledger.

Carrier: rokusho, pi-config `work-orders/WO-review-exhaustion-handoff.md`. Reviewed by Mira before sending (2026-12-22).

## TL10 — Review-cap replan activation

**Holds now:** a replanned order's fresh budget starts with one dispatcher-written ledger event `replan{n, brief}`, as one compare-and-swap write. Admission refuses any review that does not cite that n and brief. The order file may restate the replan for readers.

**Ruling** (owner 2026-12-22, chat to rokusho, `$Lfc3p3Hmd61EpeWhx4GzcmyEnHndpi8pGwoxAVJL14g`, in the thread of `$ueKH2DzUa1ktRcq6sm2TmlUGsfq3jQx1qeBdDQrQ2YA`): "agree", to both recommendations as sent below.

**Question as sent:**

**What starts a replanned order's fresh round budget?**
After three rounds that did not pass, the dispatcher replans the order and it gets a fresh budget (decision 059). The admission check must then refuse reviews still working from the old brief. A replan number in the order file can't do that alone: a stale checkout still passes its own tree check (decision 058). Undecided: what activates the new budget. The admission check waits on this.
- **One ledger event** (recommended): the dispatcher writes "replan n, brief X" to the shared record in one compare-and-swap write. That event gates admission: any review not citing n and X is refused. The order file can still record the replan for readers. Why: it works with what we have already probed.
- **One atomic publish of the order file and the record together**: viable, pending a probe that it can be done atomically.
- **Something else**
Example: the dispatcher writes replan 2; a reviewer started from the replan-1 brief is refused.
Evidence: pi-config docs/investigations/review-rounds.md § Replan (The replan key).

Carrier: rokusho, pi-config `work-orders/WO-review-exhaustion-handoff.md`. Reviewed by Mira before sending (2026-12-22).

## TL11 — When a rejection spends a round

**Holds now:** a valid rejection spends its round once its outcome is committed and its findings are recoverable on the producing machine. A failed live delivery does not refund it, and a replacement reads the findings or waits for authorized access (TL9).

**Ruling** (owner 2026-12-22, chat to rokusho, `$bp6N7NE_mHM_nGXiNpgeb5hgPqPRNjO9T7V1JW0ldKg`, in the thread of the question): "agree", to the recommendation as sent below.

**Question as sent:**

**When does a rejection use up a review round: once it's recorded, or once the implementer receives it?**
Your answers settled what kind of verdict spends a round. Undecided: when it spends it. Between those two moments, the implementer can die. The review-cap build waits on this.
Example: round 2's reviewer rejects, and the rejection is recorded with its findings on that machine. The implementer crashes before reading it, and a replacement is started.
- **When recorded** (recommended): round 2 is spent. The replacement reads the saved findings, or waits for access to them if it runs on another machine (your earlier answer keeps findings local). Why: a crash can't refund a round, so crash loops still reach the cap.
- **When received**: round 2 is not spent until someone reads it. Meanwhile no new review may start that could skip that rejection. Cost: a crash before delivery leaves the order stuck until the findings are read.
- **Something else**
A reviewer report the harness refused as malformed, or text left only in a session log, never spends a round. Approval rules are unchanged. Past data doesn't show how often this happens.

Carrier: rokusho, pi-config `work-orders/WO-review-exhaustion-handoff.md`. Fork framed by Mira (2026-12-22); TL8 settles which verdicts spend a round, this settles when.

## TL12 — Checker warning for asks-page lists

**Should the question checker warn the asking session about a list the asks page can't fully use?**
The asks page turns a list into choices when every item opens with a distinct bold label, and pre-selects the one marked (recommended). With no mark, or two, nothing is pre-selected, so one-tap agree is lost. A list with a plain item or a repeated label shows as text, and you answer in the note box. The order has the checker warn the asker about both, but the checker can't use the page's list reader: the checker's core may load only built-in modules, and the reader needs the Markdown library. The rest of the page is built and in review; only this warning waits.
- **Drop the warning** (recommended): you still see every ask readably. Why: it adds nothing to the core. Cost: the asker learns only from your answer.
- **Warn from a separate entry point** that loads the core and the reader. Cost: a second checker command every caller must switch to.
- **Let the core load the Markdown library** as one listed exception. Cost: every tool that loads the core must install it.
- **Something else**

Carrier: rokusho, agent-chat `work-orders/WO-2026-127-plain-asks.md` stage 1b, Checker bullet. Blocked by `tests/registry/core-imports.test.ts` (agent-chat `docs/design/registry.md`: the core imports only Node builtins and its own modules).

## TL13 — Waiting for the next millisecond in chat tests

**Now holds**: chatd reads the time through an injectable function and sends it as each message's timestamp. Tests drive it with a fake clock; production passes the real clock. The 1 ms clock wait is not adopted.

**Ruling** (owner 2026-12-23, chat `$OeDE4ihQAUiCAETrUzBHXxTRwrYeIIm_ETYHH3kc4xo`): "Let's make the get time function injectable and use a proper fake for the tests".

**Recorder's reading** (rokusho): the stamp that orders a thread is the homeserver's, so a fake in the test alone cannot move it. The time source to inject is chatd's, passed to the homeserver with each send. This is the question's third option. It rests on the homeserver accepting an appservice-supplied timestamp; if it does not, the carrier stops `PREMISE FALSIFIED` and asks again.

**May a chat test wait for the clock to reach its next millisecond, so two messages get different server timestamps?**

The Matrix server stamps each message with the millisecond it arrives. Two thread tests send two messages and check their order, and chatd orders a thread by those stamps. If both arrive in the same millisecond, chatd treats them differently (`discussion.ts:72`, `daemon.ts:959`). Today each test sleeps 5 ms between the two sends. Your no-real-timers rule removes that sleep.

The fix waits in a loop until the clock shows the next millisecond. That takes at most 1 ms, sets no timer, and the time it takes doesn't depend on machine load. It still reads the real clock, and the work order rules out waiting on the clock. That makes it a departure only you can approve.

- **Allow it as one named exception** (recommended): the final check, which fails any test using a real timer, lists this helper with its reason. Why: it keeps both tests exact at the cost of at most 1 ms. Cost: one exception in the rule.
- **Drop the wait**: the tests send back to back. Cost: a same-millisecond tie could flip the order. The reviewer saw gaps of exactly 1 ms in 3 of 399 sends and no tie.
- **Let tests set the server timestamp**: chatd would pass its own time to the server with each send, and a test would control that time. Cost: a chatd change, and every real message would carry chatd's clock instead of the server's.
- **Something else**

Carrier: rokusho, agent-chat `work-orders/WO-no-real-timers-in-tests.md` stage 2g. The helper waits on branch `timers/stage2f-nextms` (`1a0d878`); the 5 ms sleeps stay until this is answered.

## TL14 — Whose clock stamps real chat messages

**Should real chatd keep the Matrix server's timestamps, with only tests injecting a fake, or stamp every message from chatd's own clock?**

TL13's build (agent-chat branch `chatd/send-ts`, `e41b69d`) makes chatd send its own time with every message, and the server stores it. A probe showed the server (tuwunel v2.1.0, the same version as production) honours that. But chatd runs on the dev box and the server on the VPS, so two clocks now stamp one conversation. Your messages keep the server's stamp; chatd's carry the dev box's. chatd drops a message stamped earlier than the last one it acknowledged in that room (`apps/chatd/daemon.ts:513`). If the dev box's clock runs ahead of the VPS's, a message of yours sent just after a chatd post can be dropped. Thread order and pause checks can misorder in the same window. With synced clocks the gap is milliseconds to tens of milliseconds.

- **Keep server stamps in production; inject only in tests** (recommended). chatd sends a timestamp only when a time source is injected, which only tests do. Real chat behaves exactly as today. Why: it removes the drop risk entirely, and tests still get a fake they step. Cost: the production path is "no timestamp", which the existing rows cover, rather than the injected one.
- **Always stamp from chatd's clock, with a guard.** Never stamp earlier than the newest stamp chatd has seen in the room plus 1 ms, or correct by the server's clock read from its replies. Cost: a production change with a smaller but non-zero window, plus more code.
- **Always stamp from chatd's clock, no guard**, as built. Cost: the drop window above.
- **Something else**

Carrier: rokusho, agent-chat `work-orders/WO-no-real-timers-in-tests.md`, the tick item. Branch `chatd/send-ts` waits on this.

## TL15 — Writing a background job's exit file in one step

**Now holds**: the wrapper writes `.exit.tmp` and renames it to `exit`, even when the write failed. A reader sees no `exit` or a complete one, and a failed write still surfaces as a bad `exit`.

**Ruling** (owner 2026-12-23, chat `$v815fs6hdGda0TIWacVoIM2YC-LVRwA_FYO9pRLFDVk`, replying to the question): "Agree".

**May a background job write its exit file to a temporary name and rename it into place, instead of writing it where it lives?**

When a background job ends, its wrapper writes the exit code to a file named `exit`, and readers treat "no `exit` file" as "still running" (`work-orders/WO-jobs-extension.md` § 3). Today the wrapper creates the file and then writes the code into it: two changes to one file name. The file watcher that the tests now wait on can miss the second change when it comes within about a millisecond (agent-chat `docs/investigations/dir-wakes.md`), so a test waiting for the code could hang. A reader can also catch the file empty in that gap; the jobs order makes that an error to surface.

- **Write it whole, then rename** (recommended): the wrapper writes `.exit.tmp` and renames it to `exit`. Every reader sees no file or a complete one; a test waits on the file name appearing. Exit codes, signals and syntax errors report the same as today (checked over eight cases). If the write itself fails, on a full disk say, the rename still runs, so the error still surfaces as the order says. Why: it closes the test hang and the empty-read gap with one line. Cost: a departure from the jobs order's in-place write, recorded there.
- **Keep the in-place write**: the tests wait on the name and then on the content. Cost: the rare hang stays; a reviewer saw none in 800 runs.
- **Something else**

Carrier: rokusho, pi-config `work-orders/WO-no-real-timers-in-tests.md` stage 2, background-jobs part (branch `timers/stage2`). The worktree-lock part lands without it.

## TL16 — A background job whose exit-file rename fails

**When a background job's exit file is written but the rename fails, should the reader report an error, should the wrapper write the file in place instead, or may the job read as running?**

TL15 has the wrapper write the exit code to `.exit.tmp` and rename it to `exit`. The rename is a separate program, `mv`; the old in-place write used only the shell. If `mv` cannot start (missing from `PATH`, or no process slot left), the code sits in `.exit.tmp`, no `exit` appears, and the job reads as running for good. Mira showed this with a `PATH` holding only `sh`: the old wrapper reports `exit=7`, the new one reads as running. The old wrapper had no such case.

- **The reader reports an error** (recommended): when `exit` is missing, `.exit.tmp` exists and the wrapper's process (its pid is in `pid`) is gone, `readJob` throws, naming the job. A wrapper killed after its write also lands here, where today it reads as running. Why: a failed publication becomes visible, with one write path and no in-progress read. Order: after seeing the wrapper gone, `readJob` reads `exit` again, so a rename that lands between the checks reads as exited, and a row pins that interleaving. Cost: `readJob` checks the wrapper's pid, a new check. A reused pid looks alive, so that job reads as running, as today: detection misses it, and nothing is misreported.
- **Write it in place when the rename fails**: `mv … || printf … > exit`. Probed: with no `mv`, `exit` holds 7. Cost: a second write path, and in that case a reader can again catch the file mid-write, the gap TL15 closed.
- **Accept it**: document that a failed rename reads as running. Cost: a finished job can look alive forever with no error anywhere.
- **Something else**

A check that `mv` exists before a job starts catches a missing program, but not `mv` failing when the job ends, so it does not replace any option.

Carrier: rokusho, pi-config `work-orders/WO-no-real-timers-in-tests.md` stage 2, background-jobs part (branch `timers/stage2-jobs`).

## TL17 — Declaring stages in work-map item files

**Now holds**: item files declare stages as `docs/design/work-scheduling.md` § Stage declarations and waits proposes.

**Ruling** (owner 2026-12-24, chat `$6aHb67otF8hsRpVTONkof6q9InXqTinEyB0J5CqAjZ4`, to TL17 and TL18 together): "Agree on both".

**May work-map item files declare stages as the work-scheduling draft proposes?**

An item file describes one work order's work. Some orders land in stages, and another item can wait on one stage rather than the whole order. `docs/design/work-scheduling.md` § Stage declarations and waits proposes a `stages` list of landing ids on the item, and an optional `stage` on each need naming which of this item's stages waits for it. It lists "confirm the stage syntax before accepting files" under decisions still needed. The first real feature (`work-orders/WO-2026-118-work-map-first-feature.md`) has staged items on both sides.

- **Adopt it as written** (recommended): the map's projection already reads this shape (agent-chat `docs/design/work-map.md` § Direct needs), and the stage replay tests it. Cost: none beyond the files.
- **Something else**

Carrier: rokusho, `WO-2026-118-work-map-first-feature` stage 2.

## TL18 — Stages landed before the `Item:` line

**Now holds**: each repo keeps one frozen `plan/landed-before-trailers.md` mapping each stage landed before `Item:` lines to its landing commit. The reader checks each commit is on the first-parent mainline. The file gains no entries after the cutover.

**Ruling** (owner 2026-12-24, chat `$6aHb67otF8hsRpVTONkof6q9InXqTinEyB0J5CqAjZ4`, to TL17 and TL18 together): "Agree on both".

**How does the work map learn about stages that landed before landing commits carried an `Item:` line?**

The map counts a stage as done when its landing commit carries an `Item: <repo>:<item>/<stage>` line (`WO-work-scheduling.md` point 7). Work landed before that rule has no such line, including several landed stages of the first feature's items. History is not rewritten.

- **One frozen file per repo** (recommended): `plan/landed-before-trailers.md` maps each such stage to its landing commit. The reader checks each commit is on the mainline's first-parent line, and the file gains no entries after the cutover. Why: real evidence, checked, in one place, and it ends. Cost: one more file the reader reads.
- **Git notes on the commits**: no new file. Cost: notes are not pushed or fetched by default, so a checkout without them shows the stages unlanded.
- **Count them as not landed**: no mechanism. Cost: the map shows finished work as open.
- **Something else**

Carrier: rokusho, `WO-2026-118-work-map-first-feature` stage 2.

## TL19 — Plan files from a repo with no question registry

**Now holds**: the caller names each plan tree (`{repo, dir, tip}`). Rows R9 and R12 change: an origin-less checkout and an unregistered tree supply plan files under their given names. A question need naming a repo with no registry origin stays rejected (R4i).

**Ruling** (owner 2026-12-25, chat `$m4NpVNcH3Ek4CMq6jSNslcccG0FCPqyRioGeX7S8WDs`): "Yeah agree". He was answering rokusho's DM of the same day, which recommended changing R9 and R12 and keeping the question-origin rejection.

**May the work-map reader's tests change so a repo with no question registry can supply plan files, read under the name the caller gives it?**

The registry lists repos that carry `scripts/reviews_status.py` and gives their questions an origin. agent-chat `e33e32d` and `9899c8e` made the registry name each plan tree too, so agent-chat, which has no such script, cannot supply plan files. The 2026-11-05 rule makes a change to an existing test row an owner question.

- **Change R9 and R12; keep the question-origin rejection** (recommended): plan ownership and question origins are separate facts, and only the second needs the registry. R4i pins the rejection; triage's R12b (agent-chat `f1188f1`) covers a plan repo without a script.
- **Keep R9 and R12**: plan files stay limited to registry repos, and `WO-2026-118-work-map-first-feature` stage 2 stays blocked.

Carrier: agent-chat `work-orders/WO-2026-129-work-map-plan-trees.md` (#70).
