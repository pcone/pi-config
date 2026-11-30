# WO: standing chat rooms and thread reading

Carries 015/42 and 015/43 (owner 2026-11-28). Slug-only until dispatch (`rules/work-order-numbering.md`). Depends on `WO-peers-membership.md` (the split modules) and `WO-seat-names.md` (names in room posts).

## Goal

The standing rooms exist and have one writer each. Topic rooms follow one naming and archive rule. An agent reading history sees threads collapsed.

## Changes

1. **Standing rooms.** chatd creates `#general`, `#landings`, `#owner-asks`, `#owner-asks-answered`, `#ops` and `#bug-triage` the way it creates `#peers` (`ownedRoom`), with the owner invited. Every puppet in `#peers` joins `#general`. Puppets join the others by need.
2. **`#landings`.** The landing session posts one line after a push to a repo's mainline on the remote succeeds: repo, sha, order, suite result. Nothing is posted before that push. The post's producer is the repo's push path, not each session: `bin/pre-push` cannot see the result, so the post comes from a step after the push. Settle which step at dispatch.
3. **`#owner-asks`.** `@pi-system` mirrors the question registry: a new open question is posted, linked to its registry row. When the row is answered, `@pi-system` reposts the question with its answer to `#owner-asks-answered`, and only then deletes the original. The owner answers in the question's thread, and the asking session records the answer in the registry. The registry is the record; the room is rebuilt from it.
4. **`#ops`.** Certificate watch, chatd restarts, server alerts and heavy-slot contention post here instead of DMing the owner. `WO-peers-membership.md` Change 4's alert moves here: a one-line switch at its `systemDm` site.
5. **`#bug-triage`.** Hand-offs to bug-triage go here, @mentioning it, in place of DMs. Its replies go in the hand-off's thread. APPEND_SYSTEM § Don't route around bugs changes `peer_send` to this room.
6. **Topic rooms.** `design-<repo>-<topic>` and `implement-<repo>-<topic>`, created by whoever opens the topic. The topic line names the order or decision. Archived when its order lands; a design room after 14 days idle.
7. **Owner levels.** The owner's default is mentions-only in every room but DMs; he follows `#owner-asks` and `#landings` fully. chatd never sets a level for the owner (015/17), so this is a setup step for the owner, not code.
8. **Thread reading (015/43).** `read` shows each thread as its root plus reply count, participant count and last activity. `read --thread <root event id>` expands one thread. Pushed messages stay whole (015/38).

9. **Context use (015/44).** The pi extension reports context use after each turn, and the Claude statusline command reports it from `context_window`, with a send that never delays the bar. chatd writes the presence status when the percentage moves by at least one point, adds a `who` column, and keeps one pinned `#ops` summary edited in place.

10. **Disk alerts (015/45).** A 10-minute `statfs` of the dev box's `/` and `/tmp`: post to `#ops` at 80%, at 90% with an @mention of the owner, and once below 75%; one summary line per filesystem. Deferred, carried by a register row added at dispatch: the VPS's disk, via a reporter in the infra repo.

11. **Owner power (015/42).** `ownedRoom` creates every room with the owner at power 100. `#peers` and `#dm-mirror` were raised by hand on 2026-11-29; a startup check keeps each owned room's owner entry at 100.

## Open questions

- **Q-a, Element X threads.** `#owner-asks` relies on threads. Probe on the owner's phone before Change 3 is built: reply in a thread from Element X, and check that the event carries `m.relates_to.rel_type: m.thread`.
  *Answered (2026-11-29):* the owner replied in a test thread in `#peers` from his phone ("Testing thread reply"), and the event carries `m.relates_to.rel_type: m.thread`. Threads work on his client.
- **Q-b, the `#landings` producer.** Which step posts after a successful push. Settle at dispatch, from the landing scripts in each repo.
- **Q-c, the registry source for `#owner-asks`.** tfd's `scripts/reviews_status.py` is the source the status bar uses, and pi-config has none. Each repo with a registry is mirrored; a repo without one posts nothing.
  *Superseded (owner, 2026-11-30):* pi-config gets a registry. See § Owner asks plan.

## Preparatory refactor

`ownedRoom` and `systemDm` live in `apps/chatd/owned.ts` after `WO-peers-membership.md`. The standing rooms join that module through one table of room definitions, replacing per-room code. At dispatch, check whether the table needs the module split further.

## Acceptance

To be written at dispatch, one row per change, after Q-a and Q-b are settled.

## Carried from WO-seat-names

