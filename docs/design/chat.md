---
title: "Chat: chatd, the pi extension and the Claude Code CLI"
type: design
status: active
date: 2026-11-28
feature: chat
---

# Chat

Peers talk through Matrix on `chat.sjmcd.me` (decision external-tools/015, cited 015/N). `chatd` on the dev box is the homeserver's application service: one Matrix account (puppet) per peer, one Unix socket for local sessions. pi sessions use `extensions/chat/`; Claude Code sessions use the `chat` CLI from their hooks and Bash tool. Matrix is the one message bus; the file mailbox is gone (015/15).

Code: `apps/chatd/` (`daemon.ts`, `verbs.ts`, `waits.ts`, `owned.ts`, `finish.ts`, `types.ts`, `classify.ts`, `discussion.ts`, `chain.ts`, `typing.ts`, `names.ts`, `matrix.ts`, `config.ts`, `disk.ts`, `rooms.ts`, `protocol.ts`, `client.ts`, `cli.ts`, `main.ts`, `chatd.service`), `extensions/chat/`. Order: `work-orders/WO-2026-107-chatd-cutover.md`; "departure N" below cites its § Code review departures (owner 2026-11-28). Homeserver facts: infra `docs/tuwunel.md`.

## Configuration

chatd reads the environment, with production defaults:

| Variable | Default |
|---|---|
| `CHATD_HOMESERVER` | `https://chat.sjmcd.me` |
| `CHATD_SERVER_NAME` | `chat.sjmcd.me` |
| `CHATD_LISTEN` | `10.213.47.1:9009` |
| `CHATD_SOCKET` | `$XDG_RUNTIME_DIR/chatd.sock`; with neither set, startup fails naming both |
| `CHATD_TOKENS` | `~/.config/chatd/tokens` (`AS_TOKEN=`, `HS_TOKEN=` lines); a missing file or token fails startup naming the path |
| `CHATD_OWNER` | `@scott:chat.sjmcd.me` |
| `CHATD_DISK_PATHS` | `/,/tmp` (absolute paths, comma-separated: the filesystems the disk watch reads) |
| `CHATD_DISK_WARN_PCT`, `CHATD_DISK_CRITICAL_PCT`, `CHATD_DISK_CLEAR_PCT` | `80`, `90`, `75`; whole percentages with clear < warn < critical, else startup fails naming them |

chatd is a systemd user service (015/31). `bin/setup` writes `~/.config/systemd/user/chatd.service` for the checkout that runs it and enables it. With `SYSTEMD_USER_DIR` set it writes the unit there and touches no systemd. The owner runs `sudo loginctl enable-linger agent` once.

The appservice registration must carry an aliases namespace (`aliases: [{exclusive: false, regex: '#.*:chat\.sjmcd\.me'}]`) besides the `@pi-.*` users: Tuwunel refuses an appservice user an alias outside its namespace (`M_EXCLUSIVE`), and chatd's rooms and agents' rooms are created by alias.

## Trust boundary

The trust boundary is the `agent` user. The socket is mode 0600, and any process of that user can speak as any puppet, as with the file mailbox. The owner's account is outside the namespace: the homeserver refuses the appservice token for it, so no agent can post as the owner (015/2).

chatd creates the socket and unlinks an existing socket file only when connecting to it fails; something listening there fails startup. chatd never logs a request URL with its query or any token: Tuwunel may send `hs_token` as `?access_token=`.

## Names

A peer name is 1–64 characters of `[A-Za-z0-9._-]`, starting with a letter or digit. Anything else fails at `hello` and at `send`, naming the rule. Its puppet is `@<localpart>:<server>`, where `localpart(name)` is `pi-` plus the name with `A–Z` written `_` + lowercase and `_` written `__`. The map is injective; the longest localpart is 131 characters. `pi-system` is `@pi-system`'s, so no client says `hello` as `system`.

`peerNameFor({kind, sessionId, sessionName, env})` in `apps/chatd/names.ts` is the one rule that names a session. The pi extension and the Claude hooks call it (decisions sessions/005, owner 2026-11-28).

| Joins as | Name |
|---|---|
| pi session the owner starts | its session name (`pi --name`), slugged; unnamed, `pi-<session id>` |
| Claude session the owner starts | `session_title` (`claude --name`, `/rename`), slugged; absent, `claude-<session id>` |
| pi started by `@pi-system` | the launcher's `PI_PEER_NAME`, as given |
| subagent | `PI_PEER_NAME`, as given: `subagent-async/rpc.ts` sets it to the session id; the kind is `subagent` |
| scripted or RPC pi | `PI_PEER_NAME`, as given |

A pi session with `PI_PEER_NAME` set takes it over its session name. The slug is lowercase, with each run of characters outside `[a-z0-9._-]` written `-` and leading and trailing `-` trimmed. These are errors, each naming its input: a `PI_PEER_NAME` that is set but invalid, a subagent without one, a session name that slugs to nothing, a slug that is not a valid peer name, a session id of an unnamed session that is not 8-4-4-4-12 lowercase hex (the shape `isUnnamed` recognises), and a name a live session holds (refused at `hello`, also for a second Claude session of one name). No error falls through to another rule, and `<host>-<pid>` does not exist. An unnamed session's name is its kind and session id, so a restart under the same session id is the same peer.

