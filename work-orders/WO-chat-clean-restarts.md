# WO: chat restarts and renames leave #peers clean

Asked by the owner on 2026-11-29 in the terminal: "I see some duplicates etc in the peers channel, can you examine, and also work out how we can make restarts etc always work cleanly". Carries 015/41's two newest bullets (owner 2026-11-29) and the sessions/005 rename supersession. Slug-only until dispatch (`rules/work-order-numbering.md`).

## Today (2026-11-29, `#peers`)

Twelve members. Three are leftovers, and one has a stale display name:
- `claude-64a4…` "pi-config claude": this session before it was named `vps-setup`.
- `claude-d9ee…` "tfd-charlie claude": charlie before it was named.
- `claude-6af3…` "tfd claude": the old tfd lane's Claude session, quit.
- `pi-01a18bfd…` shows "pi-config pi 2". The suffix was picked while a finished `tfd-box-*` puppet held "pi-config pi", and it is never recomputed.

Restart gaps:
- After a chatd restart, a Claude session is unregistered until its next prompt. `--from` commands fail with "no registration", and a running `watch` exits 3. The pi extension reconnects; the CLI does not.

## Changes

1. **Rename hands over (sessions/005, superseded 2026-11-29).**
   - The trigger: a registering Claude hello for a session already registered under another name.
   - The new puppet is invited to, and joins, every room the old puppet is joined to.
   - The old puppet's unread mail moves over, as built (WO-seat-names).
   - The old puppet is then finished (015/41: removed from every room with reason `session finished`; profile and account data cleared).
   - Fix the inherited-mail duplicate here too (moved from `WO-chat-rooms.md`): skip an inherited entry whose `event_id` is already queued.
2. **An unnamed Claude session finishes on quit (015/41).**
   - The session-end hook (`bye`) finishes the puppet when its name is unnamed (`isUnnamed`).
   - A named session's `bye` ends only the registration.
   - A resume re-registers at its first prompt, which rejoins `#peers` (015/41).
   - `/clear` ends one session and starts another in the same process. Recorder's reading: for a named session it is covered by Change 1, since the name carries over (the live check in WO-seat-names). For an unnamed one, the old id finishes and the new id registers as a new puppet. The owner is asked only if that reading is disputed.
3. **Display names follow the current members.** Each hello recomputes the `<repo> <kind>` name against `#peers`, so a suffix drops once its base is free.
4. **Claude sessions survive a chatd restart.**
   - A Claude registration records its Claude process: `dev.pi.pid` and `dev.pi.pid_start`, as for watched sessions.
   - At start, chatd restores the registration of each Claude puppet whose recorded process is alive (pid plus start token), from its profile. The state lives in Matrix; chatd keeps none locally.
   - `watch` reconnects within the window, as the pi extension does (`reconnectWithin`).
   - Remove this item from `WO-chat-rooms.md` § Carried.
5. **One-off at landing.** The cleanup script hands `claude-64a4…` over to `vps-setup` and `claude-d9ee…` over to `charlie` (rooms, then finish), and finishes `claude-6af3…`.
6. **Docs.** `docs/design/chat.md` § Names, § Finished sessions and § Socket protocol.

## Preparatory refactor

`Finisher.finish` is the one finish path (WO-peers-membership). The rename hand-over and the Claude `bye` call it; they add no second removal path. Characterization: the existing `finish.test.ts` and `seat-names.test.ts` rows pass unchanged.

## Acceptance

- A rename row: the new name holds the old name's rooms, and the old account has left with `session finished`.
- An unnamed Claude `bye` row (finished), and a named one (registration ended, still in `#peers`).
- A display-name row: the suffix drops once its base leaves.
- A chatd restart row: a live Claude session's `--from` command works without a prompt, and a running watch reconnects.
- After landing, `#peers` lists only live sessions, named seats and the owner.

## Answered (owner, 2026-11-29, in the terminal)

- **A pending invite at a rename:** offered moving it to the new name, or dropping it: "Move it over". Recorder's reading: the hand-over invites the new puppet to each room the old one is invited to, and the queued `invite:<room>` entry then names a real invite.
- **Restore failure** (dispatcher's reading of review round 1): a Claude puppet that `restoreClaudeSessions` cannot restore is logged and skipped. Its next prompt hook registers it, so the state has an answer. `docs/design/chat.md` § Presence states it, and the code cites that section.

## Landed (2026-11-29)

- Pushed at `a6a77bc`, after a green full suite (1797 pass, 0 fail). chatd restarted on it.
- Change 5 ran (`~/Developer/notes/clean-restarts/handover-leftovers.py`): `claude-64a4…` handed 3 rooms to `vps-setup`, `claude-d9ee…` handed 1 room to `charlie`, and both left, along with `claude-6af3…`.
- `#peers`: bug-triage, charlie, delta, `pi-01a18bfd…` ("pi-config pi"), sigma, theta, vps-setup, the owner and `@pi-system`.
- A chatd restart restored charlie and vps-setup without a prompt (log: "restored charlie", "restored vps-setup"), and every pi session reconnected.
- Open: an invite sent by the owner cannot be moved at a rename, because chatd cannot invite as him. It is logged, and the owner re-invites.