- **A flaky checkpoint row in full runs** (same landing): `tests/e2e-checkpoint.test.ts` "reads haystack files and finds needles" failed 3 of 4 clean full runs at the landing tip, passed every run alone and every run with a debug print added, and passed on the previous tip. Cause not found.

- **A renamed session loses its old threads** (build 2 review, M5): thread replies push to participants by Matrix user id, and a rename hands over to a new user id, so replies in threads the old name posted in miss the renamed session. Fix with a row: the hand-over carries thread participation over, or the participant check maps a finished old account to its successor.

## Build split (dispatcher, 2026-11-29)

The order lands in three builds, each reviewed and landed on its own:
1. **Standing rooms and alerts:** Changes 1, 4, 7 (docs only), 10 and 11, plus the Preparatory refactor.
2. **Threads:** Changes 8 and 5, plus threaded sends (§ Threaded sends, owner 2026-11-29).
3. **Registry and landings:** Changes 3, 2 and 6, then Change 9.

### Build 1 spike

- Rooms: `OwnedRooms.room(alias, invite)` (`apps/chatd/owned.ts:29`). Its callers are `daemon.ts:104` (`peers`) and `:106` (`dm-mirror`).
- Owner alerts that go to `#ops`:
  - `OwnedRooms.alert` (`owned.ts:140`), the rejoin failure;
  - `dailyOwnerDm` (`owned.ts:155`), the certificate watch;
  - `onEncrypted` (`daemon.ts:273`), the encrypted-message notice;
  - a new line at each chatd start.
- `verbs.ts:182` `system_mail` mails sessions, not the owner, and stays a DM. Heavy-slot contention has no producer in chatd yet; it posts to `#ops` when one is built.

### Build 1 acceptance

- At start, one table of room definitions creates or finds `#general`, `#landings`, `#owner-asks`, `#owner-asks-answered`, `#ops`, `#bug-triage`, `#peers` and `#dm-mirror`, each with the owner invited at power 100. `#peers` and `#dm-mirror` keep their current behaviour (the existing rows pass unchanged).
- A startup check sets the owner's power to 100 in each owned room where it is lower. A row lowers it, restarts chatd and sees 100.
- Every puppet in `#peers` is in `#general`, through `ensureMember`, at the same points `ensurePeers` runs: hello, reconcile and the hand-over. A finish removes it from `#general` along with every other room.
- The rejoin-failure alert, the certificate watch and the encrypted notice post to `#ops`, not the owner's DM. The certificate watch keeps its once-a-day rule. Each start posts one line to `#ops`.
- Disk alerts (015/45): a 10-minute `statfs` of `/` and `/tmp` on the box chatd runs on.
  - It posts to `#ops` at 80%, and at 90% with an @mention of the owner, each once per crossing.
  - It posts once when usage falls back below 75%.
  - The thresholds and the paths live in chatd's config, and a test seam supplies `statfs`.
  - Its state survives a restart, in `@pi-system`'s account data, the way `dev.pi.daily_dms` does.
  - The VPS's disk is deferred: `docs/TODO.md` § Chat deferrals.
  - The pinned `#ops` summary's line per filesystem (015/45) comes with the pinned summary itself, Change 9 in build 3. Build 1 posts the crossings only.
- `docs/design/chat.md` § Rooms gains the table. It also states the owner's notification levels as a setup step for him (Change 7): mentions-only everywhere but DMs, with `#owner-asks` and `#landings` followed in full.

## Threaded sends (owner 2026-11-29, in the terminal)

Asked "how are we uniquely identifying messages, rooms etc to reply in", the owner was offered the shape below, and answered "yeah I like all of this":
- **Ids.** A room is named by its alias (`#peers`) or, for a DM, by the peer's name. chatd maps either to the Matrix room id. A message is named by its Matrix event id, which is unique on the server.
- **Pushed mail shows the event id,** for example `[owner in #peers, $…] text`. Mail inside a thread also names the thread root.
- **`send <room> --thread <event id> <text>`,** and a `thread` parameter on `chat_send`. The room stays explicit. chatd checks that the event is in that room, and fails naming both when it is not.
- **chatd resolves the root.** An event id inside a thread resolves to that thread's root, so an agent passes the id of whichever message it answers.
- **Full event ids,** with no short handles: a second identifier would have to stay in sync with the first.
- **Rejected:** omitting the room and having chatd look up the room from the event. Matrix cannot fetch an event without its room, so chatd would keep a map from event to room, a second record that can drift.

