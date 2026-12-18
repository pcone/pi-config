---
title: "The Fable sweep comes due by landing count, gated on Claude's weekly pace"
type: decision
status: accepted
date: 2026-12-09
---

# Fable sweep by pace

> **Superseded for pi (owner 2026-12-19, [sweep order](../../work-orders/WO-drop-claude-workarounds.md#ask), `$hodQogvYYuEancWk0bTlKhpgza3qmVtZqiZimIFw3Z8`).** Schedule Astra daily rather than by landing count and Claude quota. Retain the mechanisms below for Claude seats. Include already-reviewed landings in synthesis.

**What:**
- tfd's Fable sweep comes due at 40 code landings since the last sweep's `reviewed_through`. A landing counts by the sweep's own rule (tfd `docs/fable-sweeps.md`, `non_code:`).
- A due sweep starts when the gate is open: Opus allowed, Claude's 7-day use at most 85% of pace, and at least 30% of the week's allowance left.
- A due sweep the gate blocks starts as soon as the gate opens, at the latest after the next weekly reset.
- The tfd integrator (a Claude Code seat) runs `/fable-sweep` in its own session when its prompt says a sweep is due. That line is the owner's go-ahead for the deep reviews. The seat DMs the owner when a sweep starts.
- Each sweep logs Claude's 7-day use at its start and end. The 30% floor is revisited after the first one.

**Why:** the sweep ran only when the owner remembered to start it, and its cost competes with other Claude work. A landing count bounds how much unreviewed work piles up; the pace gate keeps it from spending a week's Claude allowance the seats need.

**Ruling (owner, 2026-12-09, chat thread `$LHTqnvQ65UI_M1OJG1bLpODLTtGCtTTKDfPkmpozZP4`):**
- `$LHTqnvQ65UI_M1OJG1bLpODLTtGCtTTKDfPkmpozZP4`: "Thinking we should auto trigger our fable sweep after a certain number of landings, contingent on being decently under estimated monthly Claude spend?"
- `$NxOydvbujOe3_lKOk10TUUU9SJdimrHR5KoCs0D_Bxg`: "Oh yeah you're right, there is no monthly limit", to the proposal to gate on the 7-day pace, the closest measure available.
- `$uFVGHGAl4sjZTtmTXiI66dM-qOAFBribDsw0ScUdrAg`: "85% of pace *and* enough absolute remaining".
- `$KzZnZzc6YRJKr6jSPXh-zh9g4U5SgigjBMn8NRL6B4w`: "Sounds good, and a sweep due but stopped by that rule should fire as soon as the rule is satisfied, or the next new weekly reset", to the proposals of a 30% floor, a due count of 40 code landings, and the due line as his go-ahead with a DM at start.

Recorder's reading: "absolute remaining" means the week's Claude allowance left (100 minus used percent), not time left in the week. Confirmed by the owner 2026-12-09: "Quota left (recommended)." (`#owner-asks`, `$Jvs1cuHgZjbGq8gQ-t_LO0W9quxDXsbPxhzTnDxDvfg`, registry row SL7).

**Rejected:** a script or timer that starts a Claude run. Decision `external-tools/013` forbids scripting or driving a `claude` process, so the integrator seat runs the sweep itself.

**Supersedes in part:** tfd `decisions/agent-orchestration/004-periodic-fable-sweep.md`, where the owner starts each sweep, and the suggest-the-sweep rule in `docs/design/spend-pace.md` § Lean. Mechanism: `agent-chat:work-orders/WO-sweep-due.md`.
