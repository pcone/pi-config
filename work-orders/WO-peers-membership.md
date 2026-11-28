# WO: `#peers` holds every live session; finished sessions leave

Carries 015/40 and 015/41 (owner 2026-11-28). Slug-only until dispatch (`rules/work-order-numbering.md`).

## Replan (2026-11-28)

The first build (branch `worktree-agent-a5e88e10e219a59a5`: `740ea1c` split, `cf2469e` change) followed revision 1 of this order, "every puppet ever is in `#peers`". Review accepted the split and rejected the change (`~/Developer/notes/peers-membership/reviews-round1.md`). The owner then ruled 015/41: finished sessions leave. Revision 2 below replaces Changes and Acceptance from revision 1. The split, `ensurePeers`, the leave refusal, `unban` and `memberships` carry over.

## Goal

Every puppet of a session that is not finished is a member of `#peers`, and the owner holds an invite whenever he is not a member. A finished session's puppet is out of every room, with its profile fields and account data cleared.

## Changes

1. **One funnel.** `ensurePeers(user)` invites, when not invited, and joins. It unbans first. `register`, `onMember` and the reconcile call it. *Carried over.*
2. **Leave refused.** The `rooms` verb refuses `leave` on `#peers`, naming 015/40. *Carried over.*
3. **Finish (015/41).** `finish(user)` removes the puppet from every room it is in with the reason `session finished` (`@pi-system` kicks it from rooms it holds power in, and the puppet leaves the rest), sets each `dev.pi.*` profile field to empty, and empties its account data (`m.direct`, `dev.pi.pushed`, `dev.pi.invites_pushed`). Its producers:
   - a subagent: its dispatcher's `subagent-async` reports the run's end (done, failed or reaped) over the socket;
   - a scripted or RPC pi session: its connection closes with no live registration left for that name;
   - an unnamed owner-started session (`pi-<id>`, `claude-<id>`): 3 days with no `hello`, checked by the existing stale pass;
   - a named permanent session never finishes by being offline.
4. **Leave undone.** `onMember`, on a leave or ban of a puppet in `#peers` that is not a `session finished` removal by `@pi-system`, calls `ensurePeers`. When that call fails, the failure is contained to the one event: an alert goes to `#ops` naming the puppet and the error, the transaction completes, and the next startup retries. The owner's own leave is re-invited at once.
5. **Startup reconcile.** After the `#peers` room is resolved, chatd reads its membership. For each `@pi-*` puppet whose membership is `invite`, `ban`, or a `leave` that is not a `session finished` removal, it calls `ensurePeers`. It re-invites the owner if his membership is `leave`.
6. **The six test puppets.** One-off, at landing: each one listed in `~/Developer/notes/peers-membership/test-puppets.txt` is finished by `finish`, so the reconcile skips it.
7. **Docs.** `docs/design/chat.md` (`#peers` paragraph, `rooms` row, a finish section), and a structure-trend snapshot.

The `#ops` room comes from `WO-chat-rooms.md`. Until that lands, the alert in Change 4 goes to the owner's DM from `@pi-system` (`systemDm`). A one-line switch at that site carries the move; it is named in that order.

## Preparatory refactor

Done in `740ea1c` (split of `daemon.ts` per structure-trend flag 1), accepted in review. Add the characterization rows review found missing: the wait outcomes `offline` and `checkin` (`apps/chatd/waits.ts`), and the socket-level `notify` verb. They pass on `740ea1c` unchanged.

## Acceptance

- A puppet's `rooms leave #peers` is refused, and the puppet stays a member.
- A puppet kicked or banned from `#peers` by another account is a member again before chatd acks that transaction. The test asserts membership right after the transaction's `PUT` returns, with no polling.
- A failed rejoin: that event's alert reaches the owner's DM, the transaction is acked, and a later event in the same transaction is still delivered.
- A puppet that left (not finished) or was left in `invite` while chatd was down is a member after startup, with no `hello`.
- The owner, after leaving `#peers`, holds an invite at once; after a leave while chatd was down, he holds one after startup.
- A subagent whose run ends is finished: out of every room, with `session finished` as the reason, its `dev.pi.*` profile fields empty and its account data empty. Startup does not rejoin it.
- A scripted pi session's puppet is finished when its process exits.
- An unnamed owner session with no `hello` for 3 days is finished. One with a `hello` on day 2 is not.
- A finished session that resumes rejoins `#peers` at its `hello`.
- `rg -n 'invite\(' apps/chatd` lists only `ensurePeers` for `#peers`, with each other site's room named in the report.

## Answered (owner, 2026-11-28, over Matrix)

- **Scope.** First "yes - all puppets"; superseded by 015/41: puppets of sessions that are not finished.
- **Containment, owner re-invite, invite-state reconcile, the 3-day mark:** recommended and agreed ("agree on all").
- **Preparatory split on Sonnet:** "go ahead".
