# Lane launch and pickup

Status: proposal for the [dynamic-lane replan](../../work-orders/WO-dynamic-lanes.md#replan-lane-placement-and-pickup), not dispatchable. The Dec 22 ruling keeps lane and worker route off the work order. The [work scheduling design](work-scheduling.md#what-changes-at-dispatch-and-landing) defines the item claim and landing evidence. The map projects those facts; it does not assign work.

## Choose a route at launch

For the pilot, the project integrator chooses a lane and an approved worker route for a fresh attempt. Keep the lane's own model separate from the models the workers use. Resolve the route to the implementation and review roles before spawning. Record that resolution with the attempt and the launched sessions; do not write it into the order. Resume the same worker on its recorded model. A route change starts a new launch, not a new review budget.

Use the [review policy](subagent-tools.md#review-completion-and-handoff) for exhausted work. A different lane or a replayed handoff cannot turn exhaustion into permission to run a fourth review. Only the prescribed replan can create the restart budget. Use the role allowlists and [current model rulings](../../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md) to validate the resolved launch. An override that conflicts with the route fails before spawn.

Check the spend and authority of each required role, including a review relayed by a Claude seat. A held plan is not a reason to switch routes, let a different lane do held work, or waive review. Admission at launch is not a reservation: enforce request-time holds on a launched worker as well. The [Go hold](spend-pace.md#the-hold) is enforced at requests; the OpenAI footer estimate is not an admission decision. For the pilot, prefer deliberate placement to automatic selection. Before launching on an unverified plan, require an explicit admission decision from its budget authority. Resolve the signal and who may issue it before dispatch. Do not add a capacity limit without historical evidence.

## Claim work separately from reading its history

A handoff or session log gives the successor context, not permission. Both discovery paths present the same item and predecessor attempt to the same claim operation. The successor reads the order revision, repo and branch tip, worktree, worker handles, review findings and budget, and unresolved waits. Take those facts from their recorded producers. If the history points at missing or conflicting evidence, block pickup and name what the integrator must reconcile. The successor sees outstanding waits; acquiring a claim cannot close them.

Use one durable, serialized claim writer on the pilot host. Key it by item id, not lane name, branch, PID or work-order text. Each claim issues a new attempt id. Record its owner by session incarnation, not the display name. Every authorized dispatch, hand-back and integration checks that attempt id; a stale release or result cannot mutate a successor's claim. A result from a superseded attempt may be carried as evidence, not applied as authority. Pick storage with the [work scheduling facts](work-scheduling.md#what-proves-that-work-started-or-finished); do not create a second claims table for the launcher.

Admit an effect by recording its intent in the same serialized operation that verifies the attempt. A check followed by an unrecorded spawn or push can race with hand-back. On deliberate hand-back, stop accepting new effects for the current attempt and reconcile its recorded intents before releasing it. A live child must either be adopted with proved exclusive control or quiesce before a successor launches a replacement. The first pilot can require quiescence and reuse of committed work. On a crash, keep the claim until the integrator verifies that the predecessor cannot act and reconciles its children and outstanding launch or landing operations. A missing chat connection, a hold or a quiet log is not proof of death. If it is unclear whether a launch started, reconcile the recorded launch intent with worker records before retrying. Do not retry on silence.

## Create, recover and retire a lane

For the pilot, propose explicit start and drain by the project integrator. Keep backlog and idle notices advisory. Agent-chat's idle feeder reports idleness; it does not restart seats. The supervisor can recover a recorded lane, but it does not create a new lane from mail. Automatic creation from backlog and retirement after idle time need separate decisions and evidence.

Before starting the process, record its project, selected lane model, fresh incarnation and reserved [display name](../../work-orders/WO-dynamic-lanes.md#points-to-settle-before-dispatch). Serialize reservation before process launch. Register the resulting session with chat and the supervisor against that incarnation. Admit claims only after process identity and both registrations are verified. On interruption, reconcile the recorded start against those effects before retrying. Recover the same incarnation after a crash, not a second name holder. If process identity is ambiguous, stop for reconciliation without launching another process.

Drain in two steps. First reject new claims, then finish or hand back every claim as above. Include children started before a session switch ([SL13](../reviews/spend-and-lanes.md#sl13)). Keep unanswered questions routable through their existing owner or integrator path. Then disable restarts and quiesce the process, finish the chat registration, and account for pending wakes. Persist progress so an interrupted drain can resume without admitting work or starting another incarnation. A failed cleanup leaves the name reserved and reports which effect is unresolved. `/quit` alone does not retire a named seat: chat can still wake its recorded session.

Keep the retired incarnation identifiable apart from its display name. Before reuse, prove that an old DM, question reply or wake cannot reach or restart the successor merely because it inherited the same word. The pilot need not exercise live name reuse; test it with fixtures before enabling it. Keep the fixed seats until the owner confirms each retirement.

## Replay before the pilot

| Input | Deciding observation |
|---|---|
| Concurrent starts for the same word; crash across process start or registration | One incarnation reserves the word. Recovery reconciles the recorded effects without starting a second lane. No claim is admitted before readiness. |
| Drain interrupted across restart suppression and chat finish; old wake or reply after reuse | No new claims during drain or restart after suppression. Retirement can resume. An old wake or reply never reaches the next incarnation as its own. |
| Explicit hand-back and pickup from history, same prior attempt | Each reaches the same claim gate and restores the same branch, findings and waits. History without release cannot take a live claim. |
| Two successors race; the old lane then releases or reports | One successor acquires. Neither the old release nor result changes its claim, readiness or review count. |
| Crash before spawn, after spawn before receipt, and after publish before acknowledgement | Reconciliation distinguishes absent, live and completed effects without another child or landing. Replay does not free a live predecessor. |
| Go available, GPT unavailable; inverse; both unavailable; hold after launch | No call bypasses the hold. No rejected admission changes the route or review budget. A role whose admission is unknown does not launch. |
| Exhausted Go review followed by ordinary pickup, then authorized replan | Pickup preserves exhaustion. Only the approved restart gets the revised brief, approved route and new review budget. |

Use recorded lane and worker events with simulated process and budget changes. Do not run models or retire seats for this replay. After the replay passes, select one ready, single-stage order with the tfd integrator. Keep fixed lanes in service through the pilot. Confirm start and drain authority and the registration boundary before enabling the launcher. Name reuse and measured capacity remain separate decisions.

## Ruling trace

- 2026-12-18: [work scheduling points 5 and 10](../../work-orders/WO-work-scheduling.md) make attempt facts the source for claims and readiness. [Review-exhaustion handoff](../../work-orders/WO-review-exhaustion-handoff.md) carries the order-level review budget.
- 2026-12-19: [dynamic lanes points 6 and 7](../../work-orders/WO-dynamic-lanes.md#points-to-settle-before-dispatch) keep the fixed lanes building through the pilot and require confirmation before retirement.
- 2026-12-21: [model tiers ruling 8](../../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md) replaces Astra review with an Opus worker run through a Claude seat. It does not authorize a worker to choose a route.
- 2026-12-22: [lane placement replan](../../work-orders/WO-dynamic-lanes.md#replan-lane-placement-and-pickup) supersedes putting the route on the order. [Review-exhaustion handoff](../../work-orders/WO-review-exhaustion-handoff.md) records the pause on Mira dispatching pi implementation pending enforcement.
