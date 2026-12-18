---
title: "Seats have fixed names; one Claude dispatcher; design work in rooms"
type: decision
status: active
date: 2026-11-28
---

# Seats have fixed names; one Claude dispatcher; design work in rooms

**Ruling.**

1. **Fixed seat names, not tied to features.** The three tfd pi orchestrator lanes are `alpha`, `beta` and `gamma`. Each lane's clone directory carries the same name. `tfd-triage` keeps its name: it is a role, not a lane. *Names superseded (owner, 2026-11-28, below): `delta`, `sigma`, `theta`, in `~/Developer/tfd-<name>`; all three clones move, `~/Developer/tfd` included.*
2. **One Claude dispatcher, `charlie`.** One Opus Claude Code session dispatches to all three pi orchestrators. It replaces the one sibling Claude orchestrator per lane.
3. **Design work lives in long-running rooms, not long-running sessions.** Each design concept has a room. Any session the owner starts for design work joins the room, reads it and the records, and works there. Design sessions never dispatch. A design room may hold models other than Claude.

The state that must survive a session is in records (decisions, briefs, the question registry) and the room's history. A session's context is a cache of those, which compaction loses anyway, so no session is load-bearing. Restarts cost one catch-up read, and two sessions can work one concept.

**Rejected: a long-running Claude session per concept.** Its context becomes the only copy of reasoning the records never got, and losing the session loses it.

**Ruling (owner, 2026-11-28, over Matrix).** Scott: "can we go with descriptive names for sessions? probably alongside a rename of the dir for the clones to match - currently we have tfd, tfd-d and tfd-threading - I want three recognizable names that *aren't* tied to specific features". On orchestration: "I think for efficiencies sake we should probably just have one opus session dealing with dispatch to all three orchestrators, and that per lane design work would be done in separate claude sessions that don't directly dispatch." Offered tree, river or star names: "lets go with greek letters/symbols for the pi sessions to keep the obvious equivalence / for the claude dispatcher, go with charlie". On design sessions he was "torn between a long running session for each concept, and more of an approach where we have a long running room but have a pool or more general sessions to work with on the design?" Offered rooms with general sessions, recommended: "yeah I think that's nice - it would also allow us to have other models contribute to a design session, not just claude".

On the mechanism, after the work order's draft proposed a variable for the Claude name, Scott: "on the names - for permanent sessions we should name the session in claude, and use the same name in matrix".

4. **A permanent session's own name is its chat name.** The session is named where it runs (Claude Code `--name` or `/rename`; pi `--name`), and chatd uses that name.

5. **One naming rule per way a session joins chat; no fallback.** A session started by the owner (pi or Claude) is named by its session name, slugged: lowercase, each run of characters outside `[a-z0-9._-]` becomes `-`. An unnamed one is `<kind>-<session id>` (`pi-…`, `claude-…`). A pi session started by `@pi-system` gets the name its launcher gives it, and the launcher refuses when it cannot pick one. A subagent is `subagent-<session id>`. A scripted or RPC pi session is named by `PI_PEER_NAME`. Anything the rule cannot decide is an error: an invalid `PI_PEER_NAME`, a name that slugs to nothing, a name a live session holds. `<host>-<pid>` is removed.
6. **Rooms are per topic.** `design-<topic>` for designing a thing, `implement-<topic>` for building it. There are no per-lane or per-seat rooms. *Names and standing rooms: 015/42 (owner, 2026-11-28).*

**Ruling (owner, 2026-11-28, over Matrix).** On alpha/beta: "can we use something other than alpha and beta - they have overlapping meaning with release versioning". Offered delta/sigma/theta (recommended), kappa/sigma/theta, rho/phi/psi: "yeah 1 sounds good". Offered renaming all three clones, `~/Developer/tfd` included, with `git worktree repair` for its linked worktrees: "that sounds good". On the fallback name: "can we think about this a bit more - ideally I'd like to just have a concrete naming rule for every way a session might be added, if one cant be decided for some reason it should just be an error and we would need to fix the logic". On names with spaces: "yeah auto slug anything with spaces". On lane rooms: "I don't think we need rooms for these? we'd want design-foo rooms for designing things, and implement-foo rooms for implementing things - rooms are always topic based". Offered the per-way rule with unnamed sessions as (A) `<kind>-<session id>`, recommended, or (B) an error until named: "A".

**Recorder's reading (Claude, 2026-11-28).** "Greek letters … to keep the obvious equivalence" is read as alpha, beta, gamma in lane order, with the directories named `tfd-alpha` and so on, and the peer names `alpha`, `beta`, `gamma`.

**Ruling (owner, 2026-11-28, over Matrix).** Offered: a `/rename` mid-session re-registers under the new name at the next prompt, the old puppet keeps its rooms, and a permanent session is named once at start. Scott: "agree on all".

*Superseded (owner, 2026-11-29, in the terminal):* the old account no longer keeps its rooms. Offered "on a rename, the new name is invited into every room the old one was in, gets its unread mail, and the old account leaves at once", or the old account staying: chose "Hand over and leave". Carried by `work-orders/WO-chat-clean-restarts.md`.

> **Superseded in part (owner 2026-12-14, `$sTOm4wzJwmK3qqxM1MEBEQ_NZkIzQOEA0-Dc0CaLC0Y`):** ruling 2's "one Claude dispatcher" no longer holds. tfd has two peer integrators, `charlie` (Claude Code) and `jerry` (pi, GPT-6.3 Astra). Either may take primary ownership of any lane, and they discuss design between them before an owner question goes up: "I'd rather they just both exist as first class peers, who can take primary ownership of any of the three pi lanes as they wish, and discuss design between them before surfacing questions to me". See [sessions/009](009-sounding-board-seat.md).

> **Superseded for the cutover (owner 2026-12-19, [dynamic lanes](../../work-orders/WO-dynamic-lanes.md) points 4 and 6).** New lanes use `<project>-<go|gpt>-<word>`. After the launcher works, drain delta, sigma and theta instead of renaming them. Confirm each stop with the owner.
