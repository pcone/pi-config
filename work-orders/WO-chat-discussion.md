# WO: group discussion without reply storms

Asked by the owner on 2026-11-29 in the terminal, after a `#general` question drew every session into dozens of replies. He wanted to "tweak how group discussions work to make them a little more organic and less costly". Slug-only until dispatch (`rules/work-order-numbering.md`). Runs before `WO-chat-rooms.md` build 3.

Research: `~/Developer/notes/group-discussion-research.md`. Frameworks serialise speakers and limit rounds. Extra rounds rarely help on tasks with a checkable answer. Prompt-only "should I speak" gates are miscalibrated, so they need logging. Jitter breaks synchronised senders. Delphi rounds pass through a facilitator's summary.

## The storm, as built

An `@room` (classify arm 9) wakes every non-subagent member at once, each starts a turn, and each posts. Every post is a thread reply (arm 8), which wakes every participant again.

## Changes

1. **Broadcast is a push kind.** `classify` marks a push from arm 8 or arm 9 as `broadcast`, and every other push as `direct`. It stays the one push rule, and the kind travels with the queued event.
2. **A broadcast never steers.** It is delivered as `followUp`, whatever its `dev.pi.delivery` says.
3. **One delivery per thread.** At a turn boundary, a session's queued broadcasts for one thread (or one room, outside threads) arrive as one injection. A session woken later sees the replies that came before it.
4. **Staggered wake.** chatd holds each recipient's broadcast for a random 5–30 s, drawn per recipient, before it enters the session's queue. A direct push is never held. The hold lives in the delivery queue and is not written to disk: a restart re-offers the events from the backlog.
5. **The label carries the thread's size and the rule.** A broadcast's label adds `broadcast, <n> replies from <m> sessions`. The standing instruction (APPEND_SYSTEM § Peers) is to reply to a broadcast only to disagree, correct, or add a fact nobody has posted. Agreement is never a reply. Each session logs its reply-or-silent decision to its session file as a custom entry, so the gate can be measured.
6. **Budget and pause.**
   - A session may post at most 2 messages to a thread since the thread's last restart.
   - A restart is any owner message in the thread, or a message from the thread's root author.
   - chatd refuses a third post with code `refused`, naming the rule and the restart condition.
   - When the scribe has used its budget, it posts the ledger: settled (pending the owner), open (options and a recommendation each), and claims in progress. The ledger carries `dev.pi.ledger: true` and @mentions the owner. Once `#owner-asks` exists (WO-chat-rooms build 3), the ledger goes there instead, with a link to the thread.
   - While the newest ledger in a thread is newer than its newest restart, arm 8 pushes nothing for that thread. @mentions and DMs still push.
   - chatd reads the pause state from the thread's own events, and keeps none of its own.
7. **The scribe.** The session the question was addressed to. Otherwise the first replier, which says "scribing" in its reply. The scribe's ledger is exempt from its budget.
8. **Etiquette** (APPEND_SYSTEM § Peers):
   - Before real investigation or prototyping, post "looking into X, back in ~N min". If you drop the work, say so.
   - Never send a bare acknowledgement.
   - A multi-part question settles part by part: the ledger keeps settled parts settled. The scribe may split large parts into their own threads, each with its own budget.

## Answered (owner, 2026-11-29, in the terminal)

- **Order and scope.** Offered: build items 1–4 and the etiquette now, before WO-chat-rooms build 3; a fixed random 5–30 s gap; and pause-with-ledger in place of a hard cap on rounds, with a 2-round budget and the ledger going to `#owner-asks` once it exists. He answered "I agree on your recommendations".
- **Why a pause, not a cap.** In his words: "suspect the hard limit on rounds might help with things with straight answers, less sure about design discussion, especially where the thing being discussed has multiple facets … we could wait for me to read and reply if we want to cap turns without ending discussions?"

- **After review** (owner 2026-11-29, in the terminal), each offered with a recommendation:
  - The ledger marker is a `ledger` option on `chat_send` and `chat send --ledger`, refused for anyone but the scribe: "Add it".
  - The budget and pause apply only to threads in rooms, never in a DM: "Rooms only".
  - The reply-or-silent log is pi only for now, counted per thread: "pi only for now". Claude-side logging is carried to a later order.

Recorder's reading: the "2-round budget" is implemented as 2 posts per session per thread since the last restart. It counts posts per session because a round is not a thing chatd can observe.

## Not in scope

- Repeating rounds when nobody replied. That needs a timer and saved state; the cheaper path is for the asker to @mention a named session.
- A `react` verb (new public surface).
- Consuming digests (S4).
- A reply cap per thread, which the budget and pause replace.

## Acceptance

One row each:
- An arm 8 or arm 9 push is `broadcast`, and every other arm is `direct`.
- A broadcast is delivered as `followUp`.
- Two queued broadcasts for one thread arrive as one injection.
- A broadcast is held 5–30 s before it is queued, and a direct push is not held. The clock is a seam.
- The label shows the reply and session counts.
- A third post by one session to a thread is refused, and an owner message lets it post again.
- After a ledger, a thread reply pushes nobody but @mentioned peers, and an owner message restores pushes.
- A ledger post by the scribe is accepted over its budget.
- A restart re-offers held broadcasts from the backlog.
- The etiquette text is in APPEND_SYSTEM § Peers.