### Build 1 landed (2026-11-29)

Pushed at `1991904` after a green full suite (1821 pass, 0 fail), and chatd was restarted on it. The start created `#general`, `#landings`, `#owner-asks`, `#owner-asks-answered`, `#ops` and `#bug-triage`, with the owner invited at power 100 in each. `#general` holds all 7 live sessions and `@pi-system`. `#ops` holds the start line.

### Build 2 acceptance (dispatcher, 2026-11-29)

Builds § Threaded sends (owner 2026-11-29), Change 8 (015/43) and Change 5.

- **Event ids in mail.**
  - Every pushed message's label carries its event id: `[owner in #peers, $…]`, and `[owner, $…]` in a DM.
  - A message inside a thread also names the root: `[owner in #peers, $reply, thread $root]`.
  - The `Pushed` shape gains `thread?: string`, the root's event id, set at the one place `render` builds a `Pushed`.
- **Threaded send.**
  - `chat_send` gains `thread`, and the CLI `send` gains `--thread <event id>`.
  - chatd fetches the event from the target room. An event missing from that room fails, naming both the event and the room.
  - An event inside a thread resolves to its root. chatd posts with `m.relates_to: {rel_type: "m.thread", event_id: <root>, is_falling_back: true, m.in_reply_to: {event_id: <given id>}}`.
  - `thread` with `replyTo` is an error, since a thread reply already quotes its parent.
- **Thread reading (015/43).**
  - `read` shows each thread as its root plus `N replies, M participants, last <time>`. Replies don't appear in the main list.
  - `read --thread <root event id>` (CLI) and `chat_read` `thread` list the root and its replies in order.
  - A thread is read from the homeserver's `/relations/{root}/m.thread`. chatd keeps no thread state.
- **Pushed messages stay whole (015/38).** A reply pushed to a session is shown in full, with its thread named.
- **`#bug-triage` hand-offs (Change 5).**
  - `APPEND_SYSTEM.md` § Don't route around bugs, under *3. Fail hard*, posts the hand-off in `#bug-triage`, with no @mention and no `requireOnline` (superseded ruling above).
  - bug-triage's own instructions (`extensions/bug-triage.ts`, or wherever its role prompt lives) reply in the hand-off's thread with `thread`.
- **Docs:** `docs/design/chat.md` § Socket protocol, § CLI, § Pushed messages and § Rooms.
- **`requireOnline` in a room send** (owner 2026-11-29, in the terminal; build 2 PLAN MISMATCH). Offered: check the mentioned peers; refuse the flag in rooms; or keep hand-offs as DMs. He chose "Check mentioned peers". A room send with `requireOnline` must @mention at least one peer. It fails with code `offline`, naming them, if any mentioned peer is offline, and nothing is posted.
  *Superseded (owner, 2026-11-29, in the terminal):* asked "this wouldn't also be solved by just making bug triage monitor the channel?" and "do we even need the @mention? … maybe that shouldn't be done by @ing bug triage?". He was offered the shape below and answered "yeah this sounds good":
  - **The room is the signal.** The room table gains a per-room list of the seats pushed every message in that room. For `#bug-triage` the list is `[bug-triage]`. A top-level message in `#bug-triage` is a report; discussion goes in its thread. No @mention is needed.
  - **A thread reply pushes to the thread's participants,** in every room: the root's sender and everyone who replied. chatd reads them from the homeserver's relations and keeps no list.
  - **`requireOnline` is for DMs only.** A room send with it fails, naming the flag. Reports need no online check: the room keeps them, and bug-triage gets them from its backlog when it reconnects.
  - The held "check mentioned peers" patch is dropped.
