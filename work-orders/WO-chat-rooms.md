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
- **Q-b, the `#landings` producer.** Which step posts after a successful push. Settle at dispatch, from the landing scripts in each repo.
- **Q-c, the registry source for `#owner-asks`.** tfd's `scripts/reviews_status.py` is the source the status bar uses, and pi-config has none. Each repo with a registry is mirrored; a repo without one posts nothing.

## Preparatory refactor

`ownedRoom` and `systemDm` live in `apps/chatd/owned.ts` after `WO-peers-membership.md`. The standing rooms join that module through one table of room definitions, replacing per-room code. At dispatch, check whether the table needs the module split further.

## Acceptance

To be written at dispatch, one row per change, after Q-a and Q-b are settled.

## Carried from WO-seat-names

- **Inherited mail can render twice** (review round 2, LOW): the `/rename` inherit step (`apps/chatd/daemon.ts`, the `old.queue.splice(0)` push) does not skip an `event_id` already in the new registration's queue, as `offer` does. A `#peers` event posted between the new puppet's join and the old registration's end then shows twice in the prompt; each copy is acked once under its own owner, so no marker is wrong. Fix with a row: skip an inherited entry already queued.
- **A Claude session is unregistered after a chatd restart until its next prompt** (found at the WO-seat-names landing, 2026-11-29): `--from <name>` attaches with `register: false`, so `send`, `who` and `watch` fail with "no registration" in that window, and a running watch exits 3. Before WO-seat-names the CLI hello re-registered. Fix with rows: a Claude CLI command after a restart re-registers from what the hook last told chatd, or the watch reconnects as the pi extension does.
- **A flaky checkpoint row in full runs** (same landing): `tests/e2e-checkpoint.test.ts` "reads haystack files and finds needles" failed 3 of 4 clean full runs at the landing tip, passed every run alone and every run with a debug print added, and passed on the previous tip. Cause not found.
