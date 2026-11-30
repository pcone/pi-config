# WO: is his snippet in that message

Slug-only until dispatch (`rules/work-order-numbering.md`). Carries the owner's narrowing of 2026-11-30
for tfd's chat-sourced rulings (pcone/tfd#632), settled in #bug-triage: the API is "is this snippet in
the message with this id", not a content fetch. The owner's words: "Thinking the API should just be is
this snippet in the message with this id rather than a content fetch?" The tfd order that consumes the
verb names this one as its prerequisite; nothing there can be built before it.

## Goal

chatd answers whether the owner sent a given snippet in a given event, and never returns the message. A
connection holding no registration can ask, over the same local socket, in one call, and every refusal
is a named answer.

## Why a containment answer

A content fetch hands any process on the box every message by id, including the owner's DMs with other
sessions, and tfd's validator prints what it fetches. A yes/no answer leaks nothing beyond the snippet
the caller already holds.

The trust boundary does not move otherwise: the socket is `0600`, and any process of the agent user can
already speak as any puppet (`docs/design/chat.md` § Trust boundary). The verb reads and changes nothing
— no `m.read` move, no presence, no membership.

## Changes

1. **One table states which verbs need a registration.** The requirement is spelled inside each verb
   (`this.registered(conn)` at each call site in the dispatch switch, `apps/chatd/daemon.ts:1415-1490`).
   Move it into one table the dispatcher consults, so a verb's requirement is a data fact stated once.
   `quote` is one entry that is `false` besides `hello` and `bye`. Behaviour-preserving: every verb that
   refuses an unregistered connection today still refuses it, pinned by one row per verb.
2. **`quote`.** Request `{verb: "quote", id: "<event id>", room: "<room id>", text: "<snippet>"}`. Answer
   `{sourced: true}`, or `{sourced: false, reason}` with `reason` one of `sender` (the event's sender is
   not `config.owner`, `apps/chatd/config.ts:87`) and `not-in-body` (the text is not a verbatim
   substring of the event's original `content.body`). Plain `Array.prototype.includes`, no case folding
   and no whitespace collapsing: what sources a ruling is what he typed.
3. **Every refusal is named, never a bare false.** Unknown event or a room the event is not in →
   `{ok: false, code: "not-found"}`; a redacted event (no `content.body`) → code `redacted`; a homeserver
   that cannot be reached → code `unreachable`. A caller must be able to tell "he did not say it" from
   "we could not ask", so those three never collapse into `sourced: false`.
4. **The room is an argument, and it must be.** `hs.event` is `rooms/{room}/event/{id}`
   (`apps/chatd/matrix.ts:206`), and the by-id endpoint is gone: `GET /_matrix/client/v3/events/$id`
   answers `M_UNRECOGNIZED` on chat.sjmcd.me (probed 2026-11-30). No event index, no alias resolution, no
   room search.
5. **Sourcing is decided once, here.** The owner's MXID is `config.owner` and the containment test is a
   string comparison, so chatd answers the whole question the caller asks. A caller that fetched a body
   and re-derived both rules would be a second implementation of one rule.
6. **No edits.** An edit is a separate event; the original body always holds his words as sent, so an
   edited message still sources from what it said. A snippet that exists only in an edit answers
   `not-in-body`, which is the fail-closed direction. No `m.replace` walk, no relations call.
7. **`docs/design/chat.md` § Socket protocol.** The verb table gains the row; the paragraph before it
   says which verbs an unregistered connection may call, and why `quote` is one.

## Out of scope

- No new CLI subcommand. tfd speaks the socket directly (unix socket, JSON lines); a debug command is a
  separate ask if it turns out to be wanted.
- No change to `read`, which keeps needing a room name and a deadline-free page.

## Open questions

None. The room argument closed the last one, and edits are out of the answer.

## Preparatory refactor

Change 1 as its own commit, before the verb: `quote`'s `false` entry is only a fact in the table once the
table exists. Its characterization rows are one per verb that currently gates on a registration; they
pass unchanged at the refactor commit.

## Acceptance

- `bun test tests/chatd` green, and the workspace gates the repo runs for a chatd change.
- Rows, each varying one dimension of the rule:
  - an unregistered connection (`hello {register: false}`) asks about an event the owner sent in a DM:
    `sourced: true`;
  - a registered connection gets the same answer;
  - a message from a puppet that contains the same words: `sourced: false, reason: "sender"`;
  - the owner's message with a snippet from elsewhere: `sourced: false, reason: "not-in-body"`;
  - a snippet edited into an owner message (a later `m.replace`): `not-in-body`, and the original words
    still source;
  - an unknown id, a room the event is not in, a redacted event and an unreachable homeserver each
    answer their named code, never `sourced: false`;
  - a DM-room event and a `#peers` event both resolve through the same call;
  - the answer carries no message text: assert the reply object's keys are exactly `sourced` and `reason`;
  - the verb moves no read marker: the room's `m.read` for the calling puppet is unchanged;
  - one row per verb that needs a registration, refusing an unregistered connection (the refactor's
    characterization set);
  - a connection that sends no `hello` at all is still refused for `quote`, so the exception is the
    attach path and not "any socket client".
- `docs/design/chat.md` § Socket protocol lists the verb and states the registration rule once.