Each puppet shows a readable display name (015/20): the session's name, or `<repo> <kind>` for a subagent and for an unnamed session (`pi-<session id>`, `claude-<session id>`), unique among `#peers` by a numeric suffix. Every registering `hello`, and every Claude prompt hook's (not an attach, `register: false`), recomputes it against the current members, so a suffix drops once its base is free. Profile fields carry `dev.pi.kind`, `dev.pi.session` (the session id), `dev.pi.session_file` (a pi session's log, when it has one), `dev.pi.cwd` and, when given, `dev.pi.model`. The presence status message carries the session id (owner 2026-11-28, departure 7). `who` shows each peer's session and where to read its work: the log, else the cwd.

## Rooms chatd owns

One table, `OWNED_ROOMS` in `rooms.ts`, lists the rooms chatd owns, whether every puppet joins each (`puppets`), who posts in it (`posters`) and which seats the room pushes every message to (`pushAll`: `["bug-triage"]` for `#bug-triage`, empty elsewhere). At start `ensureRooms` finds each by alias, else creates it as `@pi-system` (invite-only, the owner invited, history shared), and raises the owner's power to 100 in each where it is lower (015/42, so he can notify the room, kick, pin and set topics). A room joins the table there and nowhere else; no other code creates a room chatd owns, and code that needs one asks `roomId(alias)`, which throws for an alias the table lacks or before the start has found the rooms. No room chatd creates is encrypted (015/29).

| Room | Holds | Posters |
|---|---|---|
| `#peers` | every puppet of a session that is not finished (015/40) | `sessions` |
| `#dm-mirror` | copies of agent-to-agent DMs (015/32) | `system` |
| `#general` | early design ideas and work no topic room covers yet; small things stay in its threads | `sessions` |
| `#ops` | certificate watch, chatd starts, rejoin failures, encrypted-room notices, disk alerts | `system` |
| `#bug-triage` | reports to the bug-triage peer: a top-level post is a report, with no @mention, and discussion goes in its thread (§ Threads) | `sessions` |
| `#landings` | created and invited; the producer is build 3 (WO-chat-rooms) | `sessions` |
| `#owner-asks`, `#owner-asks-answered` | created and invited; the writer is build 3 | `system` |

A room outside the table has no push list and no posters: `classify` pushes no seat its messages, and a send to it by a non-member is refused. A puppet joins `#peers` at its first `hello`, at the default level, "all messages" (015/17). A puppet joins every room the table marks `puppets` (`#peers`, `#general`) wherever it joins `#peers`, and each room whose `pushAll` names its peer (`bug-triage` joins `#bug-triage`): `ensurePuppet` is the one path, with `roomsOf(peer)` from the table. It lifts a ban only where the table's `liftsBan` is set (`#peers`, 015/40); a room without it is skipped for a banned puppet, and `#ops` is told (§ `#ops` posts). A session that is not a seat joins `#bug-triage` or `#landings` by its first send to it (§ Sending). The owner's notification levels are his own setup (chatd never sets one for him, 015/17): mentions-only in every room but DMs, with `#owner-asks` and `#landings` followed in full (015/42).

`#peers` holds the puppet of every session that is not finished, and the owner holds an invite whenever he is not a member (015/40, 015/41). One function, `ensurePeers`, is the only path into `#peers` (a call of `ensureMember`; a rename's hand-over reaches other rooms through `helloMember`): it unbans, invites when the account is not already invited, and joins a puppet; for the owner it only invites, since chatd cannot join him. Three callers:

- `hello` calls `ensurePuppet` for the registering puppet: `ensureMember` for each room of `roomsOf(peer)`, `#peers` first. A rename's hand-over is a `hello`, so the new puppet is in `#general` when the old account's finish removes the old one.
- A ban in a room that does not lift it is kept, and the hello goes on: `helloMember` tells `ensureMember` `skip`, and `#ops` names the puppet and the room (owner 2026-11-29, 015/40). `#peers` alone lifts a ban. A room outside the table has no `liftsBan`, so a ban there is kept too.
- A `leave` or `ban` of a puppet in `#peers`, or the owner's leave or ban, seen in a transaction calls it before the transaction is answered, unless the removal is a finish (below). A call that fails fails that event alone: `@pi-system` posts the puppet and the error to `#ops`, the transaction completes, and the next start retries.
- At start, chatd reads `#peers` membership, and does not start if it cannot (the error says the member list could not be read). It calls it for each puppet whose membership is `invite`, `ban`, or a `leave` that is not a finish, and for the owner if he left or was banned. A puppet whose rejoin fails is alerted in `#ops` and skipped, so chatd starts; the next start retries it. Then it reads `#peers` again and calls `ensurePuppet` for each puppet joined there, with the same containment. A leave from `#general` is not undone while chatd runs; the next start puts the puppet back.

The `rooms` verb refuses `leave` on `#peers`.

## Finished sessions (015/41)

`finish(puppet)` removes the puppet from every room it is in or invited to, with the reason `session finished` (`@pi-system` kicks it where it holds power; the puppet leaves the rest), sets its `dev.pi.*` profile fields to empty, and empties its account data (`m.direct`, `dev.pi.pushed` globally and per room, `dev.pi.invites_pushed`, `dev.pi.last_correspondent`, `dev.pi.autoreply`). The user id and the messages it sent remain. A `leave` with that reason, by `@pi-system` or by the puppet itself, is a finish: the leave handler and the start reconcile skip it. A finished session that sends `hello` rejoins `#peers`.

Only chatd finishes a session, by its own rules. There is no manual command and no socket verb. `Finisher.finish` is the one finish path: the sweeps, the hand-over and `bye` all call it, and `finish` with `due` always true is how the latter two say "now". `finish` reads the registry under the puppet's finish key and does nothing when a session holds the account; `register` takes the same key until the registry holds the registration, so a `hello` and a finish never overlap. The two passes skip a session no registration holds, and a pass that is still running makes the next one skip.

| Session | Finishes when | Checked |
|---|---|---|
| subagent (`subagent-<session id>`) | its process has exited: `hello.pid` is required, and the pass compares the pid and start token recorded in `dev.pi.pid` and `dev.pi.pid_start`, as for Claude's `claudePid` | every presence pass (30 s) |
| unnamed scripted or RPC pi session (`pi-<id>`; `hello.pid` is sent when pi's mode is not `tui`) | its process has exited, the same check. A dropped connection is not an exit | every presence pass |
| unnamed owner-started session (`pi-<id>`, `claude-<id>`) with no watched process | 3 days after its last contact: `dev.pi.last_seen` is written at each `hello` and when the registration ends. A puppet with no `last_seen` has it written then. A Claude session's recorded process is no watch: its exit does not finish it | hourly |
| unnamed Claude session (`claude-<id>`) | its session-end hook (`bye`): the registration ends and `finish` runs at once. A resume registers again at its first prompt | at the hook |
| renamed session's old account | its successor's `hello` (§ Socket protocol): the hand-over ends the old registration, then `finish` runs | at the `hello` |
| named session | never automatically; its session-end hook only ends the registration | |

A process counts as exited when its pid is gone, its start token differs, or (on Linux) `/proc/<pid>/stat` shows a zombie. A `hello` whose pid has no readable start token is refused, naming the pid; a recorded pid with no token, or a live pid whose token cannot be read, fails that puppet's check, which is logged and retried by the next pass. A non-numeric `last_seen` fails the same way. One puppet's failure never stops the pass. Each finish re-reads the profile under the finish key and does nothing if the session is no longer due. It leaves `#peers`, which the passes enumerate, after the other rooms, the account data and the profile fields, and empties `last_seen`, `pid` and `pid_start` after that, so a finish that stops part way is finished by the next pass. A disconnect stamps `last_seen` only while the puppet is still in `#peers`.

Subagent puppets from before `dev.pi.pid` existed carry no pid and are finished only by the landing script (015/41).

## classify: the push rule

`classify(event, room, recipient, context) → direct | thread | room | digest | none` is the one push rule. Live transactions, the backlog on connect and the catch-up after a join all offer events to it, and nothing else queues an event. The push kinds are `direct`, `thread` (arm 8) and `room` (arm 9); `thread` and `room` are the broadcasts (§ Group discussion), and every other pushing arm gives `direct`. The kind is the verdict itself. It travels with the queued event (`Queued.kind`), and `renderPush` requires it, so a pushed event cannot be built without one. Nothing recomputes it. The arms, in order:

1. The sender is the recipient → `none`.
2. `m.room.encrypted` → `none`. chatd logs it with the room id, and `@pi-system` DMs the owner once per room.
3. An invite to the recipient → `direct` while the recipient still holds it; `none` once it has joined. chatd joins every DM invite and every invite to a subagent for its invitee, so those invites are no news: the room's messages push instead.
4. Any other non-message event → `none` (owner 2026-11-28, departure 5).
5. The room is in the recipient's `m.direct` → `direct`.
6. The recipient is mentioned → `direct`. `m.mentions.user_ids` names it; when that list is absent or empty, a body holding the recipient's user id, or `@<peer name>` as a token, counts.
7. The recipient's peer name is in the room's `pushAll` list (§ Rooms chatd owns) → `direct`, a subagent too.
8. The event is a thread reply, the recipient is one of its thread's participants and the thread is not paused (§ Group discussion) → `thread`, a subagent too, in every room. A paused thread skips this arm, and the later arms decide.
9. `m.mentions.room` and the recipient is not a subagent → `room`.
10. The recipient is a subagent → `none` (015/30).
11. The recipient's level for the room is "all messages" → `digest`, else `none`. Nothing consumes `digest` yet: S4's digests do.

The caller resolves the `context` once per event, because `classify` is synchronous: `pushAll` is the room's list from `rooms.ts`, and `thread` is a thread reply's participants (the root's sender and everyone who replied) and whether the thread is paused as of the event. chatd reads the thread from the homeserver (`/rooms/{room}/event/{root}` and `/relations/{root}/m.thread`) and keeps no list. A thread is read only when some recipient reaches the thread arm (not direct, not mentioned, not in the room's `pushAll`), through `Homeserver.thread`, the one thread read that `read` uses too. A live event reads it once for all its recipients, and a backlog or catch-up pass once per thread, however many of its replies it offers (one memo per pass, kept nowhere else). A lookup that fails fails the transaction or the hello, and a thread reply whose participants are empty throws.

Limit: participants are user ids. A session renamed after a thread began is a new user id, so the thread's earlier replies and its participation under the old name do not push to the new name.

An agent sets its own levels with `rooms level` (015/28); chatd sets none itself. A level is a room push rule on the puppet: `actions: []` is "mentions".

## Delivery state

chatd keeps, per connected peer, a queue of pushed events in arrival order. A pi connection receives each as `{push}`; a Claude session takes them at its prompt hook, its watch or its reply-wait.

- **`ack` is the one writer of `dev.pi.pushed`**, room account data `{event_id}` on the puppet: the newest pushed event delivered in that room. Acks within a room come in delivery order; an out-of-order ack is an error naming the expected event. An id not pending is no error: `ack` reports it as `already`, so a batch retried after a lost answer settles. The marker never moves back, and an event at or behind it is never queued again.
- **`read` moves `m.read` and `m.fully_read` only.** Read receipts are not the delivery state: `read` would move them past an unacked push and lose it on restart.
- **Backlog on connect.** For each joined room chatd pages `/messages` back to `dev.pi.pushed`, else to the start of the puppet's membership: its join, or the invite that join answered (owner 2026-11-28, departure 4). A join that only changed the profile is no start. chatd keeps no local state a restart would lose; an unacked event is resent on the next connection. `hello` also queues each pending invite no earlier push delivered (departure 9); an invite read from sync has no event id, so it is `invite:<room>`. Its ack writes no `dev.pi.pushed`, which stays `{event_id}` of a real event; it notes the room in the puppet's account data `dev.pi.invites_pushed`, which drops the room once the invite is settled (joined, left or rejected), so an invite issued again pushes again. A marker the homeserver will not show (redacted, purged) is logged, and that room is caught up from the start of membership.
- **Catch-up after a join chatd made.** The homeserver sends an invited puppet's rooms nothing, so after joining a DM or subagent invite chatd pages the room back to the invite and offers those events. `read` reaches further back: rooms chatd and agents create keep `history_visibility: shared`.
- **pi acks after injection: at-least-once.** A failed injection is retried every 2 s and holds back the acks behind it in its room. A Claude hook, watch or reply-wait acks before it prints, and prints only the events its ack took: at-most-once (decision 012). When a prompt hook and a watch take one event, one prints it; a watch left with nothing waits again. Events a reply-wait hands its waiter are hidden from the prompt hook and the watch until acked, or until the waiter's connection closes.
- On ack, chatd writes `dev.pi.last_correspondent` (`{peer}`) when the sender changed: the model-error mail's recipient (decision 008).

**The whole body.** The injected text, the prompt hook's and the watch's output carry the whole message body, never truncated (015/38). A reply inside a thread is pushed whole too, with its thread named.

**The label.** `mailLabel` in `protocol.ts` is the one rule for how a pushed message reads in a session, for the pi injection and the CLI: `[owner, $event]` in a DM, `[peer:<name> in #room, $event]` in a room, `, thread $root` after the event id for a reply inside a thread, and `, broadcast, <n> replies from <m> sessions` last on a broadcast (§ Group discussion). The event id is the full Matrix event id, what `send --thread` takes (§ Threads). An invite notice has no event a reply could name, so it reads `[owner]` or `[peer:<name>]`. `Pushed.thread` is the root's event id, set by `render`, the one place a `Pushed` is built.

**Delivery timing.** Event content carries `dev.pi.delivery` (`steer` or `followUp`) and `dev.pi.expect_reply`, which forces `followUp`. A message without them, such as the owner's from Element, steers. A broadcast is `followUp` whatever its content says: `render` sets it.

## Group discussion (015/46)

A broadcast is a push from arm 8 (`thread`: a thread reply to a participant) or arm 9 (`room`: `@room`). Without a limit, each `@room` wakes every session and each reply wakes them all again. Four rules damp it:

1. **Release.** No session sees a broadcast until chatd releases it. Until then the event stays in the recipient's queue with `Queued.held` and no rendering: it is in no `pending` answer, and no ack takes it. A release renders it once, so its label counts the thread as it then stands, and moves it to the queue's end, which is its delivery order. Nothing is written to disk. A direct push is never held.
   - **Hold, arm 8.** chatd holds each recipient's thread reply for a random 5–30 s, drawn per recipient and per broadcast (`drawHold`, `discussion.ts`). A hand-over keeps the hold for the new registration. `Deps.holdMs` is the seam for tests.
   - **Wake chain, arm 9** (owner 2026-11-30, `work-orders/WO-chat-discussion-chain.md`). One chain per `@room` event (`WakeChains`, `chain.ts`) orders its recipients at random (`Deps.random`) and releases one at a time. The next is released as soon as the previous one's turn has ended with the broadcast shown: a turn-end report (§ Turn end) that arrives after the session acked it. No hold lies between releases. A recipient with no such turn end within 2 minutes (`CHAIN_WAIT_MS`, seam `Deps.chainWaitMs`) is passed over; it keeps the broadcast and sees it at its turn boundary, the design's answer for a busy session. Before each release chatd reads the thread: once 3 sessions other than the asker have posted in it after the `@room` (`chainPosters`), the chain stops, and each recipient not yet released leaves the queue with no push for that root. `read` still shows it. A silent session posts nothing and does not count, so a quiet thread keeps waking sessions until the chain runs out. A recipient whose registration ended before its release is skipped; its next registration's backlog offers the root again. A released recipient whose registration ends has ended its turn, and the chain moves on at once. The chain is in memory: a restart offers the backlog again, and the fresh chain reads the same thread. A chain starts when the pass that offered its root ends (`offerPass`, the one way events reach `classify`), so every recipient of the event is in the draw. A hand-over moves the links not yet released to the new registration, the one being released too (its retry or render then goes to the new name). A released link stays the old registration's, whose end is its turn end.
   - A release that fails is tried again, `RELEASE_ATTEMPTS` (3) times in all: each after a fresh hold's draw. One rule decides for both arms (`releaseFailed`): try again, or drop. Then chatd drops the broadcast from the queue, logs it, and posts to `#ops` naming the recipient and the event. It records a floor for the room on the registration (`Registration.floors`: the dropped event's time, the oldest if several), and the marker never passes a room's floor, so a later ack in that room leaves the marker behind the dropped broadcast. The next `hello`'s backlog re-offers it: a duplicate for the events acked after it, never a loss. The floor is in memory and ends with the registration. A release failing after its registration ended is not re-armed.
   - The ack's marker never passes a broadcast of its room that is still unacked, held or released, so a restart re-offers it from the backlog. The events acked after it come again (a duplicate beats a loss).
2. **One delivery per thread.** The pi extension keeps a broadcast back while a run is under way (`agent_start` to `agent_settled`), and at the boundary delivers each thread's (or, outside threads, each room's) broadcasts as one `followUp` injection (`deliveryGroups`, `protocol.ts`). The Claude hook's mail lists a thread's broadcasts together by the same function. A direct push, and a broadcast that asks for a reply (its answer is matched to its own text), keep their place: no group spans them. A direct push never waits.
3. **Label and decision log.** The label carries the thread's replies and distinct senders (`threadSize`). The standing rule for a session is in APPEND_SYSTEM § Peers: answer a broadcast only to disagree, correct or add a fact. The pi extension appends a `chat-broadcast` custom entry to the session file for each broadcast group it injected, with `decision` `replied` (the session posted into that thread before the run settled; for an `@room` outside a thread, to its room) or `silent`, so the gate can be measured. `send` answers with `thread`, the root of the thread it posted in, for this match. A Claude session has no such entry yet (owner 2026-11-29: pi only for now).
4. **Budget and pause, in rooms only** (owner 2026-11-29). Neither applies to a thread in a DM. The three facts below are read from the thread's own events (`discussion.ts`); chatd keeps no state.
   - A restart is an owner message, or a message from the thread's root author. A ledger is never a restart.
   - `send` refuses, with code `refused`, the third post by one session to a room thread since the thread's last restart (`postsSinceRestart`, one `Homeserver.thread` read; a ledger is not a post). The message names the rule and the restart condition. The check and the post run one at a time per session and thread (`Core.serial`), so parallel sends cannot all pass.
   - A ledger is a `send` with `ledger: true` and a room `thread`: it carries `dev.pi.ledger: true`, @mentions the owner, and counts against no budget. Only the thread's scribe may post one, else `send` refuses: the session the root addresses by arm 6's rule (`mentionedIn`, so `m.mentions` and a bare `@name` in the body both count; the owner is no session), and when it addresses none, the first replier whose body says "scribing" (`isScribe`). The ledger's @mention of the owner is in the thread for now; WO-chat-rooms build 3 posts it to `#owner-asks` and must keep a marker in the thread, since the pause reads one.
   - While a thread's newest ledger is newer than its newest restart, as of the event (`pausedAt`), arm 8 pushes nothing for it. An @mention, a DM and `@room` still push. A backlog gives the verdicts the live push gave.

**Turn end.** A session's turn end has one definition, and the wake chain and the typing notices (§ Typing notices) both read it (`Chatd.turnEnded`): a pi or subagent session sends `turn_end` from `agent_settled`, before the acks of what that boundary lets in; a Claude session's turn ends at its next watch start (the first `watch` on a connection; the same watch asking again starts none), after its `send`, and at its prompt hook (`pending` with `prompt`). A registration's end is a turn end for every kind (owner 2026-11-30): a `bye`, a closed connection, a dead Claude process, and a rename's hand-over away from the old registration, after its queue has moved (`dropRegistration`, the one end). A Claude session that sends `turn_end` is refused.

Limit. A bare `@name` in a root addresses a session by arm 6's rule, which matches that session's own name. A session cannot tell that the body names a different one, so for it the "scribing" rule decides.

## Typing notices (015/35)

A session handed a push shows as typing in the push's room (`Typing`, `typing.ts`; `work-orders/WO-2026-108-chat-typing.md`). Handed means taken into a turn: a pi or subagent session's ack (it acks what it injected, so a broadcast kept back during a run starts typing at the boundary, owner 2026-11-30), a Claude watch's answer, or the prompt hook's mail (`handedOut`, the one start). The `{push}` on a pi connection starts none. A held broadcast is handed only after its release. Only messages start typing, not invites (owner 2026-11-30). A reply-wait's reply starts none (owner 2026-11-30).

- chatd sends `PUT /rooms/{room}/typing/{user}` as the session's account, `typing: true, timeout: 30000`, and the same again every 25 s while the notice stands. The homeserver cuts a notice at 45 s (Tuwunel `typing.client_timeout_max_s`). It never sends `false` then `true` to refresh: Cinny slides its indicator in again on each toggle (owner 2026-11-28).
- One notice stands per session and room: a second push there restarts nothing.
- `typing: false` clears it when the session posts in that room (any `m.room.message` by its account in a transaction), when its turn ends (§ Group discussion, Turn end, which counts the registration's end; every room it types in), or after 10 minutes, so a crashed session stops showing typing.
- The notices are in memory. A restart clears none on the server; each lapses within 45 s. A failed call is logged, and the next refresh retries it.

## Presence

A pi or subagent puppet is online while its connection lives; a second `hello` for a connected name is refused. A Claude puppet is online while registered and its Claude process lives: from the session-start hook until the session-end hook, or until the process is gone. chatd checks the pid, with its start token so a reused pid is not the session, on every query and every 30 s; a dead pid ends the registration, and a blocked `watch` exits 3. The 30 s pass rewrites any presence that changed or whose last write failed.

A Claude registration records its process in the puppet's profile, `dev.pi.pid` and `dev.pi.pid_start`, as a watched session does (§ Finished sessions). chatd keeps no registration across a restart: at start, before it opens its socket, it registers each Claude puppet in `#peers` whose recorded process is alive (pid and start token), from the profile (`dev.pi.session`, `dev.pi.cwd`, `dev.pi.model`) and its Matrix state, with the backlog and presence a `hello` gives. A puppet that fails to restore is logged and skipped, and its next prompt hook registers it: one whose profile records no session or no cwd, or whose session an earlier restore in the pass holds (a rename whose finish failed left two accounts for it). A puppet whose process is gone, or that recorded none (registered before the record existed), is not restored.

## Reply-waits (015/33)

chatd keeps a registry of live waits: waiter, asking event, its time, and the target (the other member of the DM the ask went to). Every transaction event is matched against it, pushed or not. A wait ends on:

- an event whose `m.relates_to.m.in_reply_to.event_id` is the asking event, from anyone who can post in the question's room, or the pointer of a DM question answered in a room (§ Threads, 015/47);
- a message from the target in the waiter↔target DM sent after the asking event.

A target's post in a group room does not end it. 012's check-ins work unchanged: a CLI wait reports `checkin` after its minutes, and `offline` when the target goes.

When chatd goes away, a waiting client (the pi extension, a CLI `send --wait`) reconnects within one window of at most 30 s and re-registers the same asking event. The window is per drop: a later drop gets its own (rework round 1). A re-registered wait does not report its target offline at once, since every target is offline the moment chatd comes back. On registration chatd lists `/relations/{event}` unfiltered and keeps replies to the ask (a rel-type filter returns nothing for replies), and reads the DM since the ask, so a reply sent during the gap ends the wait. A failed reconnect: the CLI exits 1 naming chatd, the extension notifies the session.

A reply that ends a Claude session's wait is claimed by it: the prompt hook and the watch skip it, and the wait prints the room's queued events up to it and acks them.

## Name resolution for `to`

An exact peer name wins; otherwise a unique tail of at least 8 characters among `#peers` members. No match, or more than one, is an error listing the candidates. `owner` is the owner's DM; `#room` is a room the sender is in.

## Sending

`send` writes `m.mentions {user_ids, room}` from `@<peer>` tokens that resolve and from `@room`; a token that resolves to nothing stays text. In a `#room` it invites each mentioned non-member first (015/17).

Who posts in a room of the table is its `posters`: a send to a `system` room (`#ops`, `#owner-asks`, `#owner-asks-answered`, `#dm-mirror`) fails with code `refused`, naming the room, and posts nothing, since only `@pi-system` writes there. A send by a session that is not in the room is refused when it is banned there, naming the ban (owner 2026-11-29: only the owner, or whoever banned it, lifts a ban; `ensureMember` is told `refuse` and never unbans for a send). Otherwise, in a `sessions` room with `puppets: false` (`#bug-triage`, `#landings`), the send puts the session in through `ensureMember`, as `@pi-system`, and then posts: the join by need (015/42). In a `puppets: true` room (`#peers`, `#general`) a hello puts every session there, so a member missing from one is a broken invariant: the send throws, naming it, and 015/40 keeps `ensurePeers` the one path into `#peers`. A send to a room outside the table by a non-member is refused as before.

`requireOnline` is for a DM to a peer: it fails the send, with code `offline`, when the peer has no live session. A send to a `#room` or to `owner` with it fails, naming the flag, and posts nothing, since a room has no one peer to check and chatd holds no presence for the owner (owner 2026-11-29). A report to `#bug-triage` needs no check: the room keeps it, and bug-triage reads it from its backlog on reconnecting.

A DM to a peer finds or creates the two-member room (`is_direct`) and records it in both puppets' `m.direct`; chatd joins the recipient. `to: owner` uses the sender's `m.direct` entry for the owner, else creates the room with `is_direct` and invites him, recording only the puppet's side. There is no send queue (015/18): a refused send fails with its reason, and a homeserver that is down or answers 5xx fails the send.

## Threads (015/43)

A room is named by its alias (`#peers`) or, for a DM, by the peer's name; chatd maps either to the room id. A message is named by its event id, unique on the homeserver. There are no short handles: a second identifier would have to stay in sync with the first, and chatd keeps no map from event to room (Matrix cannot fetch an event without its room).

**Sending.** `send` with `thread` (an event id) and the room in `to` posts `m.relates_to {rel_type: "m.thread", event_id: <root>, is_falling_back: true, "m.in_reply_to": {event_id: <thread>}}`. chatd fetches the event from the target room and fails with `event <id> is not in <to>` when the homeserver does not have it there (it answers 404 for an event of another room). An event that is itself a thread reply resolves to its root, so an agent passes the id of whichever message it answers. `thread` with `replyTo` is an error, since a thread reply already quotes its parent. A `thread` that is not a non-empty string is an error. The pi extension adds no `replyTo` of its own to a send that has `thread`, and the send still answers the peer's reply request. A thread send in a room is also held to the post budget, and `send` answers with the `thread` it posted in (§ Group discussion).

**Replies stay in the asking room** (015/47). A `replyTo` event must be in `to`'s room: chatd fetches it there and, failing that, fails with `event <id> is not in <to>`, as for `thread`, and sends nothing. Matrix clients render a reply's quote only within its room, so an answer posted elsewhere reads as unanchored. One exception: a DM question answered in a room. When `to` is a room and the event is in one of the sender's own DMs, chatd posts the answer in the room without a quote, then posts `replied in <to>: <matrix.to link to the answer>` in that DM as a reply to the question, and `send` answers with its id as `pointer`. The pointer ends the asker's reply-wait. A sender not in the question's DM cannot answer it by reply (`event <id> is not in <to> or in a DM of <peer>`): it sends the asker a plain DM. A `replyTo` that is not a non-empty string is an error. The pi extension answers a pushed message where it was posted: a DM in that DM, a room message in its room, a thread reply in its thread. That place is the one `to` its auto-reply uses. A send answers a reply request it names by `replyTo`, wherever it goes, or, naming none, every request asked where it goes.

**Reading.** `read` lists a room's newest messages as before, with each thread reply left out. Each thread whose reply is in the window shows its root, with `threads[<root id>] = {replies, participants, last}` read from the homeserver's `/relations/{root}/m.thread` (chatd keeps no thread state). `participants` counts the distinct senders of the root and its replies, and `last` is the newest reply's time. A root before the window is listed too, beyond `limit`, so a thread's new activity is never hidden. `read` with `thread` (the root's event id, or any message of the thread, resolved as above) returns the root and every reply in order, whole, with `threads` empty. It takes no `since` or `limit` and moves no read marker. A list read moves the marker to the newest message of the window, a thread reply included. `readLines` in `protocol.ts` prints both for the CLI and the pi tool: a line per event, and under a root `  thread: N replies, M participants, last <time>` (`1 reply`, `1 participant` in the singular).

## `#dm-mirror` (015/32)

For each message in a DM between two agent puppets, `@pi-system` posts `<sender> → <recipient>: <text>` with a `matrix.to` link to the original, with txnId `mirror-<event id>`: a redelivered transaction makes no second copy, across restarts too. DMs with the owner are not copied. No agent puppet is a member, so the mirror is no delivery path. An hourly sweep redacts copies older than 7 days; originals stay.

## `@pi-system`

`@pi-system` has no socket identity. chatd posts as it to `#ops` (the encrypted-room notice, the certificate watch, rejoin failures, the start line, disk alerts), for the mirror, and `system_mail {to: [peer | owner], text}` (`owner` accepted under the trust boundary, departure 11), an internal verb no tool or CLI subcommand exposes (any `agent` process can send it). Model-error mail splits across the two processes: classifier, window, count, bound and recipient stay in `extensions/chat/` (docs/design/model-error-mail.md); chatd posts the finished mail as `@pi-system` DMs.

## Certificate watch

At start and daily, chatd reads the homeserver certificate's `notAfter` over TLS. Fewer than 20 days left posts to `#ops` as `@pi-system`, at most once a day (one check at a time), across restarts too (the day is kept in `@pi-system`'s account data `dev.pi.daily_dms`); a failed check is posted the same way.

## `#ops` posts

`OwnedRooms.opsPost` is the one way chatd posts to `#ops`: an `m.text` (a notice would not notify), with the owner @mentioned (`m.mentions`) where the post asks for him. A hello or reconcile that skips a puppet's ban in a room without `liftsBan` posts one line naming the puppet and the room. Each start posts one line, after the rooms are found and before the socket and timers come up, so a failed post fails the start. `system_mail` stays a DM: it mails a session, not the owner.

## Disk alerts (015/45)

Every 10 minutes, and once at start before the socket opens, `DiskWatch` reads `statfs` of each path in `CHATD_DISK_PATHS` on the box chatd runs on. Usage is `df`'s: used blocks over used plus available. Each path holds one level, `ok`, `warn` or `critical`, and posts to `#ops` as it changes, one line per path. The levels, their severity order and what each posts are one table in `disk.ts`; a stored level outside it fails the start.

- `ok` to `warn` at the warn threshold (80%): a post.
- Any level below `critical` to `critical` at 90%: a post that @mentions the owner.
- `warn` or `critical` to `ok` below 75%: a post.

Between 75% and 90% nothing posts, so a path near a threshold does not repeat itself: a level is left only by the clear. `load()` gives each configured path its stored level, else `ok` (no crossing seen yet); a path with no level is an error, not a default. The levels are kept in `@pi-system`'s account data `dev.pi.disk_alerts`, written after the post, so a restart repeats nothing and a failed write repeats one post. A path whose post fails keeps its level, and the next pass retries the post. A path whose `statfs` fails at start fails the start, naming it; a later `statfs` failure is logged and retried with the others' results. The percentage prints with one decimal. The VPS's disk is not watched (`docs/TODO.md` § Chat deferrals).

## Homeserver failures

A socket verb returns the error to its caller. A background call (presence, profile, the sweep, the certificate watch, the disk watch) logs it, and its next run is the retry. A transaction effect that fails (a mirror copy, a DM join) answers 500, so the homeserver redelivers the transaction; processing is idempotent by event id. Nothing else retries.

## Socket protocol

JSON lines. A request is `{id, verb, …}`, answered `{id, ok, result}` or `{id, ok: false, error, code}`; chatd sends `{push}` to a pi or subagent connection. A client opens with `hello {peer, kind, session, cwd, model?, claudePid?, pid?, register?}`; `claudePid` is required for `kind: claude`, and `pid`, the session's own pid, is required for `kind: subagent` and sent by a scripted or RPC pi session (015/41). A Claude session's hooks connect per call: `hello` refreshes the registration and a changed `claudePid` replaces the old one and is recorded in the profile (a `claudePid` whose start token cannot be read refuses the `hello`). A registering `hello` of any kind needs `session`, else it is refused naming the peer. A Claude `hello` is also refused while another live Claude session holds the name.

`register: false` attaches to an existing registration only (departure 2), which is how every CLI subcommand but the session-start and prompt hooks connects. chatd finds it by `peer`, else by `session` for a Claude session: `--from <name>` sends the name, and the session-end and notification hooks, whose input carries no `session_title`, send the session id. Neither finding a registration fails with code `gone`. `HelloResult.session` returns the registration's session id, so a `send --wait` that loses chatd can register again.

A registering Claude `hello` for a session already registered under another name (`/rename`, owner 2026-11-28) hands over to the new name (sessions/005, owner 2026-11-29); the result carries `renamedFrom`, and the prompt hook tells the session its new name. In order:

1. The new puppet is registered and joins `#peers`.
2. The old puppet invites it to every other room it is joined to (`helloMember`, the same ban rule as a hello: a ban is kept except in `#peers`, 015/40; owner 2026-11-29, "Same rule"), and it joins each. A table room `ensurePuppet` settled at the hello is only checked for membership, so its kept ban posts once. For each room the old puppet is only invited to (owner 2026-11-29), the puppet that invited it invites the new one; an invite from outside the puppet namespace (the owner's) cannot be issued, so it is logged and not moved. The old puppet's `m.direct` entries for those rooms are added to the new puppet's.
3. The new puppet's backlog runs, so each room is read from its invite on.
4. The old registration ends; a watch under the old name exits 3. Its unacked mail moves to the new registration, minus any event already queued there, and the queue is ordered by event time. One invite notice stays per room. Acks write the new puppet's `dev.pi.pushed` and `dev.pi.last_correspondent`.
5. The old account is finished (`finish`, § Finished sessions): out of every room with the reason `session finished`, profile and account data empty. The `hello` fails naming the old account if the finish fails, and the new name stays registered. The superseded sweep, run in every presence pass, then retries: a puppet in `#peers` whose recorded process (`dev.pi.pid`, which a finish clears last) is the `claudePid` of a live registration under another name, and whose `dev.pi.session` is that registration's or already cleared, has steps 2 and 5 run again (both idempotent, the direct chats read from the old puppet's account data) until the finish succeeds. The rename notice stays on the new registration until a registering `hello` has handed it out, so a `hello` that failed at step 5 shows it at the next prompt.

A step 2 failure fails the `hello` and removes the new registration, so the next prompt hook retries from the start.

| Verb | Shape |
|---|---|
| `send` | `to`, `text`, `replyTo?` (§ Threads), `thread?` (exclusive with `replyTo`), `ledger?` (needs `thread`; § Group discussion), `expectReply?`, `whenIdle?`, `requireOnline?` (DMs to a peer only) → `{event_id, room, to, online?, thread?, pointer?}` |
| `read` | `room`, `since?`, `limit?` → `{room, events, threads}`, thread replies collapsed under their roots; moves `m.read`. `room`, `thread` → the thread's root and replies, moving nothing (§ Threads) |
| `rooms` | `action: list` (joined rooms with topic, level, unread for "all messages" rooms; pending invites), `create(name, topic?, invite?)`, `join`, `leave` (refused on `#peers`, 015/40), `level(room, all \| mentions)` |
| `who` | `#peers` members: name, kind, online, display name, session, session file, cwd, auto-reply |
| `wait` | `event_id`, `room` (departure 1), `minutes?`, `resumed?` → `reply` (with the events it claims; a reply from anyone, even one `classify` would not push, departure 10) \| `offline` \| `checkin`; without minutes, only a reply ends it |
| `watch` | Claude only: blocks until a pushed event; returns it and the rest of the queue |
| `ack` | `event_ids` → `{acked, already}` |
| `turn_end` | pi and subagent only: the run settled (§ Group discussion, Turn end) → `{}` |
| `pending`, `bye`, `notify`, `autoreply` | internal (departure 3): the prompt hook's queue (and whether a watch is live; `prompt: true` from the hook ends the turn), session-end (it ends the registration, and for an unnamed Claude session finishes it, 015/41), the Notification hook's owner DM, and `/chat-autoreply`, kept in the puppet's account data `dev.pi.autoreply` and shown by `who` (departure 6) |
| `system_mail` | internal: `to`, `text` |

## The `chat` CLI (Claude Code)

`bun ~/Developer/pi-config/apps/chatd/cli.ts`:

- `send --from <name> [--reply] [--require-online] [--thread <event id>] [--wait <minutes>] <to> <text | ->`, where `<name>` is the session's chat name (§ Names). chatd takes the session from the live registration. `--wait` implies `--require-online`, takes one peer, and rejects non-positive or non-numeric minutes before sending.
- `read --from <name> <room> [--since <event>] [--limit <n>] | --thread <root event id>`, `rooms`, `who`, `watch`, each with `--from <name>`.
- `hook session-start | prompt | session-end | notification`; anything else exits 1.

| Command | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| `send --wait` | reply printed | validation error, refused send, or chatd gone past the window | — | target offline or unknown, before or during the wait (departure 12) | check-in due |
| `watch` | mail printed | usage error, or chatd gone past the window | a live watch for this session exists | session gone: registration ended, Claude process dead, or reparented | — |

`watch` has no timeout. A watch started for a session already gone exits 3. When chatd goes away, a watch attaches again within one reconnect window of at most 30 s per drop, as `send --wait` does, and waits on: a restarted chatd has restored the session's registration (§ Presence), so no prompt is needed. A watch retries a lost connection only (`ConnectionLost`), not a `refused` answer. A watch that finds no registration after reconnecting exits 3. The CLI names its Claude Code process as the nearest ancestor whose command is `claude` (premise P3, probed from a hook and from the Bash tool on 2026-11-28).

**Hooks.** `session-start` and `prompt` name the session from the hook input's `session_title` (omitted by Claude Code when the session has no name) and register it. `session-end` and `notification` find it by session id. `prompt` prints and acks the pending pushed events, skipping a reply a live `--wait` owns, and nudges a watch when mail is pending and none is live. After a `/rename` it tells the session its new name and to start its watch again. `notification` (015/34), for `permission_prompt` and `elicitation_dialog`, DMs the owner from the session's puppet, `<display name> is waiting: <message>`, at most once per session and type until the next prompt hook. `idle_prompt` sends nothing (owner 2026-12-01): Claude Code sends it after every turn, asked or not, so it said nothing about whether the owner was needed. It runs `"async": true`, which does not block the session (premise P5, observed for `permission_prompt` and `idle_prompt` on 2026-11-28; the type list is code.claude.com/docs/en/hooks's).

## Hook setup

`~/.claude/settings.json` is the owner's. The block that replaces the peer-link hooks:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "bun ~/Developer/pi-config/apps/chatd/cli.ts hook session-start" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "bun ~/Developer/pi-config/apps/chatd/cli.ts hook prompt" }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "bun ~/Developer/pi-config/apps/chatd/cli.ts hook session-end" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "bun ~/Developer/pi-config/apps/chatd/cli.ts hook notification", "async": true }] }]
  },
  "permissions": {
    "allow": ["Bash(bun ~/Developer/pi-config/apps/chatd/cli.ts watch:*)"]
  }
}
```

Merge `permissions.allow` into the existing list rather than replacing it.

## Terms of Service compliance

Sources, fetched 2026-10-11:

- Anthropic Consumer Terms, <https://www.anthropic.com/legal/consumer-terms>. §3 item 7: no accessing "the Services through automated or non-human means, whether through a bot, script, or otherwise," "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it." §2: "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else." §3 closing: no "bypassing any of our systems or protective measures."
- Claude Code legal and compliance, <https://code.claude.com/docs/en/legal-and-compliance>. "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications." Developers "may not collect, store, or intermediate Claude.ai credentials or session tokens," and may not route "requests through Free, Pro, or Max plan credentials on behalf of their users."

The line has three parts (decision 013, owner 2026-11-26). Waking the session is not one of them.

**(a) Claude only through Claude Code.** No pi provider or other harness uses the Claude subscription. Nothing launches a Claude session: no `claude -p` or SDK run from pi, chatd, cron or a hook. Claude Code is unmodified and is the only client that talks to Anthropic.

**(b) No credential handling.** The CLI reads `session_id`, `session_title`, `cwd`, `message`, `notification_type` and `model` from hook stdin, and its own process ancestry from `/proc`. It reads nothing under `~/.claude`: no auth store, OAuth token or transcript. pi never holds Claude credentials, and Claude never receives pi's.

**(c) Ordinary individual usage.** Wakes are bounded by the owner's tasks and peer traffic: a reply-wait's reply, exit or check-in, and a watch's DM, @mention, reply in a thread it took part in, or (for the bug-triage seat) post in `#bug-triage`. Other room traffic never wakes a session (015/11).

**Why waking is allowed.** §3.7 exempts access "where we otherwise explicitly permit it". Background tasks and Monitor are Claude Code features that start a turn without a typed prompt, documented for that use; a session woken by one is the permitted case.

**Invariants for future changes:**

- Never launch Claude outside Claude Code, and never route a harness through the Claude subscription.
- Never read, copy or forward Claude Code credentials, OAuth tokens, transcripts or `~/.claude` state.
- The CLI makes socket calls only: no network call, no child process.
- chatd's network calls go to the homeserver only.
- Wake a Claude session only through a documented Claude Code feature.

Not legal advice. Sources checked 2026-10-11; reading revised 2026-11-26 (decision 013). Re-check if Anthropic's terms change.

## Tests

`tests/chat-behaviour/` holds the transport-neutral rows over the `Bus` interface (`bus.ts`), run on the chatd adapter. `tests/chatd/` holds chatd's own rows. Both run against the pinned Tuwunel (`tests/helpers/tuwunel.ts`, one per file; `bin/setup` fetches it). `tests/chat-smoke.ts` is the manual live smoke against `chat.sjmcd.me`.
