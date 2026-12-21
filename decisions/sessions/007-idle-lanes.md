---
title: "Waits carry a scope; a hold is not a wait; chatd detects an idle lane"
type: decision
status: active
date: 2026-12-10
---

# Idle lanes (sessions/007)

Carried by `work-orders/WO-idle-lanes.md`. Stages 1 and 2 landed. The detector landed through stage 5 (agent-chat `edecf49`); stage 6 carries adoption across session switches (SL13). Stage 3 carries the kill rule (SL6).

**Rulings (owner).**
- 2026-12-09, `$BDidE5N-7Ea3xjS97iuSrI7fDmuVpHv80mdgqGLvS4U`: "Agree", to the proposal to plan one work order for the hold signal, item-scoped waits, an idle-lane detector and the kill rule.
- 2026-12-09, registry row SL5 (`docs/reviews/spend-and-lanes.md`; `#owner-asks`, `$M4RSd6qCrN5ioA8bOM7p4T51K4hB8npeE-kd0Lgb5tU`): "(A) Accept the proposed ruling (recommended)." The ruling: a seat stops its whole lane only for a wait marked lane-wide, and a wait on the owner's answer is never lane-wide. It narrows [checkpoint/003](../checkpoint/003-wait-state-survives-checkpoint.md) ruling 1, which carries the superseded note.
- 2026-12-09, registry row SL3: "2 hours (recommended)." for how long a lane sits idle before chatd tells the integrator.

**What the owner settled.** A seat stops its whole lane only for a wait marked lane-wide, and a wait on the owner's answer is never lane-wide (SL5). An unset `continue` therefore continues unless a lane wait is pending.

**Recorder's reading, not the owner's words.** SL5 says "Not asking: the scope of the other wait kinds". The work order's design carries the rest, and the owner's "Agree" approved its shape, not these rows.
- Every wait carries a scope, `lane` or `item <label>`. One table, `WAIT_SCOPES` (`extensions/lib/waits.ts`), says which kinds may be lane-wide: `owner` item only (the SL5 ruling), `restart` and `subagent` lane only, `peer` and `other` either. Mechanism and rules: `docs/design/checkpoint-waits.md` § Scope.
- A running child and an unanswered `expectReply` stay lane waits, as [checkpoint/003](../checkpoint/003-wait-state-survives-checkpoint.md) made them gate the session.
- Derived waits and snapshots written before scopes take the kind's `unscoped` scope from the same table, so a pre-scope `owner` wait replays as an item wait labelled by its reason.
- A hold is not a wait. Held requests wait in the gate; `spend-pace status` says `held now`.
- chatd, in agent-chat, detects an idle lane seat and mails the repo's integrator once per idle episode (`IDLE_LANE_AFTER_MS`, 2 h by SL3).

**Amendment (owner 2026-12-21, `$yus-5tGrEaNd365iynCzzRQIOY95Q83zE9Pip9fNhjs`).** “Yeah pause the clock during spend hold, but make sure you track the right spend hold for that lanes model set”. This applies even if the lane has no request in flight. See agent-chat `docs/design/chat.md` § Idle lanes, recorded at `c20a361`. The two-hour threshold and report-only action stay.

**Why.** In the 2026-12-08 incident the tfd pi lanes sat idle about 22 h. One seat recorded the hold as a manual `other` wait that nothing cleared. Another recorded a lane-wide `owner` wait while its next item was unblocked, which `sessions/006` already says an owner question must not do. The Claude integrator wakes only on mail, and nothing reported an idle seat.

**Rejected: a derived hold wait.** A `spend-pace` wait source that reports a `hold` wait while the gate is held. `kickoffPending` is snapshotted at `session_start` and injected at the first agent start, so a reload during a hold would re-park the seat after the hold ended: the incident again. A held dispatch already waits in the gate.

**Rejected: a systemd user timer and script in pi-config for the detector.** It would need chatd's `who` and `system_mail` from outside the daemon, a second route to the same data.

**Rejected: each lane seat nudging itself.** A dead seat cannot, and a seat that misreads its state is the failure.

**Rejected: parsing session logs to see a manual lane wait.** Recorder's reading of the owner's cost objection on the spend-why order (2026-12-09, `$duTgQ08ZVvx1F7FVlNTayezXWKv-uuuHlX_jIK6W558`: "E.g. our abandoned session log stuff got really expensive to parse"). The owner named the cost of parsing session logs; the rejection is the recorder's reading, not his words. The detector cannot see a manual lane wait; the design doc states it as a limit.

**Recorder's reading, not the owner's words.** The detector's home (chatd, agent-chat `apps/chatd/integrator-nudge.ts` and `idle-lanes.ts`) and its exclusion rules follow the work order, which the owner's "Agree" approved as a shape; they are not separate rulings.
