---
title: "Start the named next step"
type: decision
status: accepted
date: 2026-12-26
---

# Start the named next step

**Context.** The work map's first feature landed offline. WO-2026-118 called publishing "the next order, after the publication plan", and rokusho waited for the owner instead of writing that order. Rokusho then asked whether to publish or convert a second feature first, and recommended publishing.

**Owner 2026-12-26** (DM to rokusho `$Fhq4aPla2Y_ov5wvIl5BnjgIPgSEMmbjSK422ZC3KLc`): "Yeah go ahead - why did you pause this work?"

**Owner 2026-12-26** (DM to rokusho `$9mcRs0eaCMVwKLOU2vLxRJafKyK-BnHHwJSRp1Un6Zc`): "Yeah can you make sure our guidance isn't mistakenly blocking continuing with work."

**Recorder's reading** (rokusho, with Mira's review). Start a named next step once its prerequisites are met, such as a predecessor landing, a required handoff (`docs/design/checkpoint-waits.md`) or a resolved brief. Existing gates stay. A separate order adds no approval by itself, and it waives none: the owner's yes to writing the publication order does not approve its chatd restart or deploy. Dispatch still waits on a resolved brief (APPEND_ORCHESTRATE § Subagents). An open question holds dispatch of the work resting on it, not the writing of its order. The owner-question rule (APPEND_SYSTEM § Who rules, owner 2026-12-01) and the surface ask keep their holds.

**Where it lands.** APPEND_SYSTEM § Who rules; `agents/orchestrator.md`; `skills/work-order-template/SKILL.md`. The spend-pace hold is unchanged. The agent-chat Stop hook's "then end your turn" string (`apps/chatd/backlog.ts:130`) is executable and pinned by tests. Its carrier is agent-chat #72.