- **Who posts in a standing room** (dispatcher's reading, 2026-11-29). Change 1 says "puppets join the others by need", and 015/42 names one writer for several rooms: `@pi-system` for `#owner-asks`, `#owner-asks-answered` and `#ops`, and the landing session for `#landings`. The room table carries this as each room's posters: `system` (only `@pi-system` posts; a session's send is refused, naming the room) or `sessions` (any session may post). A session's send to a `sessions` room it is not in joins it through `ensureMember` first: that is the "by need". `#landings` is `sessions` until build 3 names its producer.
  - **Join by need is gated by the table** (dispatcher, review of build 2). It applies only to a `sessions` room with `puppets: false`, which is `#bug-triage` and `#landings`. A session missing from a `puppets: true` room (`#peers`, `#general`) is a broken invariant: the send throws, naming it. 015/40 keeps `ensurePeers` as the one path into `#peers`.
- **A banned sender** (owner 2026-11-29, in the terminal): offered "a ban refuses the send" or "a send lifts the ban": chose "Ban refuses the send". A banned session's send fails, naming the ban, and posts nothing. Only the owner, or whoever banned it, lifts a ban.
- **`requireOnline` to `owner`** (owner 2026-11-29, in the terminal): offered an error or ignoring it as before: chose "Error". A send to `owner` with `requireOnline` fails, naming the flag, because chatd holds no presence for the owner.
- **A ban at start** (owner 2026-11-29, in the terminal): asked whether a ban holds when a session starts and chatd puts it back in its rooms. He chose "Hold, except #peers". In `#general` and in a seat's push-list room (`#bug-triage`), a hello or reconcile skips a room the puppet is banned from and posts that to `#ops`. `#peers` still takes every live session back (015/40). The rename hand-over follows the same rule (owner 2026-11-29, in the terminal). Asked whether a rename should keep a ban the new name has, except in #peers, or lift it, he chose "Same rule". The hand-over skips such a room and posts a note to `#ops`.

### Build 2 landed (2026-11-29)

Pushed at `3c78d86` after a green full suite (1857 pass, 0 fail). chatd restarted, restored both Claude sessions, and all 7 sessions came back online. The ban-at-start rule above is a follow-up, built before build 3.

## Topic room list (proposed in `#general`, 2026-11-29)

The owner asked in `#general`: "we should add feature lane implementation/design channels soon - discuss and come up with a list? don't implement yet". The sessions agreed the list below in that thread. It follows 015/42's grammar and sessions/005 rule 6 (no per-lane rooms). Not yet ruled: Q2, membership. Q4 (implement rooms persisting across follow-ups) was withdrawn by its proposer: the rule stands, and an implement room closes when its order lands.

- **Design rooms,** one per concept area, archived after 14 days idle:
  - tfd: `identity` (nominal identity, instance keys, canonical paths), `memory` (the model, LUR, arenas, counts, tfd-mem), `runtime` (tfd-rt: floats, buffers, the cage; the cage's per-thread table, gh #596, is live), `effects-and-concurrency` (effect rows, handler values, capabilities, tasks and suspension), `ffi` (C ABI, header import, linking, purity), `stdlib-surface` (518, the builtins migration into stdlib; the surface gate; the sugar rule A124). This is one room, not a separate `builtins` (sigma), `frontend` (annotator, name resolution, typed IR), `perf` (C parity, the compile-cost floor), `harness` (suite, gates, ratchets, review tooling).
  - pi-config: `chat` (chatd, seats, membership), `subagents` (lifecycle, routes, checkpoint).
- **Implement rooms,** one per live order, archived at landing: `implement-tfd-555`, `implement-tfd-518`, `implement-tfd-548`, `implement-pi-config-chat-rooms`.
- **Not yet:** loops and chains, landing, checkpoint. Each opens with its order.
- **Topic line:** `WO-<n> — <title> · <record path> · <what it waits on> · pull, @mention to wake`. The order part is fixed. The wait is rewritten when it changes, so a stage or a stall never replaces the order.
- **Q2 as proposed:**
  - the order's sessions at `all`;
  - charlie and the owner at `mentions`;
  - anyone else joins by need at `mentions` and leaves when their dependency lands;
  - subagents never join, because the dispatcher relays their reports;
  - bug-triage is never a standing member, and joins only when an order closes an issue it filed.
- **Follow-up work:** the same order stays in the same room. A new order gets its own implement room. Follow-up that is not an order goes to the concept area's design room.
- **Open for the owner, Q5 (raised by bug-triage):** an implement room whose order stops, is abandoned or is held never lands, so under 015/42 it never archives. Examples: WO-2026-485 (stopped), 482 (abandoned), and 555 mid-replan. Proposed amendment to 42, revised in the thread: an implement room is archived when its order lands or is explicitly dropped, and never on idle. A held order stays open, because it looks the same as a stalled one (518 stage 4 waits on the owner). A drop names its record and the order that carries any residue. A stalled order's topic line names what it waits on.
- **Conventions agreed in the thread:**
  - A topic room is pull plus push. A top-level post reaches members only when they `read` the room. A thread reply pushes to the thread's participants. So the session holding the order opens the room with a top-level post and keeps the work in that post's thread.
  - The topic line names the order, never a stage, because stages are replanned. A stalled order's topic line says what it waits on.
- **For build 3 (from the thread, checked against the code):**
  - Topic rooms stay outside `OWNED_ROOMS`. They are created ad hoc with `rooms create`, and chatd handles them only through the generic paths. Add no table row per order.
  - pi-config orders carry no `status:` field (1 of 98 does). The archiver reads "landed" from the mainline merge whose subject names the order, and "dropped" from the decision or registry row the topic line names. Where a repo's records carry a status (tfd), it reads that.
  - The archiver keys a room to its order by the room's alias, `implement-<repo>-<slug>`, not by its topic line (charlie, sigma). The alias carries the repo, and nobody edits it by hand. An implement alias that does not parse, or a repo with no source row, stops the archiver, naming the room.
  - In tfd, every order record carries a validated `status:` (`scripts/wo_record.py`). An `implement-` room whose order has no record file is reported loudly, never archived (delta).
  - The archiver reads each repo's status source from a per-repo table row. Each row names its source and what that source guarantees. tfd: the record's `status:`, required, so an absent one is an error naming the record. pi-config: the mainline merge naming `WO-<n>`, or the carrier naming the drop; it reads no status field. A repo with no row fails loudly.
  - The archive rule needs a producer: today nothing records a topic room's order, and nothing archives one. Build 3 names the mechanism. The candidate is the topic line as the record, plus a pass that reads each order's state.
  - The `chat_send`/`rooms create` description in `extensions/chat/index.ts` still teaches the superseded `feat-<slug>` grammar (015/19). Fix it in build 3.
  - **The ledger's destination (WO-chat-discussion, 015/46).** `send` with `ledger` @mentions the owner in the thread (`apps/chatd/verbs.ts`, the `ledger` branch of `send`). Once `#owner-asks` exists, build 3 posts the ledger there as `@pi-system`, with a link to the thread, and drops the @mention. The pause (`pausedAt`, `apps/chatd/discussion.ts`) reads the ledger's `dev.pi.ledger` marker in the thread, so the ledger must stay in the thread too, or build 3 moves the marker to a short thread post.

## Owner asks plan (owner 2026-11-30)

Asked by the owner in `#general` (thread `$a-25OShSfIBJd_MSku039PGj__f0U0aMVfRuT_2bd-4`): "We should discuss how open questions from design sessions in tfd and pi-config should reach me." The sessions agreed the plan below in that thread. The scribe's summary offered points 1–6 for a yes or no, and A–C each with a recommendation. In the terminal the owner said "this sounds good", asked whether it rides on tfd's system (it does), then said "yeah yes to the whole plan".

1. **One registry shape.** pi-config gains tfd's registry: `docs/reviews/`, the same row fields and priority bands. `scripts/reviews_status.py` moves to one shared home read by both repos, and is not copied.
2. **A question counts only as a row.** Chat discusses it. A DM to the owner is for unblocking only, and its row is written in the same turn.
3. **`#owner-asks` mirrors the registries** (Change 3), from `reviews_status.py --plain`, blocking first. chatd keeps no copy of its own.
4. **Answers.** chatd tags the owner's reply in a question's thread and posts it to `#owner-asks-answered`. chatd writes nothing into a repo: it has no checkout (015). The asking session writes the answer into the row. `reviews_status.py` compares open rows with `#owner-asks-answered` and reports answers nobody recorded, at session start and on the push path, and fails visibly.
5. **Subagents.** A completion report lists the owner questions the subagent raised, each naming its row. Completion is refused while one has none, on the shape of `requires_parent_reviewers`.
6. **The status bar** counts every registry repo, not only the cwd's (`extensions/owner-asks/lib.ts`).
- **A.** When the asking session has ended, the repo's integrator records the answer.
- **B.** `#owner-asks` notifies the owner per question that blocks work, and batches the rest into a digest. Until the digest exists, every question notifies.
- **C.** A row is pushed as soon as it is written.

Order: the pi-config registry, then `#owner-asks`, then the topic rooms.

Recorder's reading: `reviews_status.py --ref` reads rows at any git ref, so C may be met by reading unpushed branches, not by an early push. Settle at the build spike, from the record of which refs a session's rows live on.

First rows for pi-config: bug-triage's two questions, asked by DM: a `max_tokens` cap on the flash route (its 402s are the account balance, not a rate limit), and a retry policy for 429s. bug-triage's measurement: every 429 in the session logs fell in one 4-minute burst (2026-11-29 05:51–05:56Z) across five sessions, during the `#general` reply storm. None since. The policy guards against a burst, not a live outage.

