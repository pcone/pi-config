---
status: active
---

# Spend and lanes

Owner questions from `work-orders/WO-spend-why.md`, `work-orders/WO-idle-lanes.md` and `agent-chat:work-orders/WO-sweep-due.md`. Each order keeps its mechanism; this file holds the questions the owner must rule on. Each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|----------|-------|
| SL1 | — | How should a subagent's work order reach the spend ledger: through the path field and inheritance, a parse of its brief, or a new spawn parameter? (recommended: the path field, inherited, with the report measuring the gap) | answered | not-started | 2026-12-09 | — | — | — |
| SL2 | — | When the spend pace holds, what should a headless run do: record its spend without holding it, hold it only before it starts, or hold it like a seat mid-run? (recommended: record without holding, through a recorder-only extension) | answered | not-started | 2026-12-09 | — | — | — |
| SL3 | — | How long may a lane sit idle before chatd tells the integrator: 1 hour, 2 hours or 6 hours? (recommended: 2 hours) | answered | not-started | 2026-12-09 | — | — | — |
| SL4 | — | Should anything restart a dead lane seat, or only report it so the owner restarts it? (recommended: report only) (ruled: report only; land the detector's mail stage soon) | answered | not-started | 2026-12-11 | — | — | — |
| SL5 | — | Should the proposed ruling stand: a seat stops its whole lane only for a wait marked lane-wide, and a wait on the owner's answer is never lane-wide? (recommended: the proposed ruling) | answered | not-started | 2026-12-09 | — | — | — |
| SL6 | — | Should the orchestrator's spend-pace hold rule take the drafted wording, which says a subagent killed by the harness is not held? (recommended: sign the draft) | answered | not-started | 2026-12-11 | — | vps-setup | — |
| SL7 | — | What should the 30% floor for starting a Fable sweep be measured against: quota left in the week, or time left in the week? (recommended: quota left) | answered | not-started | 2026-12-09 | — | — | — |
| SL8 | later | Should the owner's Claude instructions drop the bullet that tells a seat to suggest the Fable sweep, now that the due line starts it? (recommended: remove the bullet) | open | not-started | — | — | vps-setup | — |
| SL9 | — | Should idle-lanes stage 0 add one import line to the checkpoint extension, taking it from 1251 to 1252 lines, although that file is on the refactor-needed register? (recommended: accept the one import line) | answered | not-started | 2026-12-09 | — | — | — |
| SL10 | — | How does the headless spend recorder avoid recording a turn twice when a process loads both spend extensions? (recommended: never load both; the headless one refuses to start beside the full one) | answered | not-started | 2026-12-10 | — | vps-setup | — |
| SL11 | — | When the Claude rate-limits file exists but does not parse, should the lean and the sweep line show the error, or read it as no reading? (recommended: show the error) | answered | not-started | 2026-12-11 | — | vps-setup | — |
| SL12 | — | When a held class is held again within 15 s of its "no longer held" line, should it post a new start and end line, or stay silent inside the same episode? (recommended: a new pair per held run) | answered | not-started | 2026-12-11 | — | vps-setup | — |
| SL13 | — | After a lane seat switches session, should chatd also count the subagents the seat's own process owns, so one started before the switch is not missed? (recommended: match the seat, adopting by its pid) | answered | not-started | 2026-12-10 | — | vps-setup | — |
| SL14 | — | When Jerry's ChatGPT Plus allowance runs out, what should Jerry run on until the reset: DeepSeek V4.1 Flash, nothing (pause), or GPT-6 Luna? (recommended: DeepSeek V4.1 Flash) (ruled: stop at the cap; later, a separate relief seat on GPT-6.2 Sol via OpenRouter) | answered | not-started | 2026-12-14 | — | — | — |
| SL15 | — | What should the footer's `openai` row show for a window not yet calibrated: its spend in dollars, no row, or a percent from a seeded allowance? (recommended: the spend in dollars) | answered | not-started | 2026-12-14 | — | — | — |
| SL16 | — | New plan lines red a test pinning the spend CLI's whole output list, which the order forbids editing: may that test gain the three keys, or print them only after GPT spend? (recommended: extend the test's expected list) (ruled: extend the test's expected list) | answered | not-started | 2026-12-14 | — | — | — |
| SL17 | — | The cap order's added plan-row field reds the two tests that pin a plan row's whole shape, which that order forbids editing: may their expectations take the field? (recommended: extend both, as SL16) (ruled: extend both) | answered | not-started | 2026-12-14 | — | — | — |
| sweep-floor-review | later | After the first Fable sweep, should the 30% quota-left floor for starting it (SL7, `settings/012`) stay, move or go? | deferred | not-started | — | The first sweep has logged its start and end 7-day use (tfd `docs/fable-sweeps.md`, stage 0 of `agent-chat:work-orders/WO-sweep-due.md`) | vps-setup | — |

## SL1

**Question** How should a subagent's work order reach the spend ledger: through the path field and inheritance, a parse of its brief, or a new spawn parameter? The ledger records one row of cost per model request. The path field exists, but the subagent's meta never saved it, so the share of spend that names a work order is unmeasured.
Not asking: the report's layout.

**Terms**
- **spend ledger** — the file that records one row of cost per model request.
- **work order** — the written order a subagent executes, named by its path.

**Gap** `decisions/subagents/014-review-skip-source-of-truth.md`: "The `subagent` tool gains a `workOrderPath` parameter." It does not say how the order reaches the spend ledger. The ruling must add that route.

**Settled by** `decisions/subagents/014-review-skip-source-of-truth.md` makes `workOrderPath` a spawn parameter the harness reads. It does not reach the ledger.

**Example** A child spawned with `workOrderPath` set to `work-orders/WO-spend-why.md` names that order in the `wo` field of each of its ledger rows.

**Options**

- **(A) Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended).** Nothing new is asked of orchestrators; `no work order declared` shows the share and its dollars.
  **Pro:** Orchestrators pass nothing new, and the report shows the unlinked share in dollars.
  **Con:** Coverage stays at what orchestrators pass today; the report measures the gap and does not close it.
- **(B) Also parse the work order out of the brief.** Covers the history at once.
  **Pro:** Covers the existing history at once.
  **Con:** It would share regexes that already disagree (`records.ts:120`, `watch-session-v2.ts:282`), and a brief that cites an earlier order would be read as the executed one.
- **(C) A new `subagent` parameter, `work_order`.** It duplicates `workOrderPath`.
  **Pro:** None stated in the order.
  **Con:** It duplicates `workOrderPath` ("the order this task executes") and adds tool surface.

**Reversibility** one-way — stages 1 and 2 persist the field in the meta and the ledger row; undoing them reworks landed code and the rows written under it.

**Confidence** medium — the question is the right one; how often orchestrators pass an order is unmeasured, so the size of the gap is unknown.

**Fresh read**: 2026-12-09 claude-haiku-5-5: How should a subagent's assigned order get recorded with its spend: use the existing path field and let children inherit it, also read the order from the brief, or add a new parameter?

**Unblocks** Stages 1 and 2 of `work-orders/WO-spend-why.md`: the dispatch carries the attribution, and the ledger row names the seat.

**Ruled 2026-12-09 (owner):** "(A) Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended)." (`#owner-asks`, `$AO75rTy2jzgUNib2ZIGLC0LA9OzJUwvnrFZwbGgddkM`). Carried by `work-orders/WO-spend-why.md` Q1.

## SL2

**Question** When the spend pace holds, what should a headless run do: record its spend without holding it, hold it only before it starts, or hold it like a seat in the middle of the run? A phase held past its deadline is killed, and the owner gets a failure message that names the deadline, not the hold.
Not asking: the pace limits themselves.

**Terms**
- **headless run** — a run started by a script with no interactive session, such as chat-review.
- **spend pace** — the rule that pauses model requests when Claude's allowance runs ahead of its pace.
- **seat** — an interactive pi or Claude Code session the owner or an orchestrator works in.
- **hold** — the pause on a request before its next model call, while the spend pace is over its limit.

**Gap** `docs/design/spend-pace.md` § Classes names classes for interactive and subagent processes only, and § The hold has no case for a run that a wall deadline kills. The ruling must add that case.

**Settled by** none found; ran `rg -n -i 'headless|record.only|never held' docs/design/spend-pace.md`. Its one hit, line 101, is the release delay of a held request, not a headless run.

**Example** A chat-review phase held past its 45-minute wall is killed. The owner gets the failure DM, which names the deadline and not a hold (`work-orders/WO-spend-why.md` § Open questions, Q2).

**Options**

- **(D) Record, never hold, through a recorder-only extension (recommended).** The recorder becomes its own module, and headless runs load it with no gate, footer or tick.
  **Pro:** One source for what is recorded, no mode flag, no hold can fail a run falsely, and the run starts no anchor fetch.
  **Con:** It needs stage 2's class change, so a stamped run is `seat` and never `owner`. Its cost is the R1 split, which stage 0 already does.
- **(A) Record, never hold, with a flag.** `spawnPhase` stamps `PI_SPEND_RECORD_ONLY=1`, and the full extension skips the gate under it.
  **Pro:** Same behaviour as D.
  **Con:** A second mode in one module.
- **(B) Record and hold as class `seat`.** The same gate as an interactive seat (day 1.25, cap 0.90).
  **Pro:** One gate, the same as an interactive seat's.
  **Con:** A hold mid-run kills the run at the deadline and sends the failure DM; the failure text must then say a hold caused it.
- **(C) Record, hold only before the run.** The wrapper asks `gateFor` once at start and exits 0 without running.
  **Pro:** A hold never kills a run mid-phase.
  **Con:** It adds agent-chat's first call of the gate, a coupling in `bin/sibling-couplings`, and a second reading of "held".

**Reversibility** one-way — once the recorder-only extension and the class change land, reversing rewrites the recorder's class rule and the rows recorded under it.

**Confidence** medium — the question is the right one; no doc settles a headless case, so the recommendation rests on the order's reasoning.

**Fresh read**: 2026-12-09 claude-haiku-5-5: When the pause rule applies, should an unattended run only be logged, be paused just before it starts, or be paused like an interactive session in its middle?

**Unblocks** Stages 2b-i and 2b-ii of `work-orders/WO-spend-why.md`: the recorder-only extension, and headless runs recording.

**Ruled 2026-12-09 (owner):** "(D) Record, never hold, through a recorder-only extension (recommended)." (`#owner-asks`, `$5-p52TBB7lRg0gCvoU8wCeNeIIPR6RcyjKkI0N0cyzU`). Carried by `work-orders/WO-spend-why.md` Q2.

## SL3

**Question** How long may a lane sit idle before chatd tells the integrator: 1 hour, 2 hours or 6 hours? The answer sets one constant and no code path.
Not asking: the wording of the mail.

**Terms**
- **lane** — one seat working through its queued items, turn after turn.
- **integrator** — the seat that lands one repo's work.
- **chatd** — the agent-chat daemon that delivers mail and reports to seats.

**Settled by** none found; ran `rg -il 'idle' decisions docs/design` in pi-config and in agent-chat. The hits concern checkout idle days, a network wait and mail sent on an idle session; none is about a lane's turns.

**Example** The one constant is `IDLE_LANE_AFTER_MS`. A lane whose last turn ended at 09:00 with no activity is reported to the integrator at 10:00 under 1 hour, at 11:00 under 2 hours, and at 15:00 under 6 hours.

**Options**

- **2 hours (recommended).** A lane that ended a turn and received nothing for 2 h has no running child and no hold in the last 10 minutes; the incident was 22 h; a review or build wait is a running child and excluded.
- **1 hour.** Fewer lost hours; more mails for a lane parked on the owner.
- **6 hours.** Fewer mails; a quarter of a day lost before the integrator hears.

**Reversibility** two-way — one constant, `IDLE_LANE_AFTER_MS`, re-tunable without a new ruling.

**Confidence** medium — the question is the right one; the 2-hour figure rests on one incident of 22 hours.

**Fresh read**: 2026-12-09 claude-haiku-5-5: After how many hours of no activity should a seat's report go to the merging seat: one, two or six?

**Unblocks** Stage 5 of `work-orders/WO-idle-lanes.md`, the idle-lane feeder in agent-chat. `IDLE_LANE_AFTER_MS` takes its value from this answer.

**Ruled 2026-12-09 (owner):** "2 hours (recommended)." (`#owner-asks`, `$G4-Say5pSru0FZjX5sLALgyq7OUEbY4O6PnegXKW6vU`). Carried by `work-orders/WO-idle-lanes.md` Q1.

## SL4 — Restarting a dead lane seat

**Question** Should anything restart a dead lane seat, or only report it so the owner restarts it?
Not asking: the format of the detector's mail.

**Terms**
- **lane** — one seat working through its queued items, turn after turn.
- **seat** — an interactive session in a tmux pane.

**Settled by** none found; ran `rg -n -i 'restart' decisions docs/design | rg -i 'seat|pane|dead|owner'`.

**Example** `pi` has exited in a seat's tmux pane. The detector's mail names that seat, and the owner restarts it with the seat's resume command.

**Options**

- **No: report only (recommended).** The detector's mail names an offline seat; the integrator tells the owner, who restarts it. No process starts on its own say-so.
- **Yes: a restarter.** A systemd user unit or script starts `pi` in the seat's tmux pane with its name and session. New surface; needs the pane layout, the seat's resume command and a guard against restarting a seat the owner stopped on purpose. A separate work order, written on a yes.

**Reversibility** two-way — a restarter is one unit or script; removing it returns to report only.

**Confidence** medium — the question is the right one; a yes still needs the guard the order names.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Should a dead session in a pane be restarted by an automatic service, or should only the owner be told and restart it by hand?

**Unblocks** Nothing — documentation only. The order says this question blocks nothing; a yes would need its own work order.

**Ruled 2026-12-11 (owner):** "Yeah agree" (DM, `$OEFlikcceSLSjXVZSYyuZZMZdtGfEN3H1sU8m0I_jMc`), to charlie's recommendation: report only now, by landing the detector's mail stage soon; an automatic restart of a crashed seat becomes its own work order if crashes recur. Asked after the three tfd lanes died together on 2026-12-10 (the stale-ctx crash fixed in `f087fe6`) and sat offline 31 hours unnoticed. Recorder's note on a future restarter's guard: pi writes `~/.pi/agent/crashes.json` only on an uncaught exception, never on a deliberate quit, so a fresh entry there separates a crash from a seat the owner stopped. Carried by `work-orders/WO-idle-lanes.md` stage 5.

## SL5

**Question** Should the proposed ruling stand: a seat stops its whole lane only for a wait marked lane-wide, and a wait on the owner's answer is never lane-wide?
Not asking: the scope of the other wait kinds.

**Terms**
- **lane** — one seat working through its queued items, turn after turn.
- **wait** — a state a session records when it cannot go on until something answers.
- **lane-wide** — a wait that stops every item in the lane, not only the item that holds it.

**Gap** `decisions/checkpoint/003-wait-state-survives-checkpoint.md` ruling 1: "`continue` left unset continues only when no wait is pending." The ruling must add the lane scope. The sign-off text says decision 003 is not touched until the owner answers.

**Settled by** `decisions/checkpoint/003-wait-state-survives-checkpoint.md` ruling 1 (owner, 2026-11-02, as the order dates it), which this narrows. `decisions/sessions/006-an-owner-question-blocks-only-its-own-work.md` (owner, 2026-12-01) rules that an owner question suspends only its item; it does not rule on `continue`.

**Example** With `continue` unset and an owner question pending on one item, the seat keeps working its other items under the narrower rule. Under decision 003 as written, it stops.

**Options**

- **(A) Accept the proposed ruling (recommended).** A seat stops its whole lane only for a wait marked lane-wide; a wait on the owner's answer can never be lane-wide. It narrows decision 003 ruling 1, and decision 003 gets a superseded note citing this answer.
  **Pro:** An owner question stops only its own item, the rule `decisions/sessions/006` already gives for items.
  **Con:** It narrows decision 003 ruling 1 (owner, 2026-11-02), and stage 2 builds scoped waits on it.
- **(B) Decline.** Decision 003 stands unchanged, stage 2 does not land, and the kickoff-wording fix ("start nothing that depends on it") has no scope to stand on.
  **Pro:** Decision 003 ruling 1 stands unchanged.
  **Con:** The kickoff-wording fix has no scope.

**Reversibility** one-way — once stage 2 lands, the scoped waits and decision 003's superseded note rest on this answer; reversing reworks that code and record.

**Confidence** medium — the question is the right one; the owner has not answered it, and his "Agree" of 2026-12-09 approved the plan's shape, not this narrowing.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Either adopt the narrower stop rule, where only a block marked as affecting all work halts a session and an owner reply never does, or keep the current rule that any pending block halts it.

**Unblocks** Stage 2 of `work-orders/WO-idle-lanes.md`, the scoped waits. It also amends `decisions/checkpoint/003`.

**Ruled 2026-12-09 (owner):** "(A) Accept the proposed ruling (recommended)." (`#owner-asks`, `$M4RSd6qCrN5ioA8bOM7p4T51K4hB8npeE-kd0Lgb5tU`). Carried by `work-orders/WO-idle-lanes.md` § Sign-off item 2; stage 2 writes the supersession note on `decisions/checkpoint/003`.

## SL6 — Wording of the spend-pace hold rule

**Question** Should the orchestrator's spend-pace hold rule take the drafted wording, which says a subagent killed by the harness is not held?
Not asking: the wording of the other bullets in that section.

**Terms**
- **spend pace** — the rule that pauses model requests when Claude's allowance runs ahead of its pace.
- **hold** — the pause on a subagent's next model call while the spend pace is over its limit.
- **progress-timeout kill** — the harness stopping a subagent that made no progress for too long.

**Gap** `docs/design/spend-pace.md` § The hold, line 109: the parent "reads the child as paused and does not kill" a held subagent. That settles that a held child is not killed. It does not say whether a harness kill is a hold.

**Settled by** `docs/design/spend-pace.md` § The hold (lines 107 and 109) and `decisions/subagents/015-progress-kill-timeout.md` (the silence kill, with no hold case). The draft rests on both; neither rules whether a harness kill is a hold.

**Example** The status text the draft has the orchestrator read is `Held by spend pace:` in `subagent_status`. A timeout kill ends in the marker `[Killed via progress-timeout …]`, which is not a hold.

**Options**

- **(A) Sign the drafted wording (recommended).** It replaces the first bullet of § Subagents: a subagent is held only while `subagent_status` shows `Held by spend pace:`, and a hold is read from `spend-pace status` (`held now`).
- **(B) Keep the current first bullet.** "Do not kill a held subagent, and do not re-dispatch it." It does not say whether a timeout kill is a hold, and the orchestrator reads a 12-hour-old "last held" as a live hold.

**Reversibility** two-way — a text edit to the orchestrator instructions.

**Confidence** medium — the draft answers the recorded misreads directly; the owner's signature on the wording is the open point.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Should the orchestrator count a subagent as paused only while its status shows the pause, so a timeout stop is not counted as one, or keep the current rule that it never kills a paused subagent?

**Unblocks** Stage 3 of `work-orders/WO-idle-lanes.md`: the kill rule's text and its three test pins.

**Ruled 2026-12-11 (owner):** "(A) Sign the drafted wording (recommended)." (`#owner-asks`, `$h3BGf5fYxOA4ZADWvw3xl_aOUqTMmYMjU9L8AmcFnHk`, thread `$oxcTByUxY1l_FSEWNmikNZefPrKFFNie5sEil1HoHj0`). The draft in `work-orders/WO-idle-lanes.md` § Sign-off, item 3 replaces the first bullet of `APPEND_ORCHESTRATE.md` § Subagents in stage 3.

## SL7

**Question** What should the 30% floor for starting a Fable sweep be measured against: quota left in the week, or time left in the week? The floor is one of the three conditions for a sweep to start.
Not asking: the 85% pace limit.

**Terms**
- **Fable sweep** — the periodic deep review of the work pi landed, run by a Claude seat in its own session.
- **quota left** — the share of Claude's weekly allowance not yet used.
- **time left** — the share of the seven-day week not yet elapsed.

**Settled by** `decisions/settings/012-fable-sweep-by-pace.md`: the owner's 2026-12-09 ruling reads "enough absolute remaining". Its recorder's reading (the allowance left, 100 minus used) "was sent to the owner for confirmation on 2026-12-09". This question is that confirmation.

**Example** At the reading when the order was written (73% of the allowance used, 94% of the week gone), quota left is 27 and time left is 6. Both are under 30, so the gate stays closed until the reset.

**Options**

- **Quota left (recommended).** "Absolute remaining" reads as what is left of the allowance, and it is what a sweep spends.
- **Time left.** 30% of the week's time. It closes the gate for the last 2 days of every week whatever the use, and says nothing about what a sweep can spend.

**Reversibility** two-way — one constant's meaning and its test rows change; the reading changes with it.

**Confidence** medium — the owner's ruling says "absolute remaining", and the recorder's reading of it awaits his confirmation.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Measure the minimum against what is left of the weekly allowance, or against what is left of the calendar week?

**Unblocks** The meaning of `SWEEP_WEEK_LEFT_MIN` in stage 2 of `agent-chat:work-orders/WO-sweep-due.md`. The rest of stage 2 does not wait.

**Ruled 2026-12-09 (owner):** "Quota left (recommended)." (`#owner-asks`, `$Jvs1cuHgZjbGq8gQ-t_LO0W9quxDXsbPxhzTnDxDvfg`). The floor is `100 - used >= 30` of Claude's weekly allowance. Carried by `agent-chat:work-orders/WO-sweep-due.md` Q1 and `decisions/settings/012`.

## SL8 — The Fable-sweep suggestion bullet

**Question** Should the owner's Claude instructions drop the bullet that tells a seat to suggest the Fable sweep, now that the due line starts it?
Not asking: the sweep's floor or its cadence.

**Terms**
- **Fable sweep** — the periodic deep review of the work pi landed, run by a Claude seat in its own session.
- **due line** — the status line in a seat's prompt that says a sweep is due.

**Settled by** `decisions/settings/012-fable-sweep-by-pace.md` (owner, 2026-12-09) supersedes in part "the suggest-the-sweep rule in `docs/design/spend-pace.md` § Lean". The bullet is that rule as it reads in the owner's Claude instructions.

**Example** The bullet as it reads now: "When Opus becomes allowed again after a stretch of lean `pi`, suggest the owner run the Fable sweep (tfd `/fable-sweep`) over what pi landed in that stretch."

**Options**

- **Remove the bullet (recommended).** One source: the due line.
  **Pro:** One source: the due line.
  **Con:** None stated.
- **Keep it.** A seat other than charlie keeps suggesting a sweep the line already starts.
  **Pro:** None stated.
  **Con:** A seat other than charlie keeps suggesting a sweep the due line already starts.

**Reversibility** two-way — one bullet; pasting it back restores it.

**Confidence** high — the superseding ruling names this rule, and the due line already starts the sweep.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Delete the instruction that tells a session to suggest the periodic deep review, since a status line now starts it, or keep that instruction beside the status line.

**Unblocks** Nothing — documentation only. It removes a bullet that `agent-chat:work-orders/WO-sweep-due.md` carries as deferred debt; no code waits on it.

## SL9

**Question** Should idle-lanes stage 0 add one import line to the checkpoint extension, taking it from 1251 to 1252 lines, although that file is on the refactor-needed register?
Not asking: the rest of stage 0's patch in other files.

**Terms**
- **refactor-needed register** — the list in `docs/investigations/structure-trend.md` of areas that a refactor must clear before feature work lands there.
- **REFACTOR FIRST** — the refusal an implementer gives when its change would build on a tangled area.

**Gap** `APPEND_SYSTEM.md` § Refuse with `REFACTOR FIRST`: "An area flagged by two landings, or by one `REFACTOR FIRST` refusal, goes on the repo's refactor-needed register ... as **closed**. No feature work lands there until its refactor does." Only the owner can override a refusal. The register row for `extensions/checkpoint.ts` growth (`docs/investigations/structure-trend.md`) reads "open — one open strike, carrier named: WO-2026-076". The ruling must say whether this refusal closes the area now.

**Settled by** `decisions/subagents/040-refactor-first.md` (the rule: an area with a refusal is closed) and `APPEND_SYSTEM.md` § Refuse with `REFACTOR FIRST` (only the owner overrides a refusal).

**Example** The patch adds `WAIT_USE_HINT` to an import list in `extensions/checkpoint.ts`, which is one line. Two `nextSteps` descriptions in the same file then read that constant where they held the same sentence, which is net zero lines. The file goes from 1251 to 1252 lines.

**Options**

- **(A) Accept the one import line, since it adds no logic (recommended).**
- **(B) Hold stage 0 until the checkpoint refactor lands.** Every later idle-lanes stage waits on it.
  **Pro:** The register's rule holds without an owner override.
  **Con:** Every later idle-lanes stage waits on a refactor the register does not yet schedule.

**Reversibility** two-way — remove the import name and restore the two sentences.

**Confidence** high — the constant's text matches the sentence it replaces at both sites, and the only open point is the owner's override.

**Fresh read**: 2026-12-09 claude-haiku-5-5: Accept one extra import name in the checkpoint file, even though the file is on the cleanup list, or hold the first idle-lanes stage until that cleanup lands.

**Unblocks** Stage 0 of `work-orders/WO-idle-lanes.md`, and every later stage of it.

**Ruled 2026-12-09 (owner):** "(A) Accept the one import line, since it adds no logic (recommended)." (`#owner-asks`, `$YSbPRsdijPmuakdjF2v9PM6wCOwh8iA8_lGzX11T4cY`). The override covers that one line only; `docs/investigations/structure-trend.md` records it on the `checkpoint.ts` row.

## SL10

**Question** The plan stops a doubled recorder with a `WeakMap` keyed by `pi`. pi gives each extension its own `pi` object, so that guard never fires. What replaces it?
Not asking: what the headless recorder records (stage 2's rows, unchanged).

**Terms**
- **full extension** — `extensions/spend-pace.ts`: the recorder plus the gate and footer, loaded by seats.
- **headless extension** — `extensions/spend-record.ts` (stage 2b-i): the recorder alone, loaded by `spawnPhase` with `-ne -e`.

**Settled by** `work-orders/WO-spend-why.md` § Mechanism, "Headless runs (Q2 option D)", specifies the `WeakMap`. Its premise is falsified: `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js` `initializeExtension` calls `createExtensionAPI` once per extension path, and a probe loading two extensions gave two distinct `pi` objects.

**Example** A process loads `spend-pace.ts` and `spend-record.ts`. Each calls `installRecorder` with its own `pi`, each registers `message_end`, and every turn writes two rows.

**Options**

- **Never load both (recommended).** Drop the `WeakMap`. A row pins that `spawnPhase` keeps `-ne`, and the headless extension throws at load when the full one is loaded in the same process, through a marker the full extension sets on `globalThis`. A seat never loads the headless one, so a marker that outlives `/reload` does no harm.
  **Con:** A process that loads both fails at load instead of recording; a future need for both in one process reopens this.
- **A key both extensions share.** For example the session manager both see at `session_start`. It needs a probe showing it is shared across extensions and new on `/reload`; none has been run.
  **Con:** Unprobed: if no such key exists, the stage stops again; if one exists, the guard depends on a pi internal staying shared.

**Fresh read**: 2026-12-09 claude-haiku-5-5: The owner must choose how to stop a doubled recorder, since the planned WeakMap guard keyed by pi never fires because each extension gets its own pi object: never load the full and headless extensions together, with a globalThis marker making the headless one throw (recommended), or key the guard on a session object both extensions share (unprobed).

**Unblocks** `work-orders/WO-spend-why.md` stage 2b-i (the headless extension), and through it stage 2b-ii (agent-chat's headless runs record).

**Reversibility** two-way — the guard is one marker and one row.

**Confidence** high on the premise (loader read and probe run); medium that no shared key exists.

**Ruled 2026-12-10 (owner):** "Agree" (`#owner-asks`, `$jJuUT-SdpxJdbJtWYFVlVxuEo40rF1CTWfEeMOrmAko` relaying his reply in thread `$y16-mW5ePYOnAbs5eQnp3yuPcZHj7UEButPmYVd1fss`), to the recommended option: never load both. The headless extension throws at load beside the full one; the `WeakMap` goes.

## SL11 — An unparseable Claude rate-limits file

**Question** When `~/.claude/rate-limits.json` exists but is not JSON, or has no numeric `at`, what should its readers say?
Not asking: what a missing file means (no reading, unchanged).

**Terms**
- **Claude reading** — the statusline's `rate-limits.json`, read by `readClaudeLimits` (`extensions/lib/spend-pace/lean.ts`).
- **readers** — the pace lean line, `bin/spend-pace status`, and the sweep-due line (agent-chat `apps/chatd/sweep-due.ts`).

**Settled by** nothing. `readClaudeLimits` catches every read and parse error and returns `null`, the value for a missing file. `tests/spend-pace-cli.test.ts` "says no reading when the statusline has not written the file, or it does not parse" pins that on purpose.

**Example** The statusline writer breaks and leaves `{not json` in the file. The lean reads no Claude side, and the sweep line says `gate unreadable` indefinitely, with nothing naming the file or the parse error.

**Options**

- **Show the error (recommended).** A file that exists and does not parse throws, naming the file and the error. The lean and the sweep line print `unknown (<file>: <error>)`, and `status` prints the error. A missing file stays no reading.
  **Con:** A torn read during the statusline's rewrite shows `unknown` for one prompt, unless the writer writes atomically.
- **Keep it.** A file that does not parse reads as missing.
  **Con:** A broken writer looks like "no reading" forever, and nothing names the cause.

**Fresh read**: 2026-12-10 claude-haiku-5-5: The owner must decide what the readers of `~/.claude/rate-limits.json` (the pace lean, `bin/spend-pace status`, and the sweep-due line) show when the file exists but does not parse or has no numeric `at`: show the file and error as `unknown (<file>: <error>)` (recommended), or keep treating it as a missing file, which hides a broken writer.

**Unblocks** nothing in flight; a follow-up change to `readClaudeLimits` and its pinning row.

**Reversibility** two-way — one function and one row.

**Confidence** high on the current behaviour (code and row read).

**Ruled 2026-12-11 (owner):** "Show the error (recommended)." (`#owner-asks`, `$ejIydb6jj_Y155pPO04n92hxIlqInYBVv_aP_6FHttU`, thread `$6djYbtAmak4yumS57kdw9t0BwRK8_JzaX2jmEhUpbmw`). A file that exists and does not parse, or has no numeric `at`, is an error naming the file; the readers print `unknown (<file>: <error>)`; a missing file stays no reading. Carrier: `work-orders/WO-idle-lanes.md` stage 6.

## SL12 — A re-hold within 15 s of release

**Question** A class that is held again within 15 s of its "no longer held" line joins the same hold episode, so it posts no new "are held" line and no second end line. Should each held run post its own pair?
Not asking: the end line's text or the once-per-class rule across processes (stage 1, landed).

**Terms**
- **episode** — `episode/<n>.json` in the spend-pace dir; a hold within `EPISODE_GAP_MS` (15 s) of the last held tick joins it (`touchEpisode`, `extensions/lib/spend-pace/notice.ts`).
- **end line** — "spend pace: <cls> requests are no longer held (episode #<n>, …)", posted once per episode and class through the `<n>.ended-<cls>` marker (`WO-idle-lanes.md` stage 1).

**Settled by** nothing. `work-orders/WO-idle-lanes.md` § Mechanism keys the end marker by episode and class, and no row covers a re-hold in the same episode. Raised by the stage 1 review, 2026-12-10, from `notice.ts` and `spend-pace.ts`; not reproduced.

**Example** Subagent use hovers at its threshold. The hold clears at 10:00:00 and posts "no longer held"; at 10:00:08 it holds again and joins episode #12, so #peers last reads "no longer held" while subagents wait.

**Options**

- **A new pair per held run (recommended).** Key the start line and the end marker by the held run, so each run posts "are held" and, when it clears, its own end line.
  **Con:** Use hovering at a threshold posts a pair each time the hold flips.
- **Once per episode.** Keep the stage 1 keying; the doc says a re-hold within the episode posts nothing.
  **Con:** #peers can last say "no longer held" while sessions are held.

**Fresh read**: 2026-12-10 claude-haiku-5-5: The owner must decide whether a class held again within 15 s of its "no longer held" line posts its own "are held" and end lines for each held run (recommended), or keeps one pair per hold episode, which can leave #peers reading "no longer held" while sessions are still held.

**Unblocks** a follow-up change to the episode keying in `notice.ts` and `spend-pace.ts`.

**Reversibility** two-way — the marker key and its rows.

**Confidence** medium; the case is reasoned from the code, not reproduced.

**Ruled 2026-12-11 (owner):** "A new pair per held run (recommended)." (`#owner-asks`, `$loUGPhvfj2R4_JHOXqEr4_8Ir6N5EpUd3iF8IGkkc1M`, thread `$gKUtqjjHxGU6vVkBTfmfpNTbkSNFjZbQpiLZJcpffZE`). The start line and the end marker are keyed by the held run, not the episode. Carrier: `work-orders/WO-idle-lanes.md` stage 6.

## SL13

**Question** chatd reads a lane seat's running subagents from disk, keyed by the seat's session id. After the seat switches session, chatd misses a subagent the seat started before the switch, although the seat still counts it. Should chatd also adopt the children the seat's own process owns?
Not asking: how long a lane may sit idle (SL3) or which waits stop a lane (SL5).

**Terms**
- **disk wait source** — `diskDerivedWaits` (`extensions/lib/derived-waits.ts`), the reader chatd's idle-lane detector calls; it has a session id and no pid (`docs/design/checkpoint-waits.md`).
- **session switch** — `checkpoint_fork` followed by `/go`: the same pi process continues under a new session id.
- **adopt by pid** — the seat's own source counts a child whose `ownerPid` equals its process id (`decideRecoveryAdoption`).

**Settled by** nothing. `work-orders/WO-idle-lanes.md` stage 4 specifies the session-id reader; the gap is pinned by the KNOWN GAP row in `tests/checkpoint-waits.test.ts`. Raised by the stage 4 review, 2026-12-10.

**Example** delta starts a subagent, then forks and runs `/go`. The subagent runs for three hours. Two hours after delta's last turn, chatd finds no subagent under delta's new session id and mails charlie that delta is idle.

**Options**

- **Match the seat (recommended).** chatd also adopts children whose `ownerPid` is the seat's pi process id, as the seat does. chatd records that pid for watched sessions; whether lane seats carry it is checked in the stage. This changes the order's mechanism.
  **Con:** chatd needs the seat's pid, and a stale pid after a restart must not adopt another process's children.
- **Accept the gap.** Keep the session-id reader and document the miss.
  **Con:** an occasional false idle mail after a fork.

**Fresh read**: 2026-12-10 claude-haiku-5-5: The owner must decide whether chatd should also adopt the subagents its lane seat's own pi process owns (matched by pid), so a subagent started before a session switch (checkpoint_fork then /go) still counts; the recommended option is to match the seat, which needs chatd to record the seat's pid and guard against stale pids after a restart, and the alternative is to accept the gap and document the occasional false idle mail after a fork.

**Unblocks** `work-orders/WO-idle-lanes.md` stage 6 (child adoption). Stage 5 shipped the idle mail without it (`edecf49` in agent-chat).

**Reversibility** two-way — the reader's adoption rule and its rows.

**Confidence** medium; the case is reasoned from the code and pinned by the KNOWN GAP row, not seen live.

**Ruled 2026-12-10 (owner):** "Agree" (`#owner-asks`, `$CpzSfB8TZFp9nP0lStTgOLK6sYQ4Uc8e0m2hMTSPpQ4` relaying his reply in thread `$rxfADzE929Pd6GbstcyEtaup9BGH6W5C4Z77veKzAFI`), to the recommended option: match the seat. chatd also adopts children whose `ownerPid` is the seat's pi process id; the KNOWN GAP row flips.

## sweep-floor-review

**Question** After the first Fable sweep, should the 30% floor on quota left stay at 30, move, or go? The floor is one of the three conditions for a sweep to start (`docs/design/spend-pace.md` § Sweep due).

**Why deferred** The floor's value was set before any sweep logged its 7-day use. The first sweep's start and end use is the evidence for it.

## SL14 — What Jerry runs on at the plan cap

**Question** Jerry, the second tfd integrator, runs on GPT-6.3 Astra under the owner's ChatGPT Plus plan. The plan caps use per 5-hour and weekly window, and an integrator makes far more calls than the cap allows. When OpenAI refuses calls with its usage-limit error, what should Jerry run on until the window resets?

Not asking: how the cap is measured (WO-jerry-spend, ruled), or whether Jerry exists (sessions/009, ruled).

**Terms**
- **the cap** — OpenAI's `subscription_sharing_usage_limit_exceeded` refusal, which ends calls until the window's reset (`work-orders/WO-jerry-spend.md` § What the provider exposes).
- **Jerry** — the pi integrator seat of `decisions/sessions/009-sounding-board-seat.md`, peer of charlie.

**Settled by** nothing. `work-orders/WO-jerry-seat.md` step 5 waits on this. Asked by chat 2026-12-14 (vps-setup to the owner, re-asked once), recorded after three unanswered turns.

**Example** Jerry owns sigma and is mid-way through gating a landing at 14:00 when the 5-hour window runs out; the window resets at 17:30.

**Options**

- **Switch to DeepSeek V4.1 Flash (recommended).** Jerry's next calls go to `opencode-go/deepseek-v4.1-flash`, the model the pi lane orchestrators run, and back to Astra after the reset. The footer shows which model Jerry is on. The lane keeps moving.
  **Con:** for those hours Jerry reasons at the lane orchestrators' level, not Astra's, and it spends the Go allowance.
- **Pause until the reset.** Jerry stops. Its lanes wait, or charlie takes them over through the lane-ownership table.
  **Con:** up to five hours of idle lanes, or a hand-over each time.
- **Switch to GPT-6 Luna.** Still OpenAI, still on the plan.
  **Con:** Luna draws on the same allowance, so it buys little time.

**Fresh read**: 2026-12-14 claude-haiku-5-5: When OpenAI's usage-limit refusal stops the agent's calls, should it switch to DeepSeek V4.1 Flash (recommended), pause until the window resets, or switch to GPT-6 Luna, which still draws on the same plan allowance?

**Unblocks** `work-orders/WO-jerry-seat.md` step 5.

**Reversibility** two-way — one fallback setting.

**Confidence** medium; the cap's size is unpublished, so how often it bites is unknown until WO-jerry-spend's footer has data.

**Ruled 2026-12-14 (owner):** "yeah I think we probably just stop jerry at the cap for now - deepseek flash would be too much of a downgrade, but we could consider something good but cost effective through openrouter?" (DM to vps-setup, `$joQUXhSh89VeXktE5_yp5PMpghAkol5oFIyTSTXS6-o`). Jerry pauses at the cap. A cost-effective OpenRouter fallback is an open idea, not a ruling. vps-setup offered a comparison of candidates.

**Ruled 2026-12-14 (owner), follow-on:** "also consider: a *separate* fallback agent that steps in, rather than literally taking over the same session?" (`$VqJB-Mr9n6KFKSedFi7dLz-0XCjFlKX1D5pH94tbGuA`), then "yeah lets go with Sol" (`$HS3tzN8Ry8Ekzv8keUh6mWPXH9Ug33HITXCER_arRok`). A relief seat on GPT-6.2 Sol through OpenRouter covers Jerry's lanes during a cap: `work-orders/WO-jerry-relief.md`. Until it lands, Jerry stops at the cap.

## SL15 — The uncalibrated row

**Question** The `openai` row's percents are an estimate: ledger dollars over the plan's allowance, where the allowance comes from the owner's own reading of ChatGPT Settings > Usage through `bin/spend-pace calibrate openai <window> <percent> --owner-event <id>` (`work-orders/WO-jerry-spend.md` Mechanism §2). Before his first calibration a window has no allowance, so there is no percent to show. What should that window's part of the row show?

Not asking: the row's `~` marker, its calibration age, or its `cap` state (Mechanism §3 and §4, settled); or whether the plan table or the calibration states the allowance (they do).

**Terms**
- **metered plan** — a provider plan whose spend is recorded and shown: `opencode-go` and `openai` (`docs/design/spend-pace.md` § Metered plans).
- **allowance** — a window's dollars per 100%, from the plan table or from the owner's latest calibration of that window.
- **estimate marker** — the `~` the row and `status` print for a percent that is a calibrated estimate rather than an endpoint's reading.

**Gap** `work-orders/WO-jerry-spend.md` § Mechanism 2 says "The allowance is configured in list-price dollars per window" and § 3 names the row's states as `~N%`, `cap` and no row when `openai` is not signed in. Neither it nor `docs/design/spend-pace.md` says what a window with no allowance yet shows. The plan publishes its limits as percentages without sizes, so no dollar figure can be configured before the owner reads Settings > Usage; a percent printed from an invented figure is the uncalibrated estimate the owner rejected on 2026-12-14 (`$0ZgITh8tP-tzUL3ZvecM0-F-HWlCM5vYfAVbUgyV_7o`).

**Settled by** nothing. The ruling is the display of one window part; the mechanism (dollars recorded per plan, percent only from an allowance) is settled.

**Example** Jerry has been running for an hour on Astra and the owner has not yet read Settings > Usage. The 5-hour window holds $6.40 of recorded spend and the weekly window $6.40.

**Options**

- **Show the window's spend in dollars (recommended).** The part reads `5h:$6.40` where a calibrated window reads `5h:~47%`, and `status` says `openai 5h: uncalibrated, $6.40 spent`.
  **Pro:** The row shows what is known, in the unit the allowance is denominated in, and prints no percent that no reading backs.
  **Con:** A dollar figure sits beside the Go row's percents, so the row's unit changes once.
- **Show no `openai` row until every window is calibrated.** The footer stays as it is today until the owner calibrates.
  **Pro:** One unit, always a percent, and the row appears only when it means something.
  **Con:** Recorded spend is invisible precisely when the plan is new and unknown, which is when watching it matters.
- **Seed each window's allowance with a dollar figure in the plan table.** A percent always shows.
  **Pro:** The row keeps one shape from the first turn.
  **Con:** The seed is a guess with nothing behind it, and the percent it produces is the uncalibrated estimate the owner rejected; the plan publishes no size to derive it from.

**Reversibility** two-way — one branch of the row builder, its `status` line, and one row each.

**Confidence** medium — the mechanism fixes that no percent exists without an allowance; which of the three honest displays the owner wants is a taste call about his own footer.

**Fresh read**: 2026-12-14 deepseek-v4.1-flash: Before the owner has read ChatGPT Settings > Usage, what should the footer's GPT plan row show for a window whose dollars per percent nobody has stated: the dollars recorded in the window (recommended), no row at all until he calibrates, or a percent from a dollar figure someone guessed into the plan table?

**Superseded (owner 2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`, `work-orders/WO-provider-spend-holds.md`):** `openai` now reads real usage percentages from the Codex usage API (`openai-codex` login, usage only), retiring the dollar estimate and calibration display. Provider cap detection (`capErrors` / `7d:cap`) remains active.

**Unblocks** the uncalibrated branch of the `openai` row, in `WO-jerry-spend-cap`. The rest of that order does not wait.

## SL16 — A test that pins the whole status list

**Question** `WO-jerry-spend-calibrate` § 6 adds three lines to `bin/spend-pace status` on every run: one per `openai` estimate window (`openai 5h`, `openai 7d`) and one calibration line, after the `implied` block. `tests/spend-pace-cli.test.ts`'s "an armed pace prints the anchor, windows, day, each class's limits, the lift and the implied rates" compares `status`'s full key list with `toEqual`, ending at `implied skipped`, so the three new lines red it. The same order forbids editing an existing test row: "Any existing test row: if one must change, stop with `PLAN MISMATCH` and name it." May that row's expected list take the three keys, or must the new lines be conditional so an `opencode-go`-only directory prints none?

Not asking: the new lines' text or their age format (§ 6 fixes both); how a window with no allowance reads (SL15, answered).

**Terms**
- **estimate window** — one of `openai`'s two spans in `METERED_PLANS`, `rolling` (5 h) and `weekly` (7 d), summed from the ledger's dollars (`docs/design/spend-pace.md` § Estimate).
- **key list** — `status`'s lines, each split on `:`, the first field compared as a list by the row above.

**Gap** The order wanted its new lines without rewriting old rows, and both cannot hold: the row's `toEqual` over every line's key is red the moment a line is appended, whatever the fixture holds, and the row's own fixture is an `opencode-go` directory.

**Settled by** nothing. The conflict is between the order's § 6 and its Files-NOT-to-modify clause, not between two rulings; the mechanism (one calibrated estimate per window, printed by `status`) is settled by SL15's answer and the parent order.

**Example** The implementer inserted one line after `implied skipped` and the row printed `@@ -19,2 +19,3 @@ "implied skipped", + "openai 5h",` — `1 fail, 0 pass` — then reverted it.

**Ruling (owner, 2026-12-14).** Asked whether that row's expected list may take the three keys, or the new lines must be conditional, with the first recommended: "Agree" (`$Ft3aduPyqi-vsbBdILy171Sdx_EYK4uzOlGwQ8FFTAo`). The row takes the three keys — `openai 5h`, `openai 7d` and the calibration line — and every other expectation in it stands. The order's files-not-to-modify clause carries the exception (`work-orders/WO-jerry-spend-calibrate.md`).

**Options**

- **Extend that row's expected keys by three (recommended).** It gains `openai 5h`, `openai 7d` and `calibration`; every other expectation in it stands unchanged, and the order names the row that may change and why.
  **Pro:** The row keeps pinning the whole of `status`'s output, which is what it is for, and the new lines stay unconditional, so an uncalibrated window is still reported.
  **Con:** An existing assertion is edited, and the next line added to `status` edits it again.
- **Print the `openai` and calibration lines only when the directory holds `openai` spend or a calibration.** The fixture prints none and the row stays untouched.
  **Pro:** No existing row changes.
  **Con:** `status` says nothing about the plan until it has spend, which is a second rule the order does not state, in exactly the state a reader goes looking for it.

**Reversibility** two-way — one expected list in one row, or one condition in `status`.

**Confidence** high — the mechanical fact is a `toEqual` list; which of the two clauses gives is the owner's call.

**Fresh read**: 2026-12-14 deepseek-v4.1-flash: The new command prints three lines of `status` on every run, but a test already lists every line `status` prints and the order says not to touch it. Should that test gain the three keys, or should nothing extra print until there is GPT spend?

**Unblocks** `WO-jerry-spend-calibrate` (sequence 2 of `WO-jerry-spend`), and `WO-jerry-spend-cap` behind it. Nothing else waits.
**Ruling (owner, 2026-12-14).** "Yeah sounds good" (`$kPtm1iUUPxG0fhl_IUCag46B-yXIa7iX22mFmg1L7Q4`) to the recommended option: an uncalibrated window's part of the row shows the dollars the ledger holds for that window, `5h:$6.40` where a calibrated window reads `5h:~47%`, and `status` reads `openai 5h: uncalibrated, $6.40 spent`. A percent is never printed for a window with no allowance behind it. `work-orders/WO-jerry-spend.md` § Mechanism 3 carries the sentence.

## SL17 — Four rows pinning a shape gain a field

**Question** `WO-jerry-spend-cap` adds two required fields: `capErrors: readonly RegExp[]` on every `MeteredPlan` (two patterns on `openai`, `[]` on `opencode-go`, § 1), and `capped: boolean` on every `WindowMeter` (§ 5). Four existing test rows compare one of those values with `toEqual` over the whole object, so one more required field reds each. Three of the orders' clauses forbid editing an existing row: the cap order's "Any existing test row: if one must change, stop with `PLAN MISMATCH` and name it" and "`tests/spend-pace-estimate.test.ts`'s existing rows — add rows, change none". May those four expected objects take the new fields, as SL16's row took three keys?

The four rows, all at `802a980`:
- `tests/spend-pace-plans.test.ts:97` "the Go row holds its providers, allowance, row source and estimate windows" — the plan row needs `capErrors: []`.
- `tests/spend-pace-plans.test.ts:108` "the openai row has no stated allowance and two estimate windows" — needs the two patterns.
- `tests/spend-pace-estimate.test.ts:83` "an uncalibrated window shows its dollars and no percent or calibration time" — the window needs `capped: false`.
- `tests/spend-pace-estimate.test.ts:104` "a calibrated window's percent comes from its own stored allowance, and the newest calibration is the plan's" — both windows need `capped: false`.

Not asking: where the two OpenAI patterns are matched (`message_end`, § 3), what `[]` on the Go row means (§ 1), or how a capped window reads (§ 5 to 6).

**Terms**
- **plan row** — one entry of `METERED_PLANS` in `extensions/lib/spend-pace/config.ts`: a plan's providers, allowance, footer row source and estimate windows.
- **meter window** — one entry of `planMeter(...).windows` (`extensions/lib/spend-pace/estimate.ts`): a window's dollars, calibrated percent and calibration time.
- **cap pattern** — a regular expression matching a provider's refusal text when the plan's allowance runs out (`subscription_sharing_usage_limit_exceeded` and `subscription_sharing_usage_unavailable`, `work-orders/WO-jerry-spend.md` § What the provider exposes).

**Gap** The cap order requires the two fields on every plan row and every meter window, and forbids changing the rows that pin those shapes. Adding a field is additive and changes no behaviour the rows assert, but each assertion is over the whole object, so each fails either way. Nothing in the order says which clause gives.

**Settled by** the same shape as SL16 (question `SL16`, `docs/reviews/spend-and-lanes.md`), where the owner extended a whole-list assertion for three added lines rather than making the new output conditional. That ruling names one row, so it does not decide these four by itself.

**Example** With § 1 and § 5 implemented, each row prints `- Expected - 0 + Received + 1`: an extra `"capErrors"` or an extra `"capped": false` on the received side, `1 fail, 0 pass`.

**Options**

- **Extend all four expected objects with the new fields (recommended).** The two plan rows take `capErrors`, the two meter rows `capped: false`; every other expectation in each row stands, and the cap order's files-not-to-modify clause carries the exception, as the calibrate order's did after SL16.
  **Pro:** The rows keep pinning their values' whole shape, which is what they are for, and each field stays on the value it belongs to.
  **Con:** Four existing assertions are edited, and the next field added to either shape edits them again.
- **Extend the four, and settle the rule for every later additive field.** Same edits, plus a standing rule: a row that pins a value's whole shape may take a field a later order makes required, with the row named in that order. It would be recorded where the work-order rules live, so the next such order does not ask.
  **Pro:** This question is asked once; the next order with a new required field proceeds without a stop.
  **Con:** The "an existing row must not change" guard is what keeps a stale expectation from being quietly re-baselined, and a standing exception narrows it everywhere, decided on one instance.

**Not an option, and why.** Moving the patterns to a second table beside `METERED_PLANS` would leave the two plan rows alone, but it puts plan-specific data in two homes — the shape the design rules forbid, and a departure from § 1, so it needs this ruling too. It does not help the two meter rows either: `capped` is a field of every window, so those assertions change under any route.

**Reversibility** two-way — four expected objects, or one field moving between tables.

**Confidence** high — the failures are whole-object comparisons, which any added required field reds; which clause gives is the owner's.

**Fresh read**: 2026-12-14 deepseek-v4.1-flash: The cap work adds a field to every plan row and to every window of a plan's estimate, which breaks four tests that compare those values with fixed objects, and the order says not to edit tests. May those four expectations take the new fields (recommended)?

**Unblocks** `WO-jerry-spend-cap` (sequence 3 of `WO-jerry-spend`). `WO-jerry-spend-calibrate` is landed (`b8b9bdd`).

**Ruling (owner, 2026-12-14).** Asked whether the four whole-shape expectations may take the cap order's new fields, with extending them recommended: "Agree" (`$ZGKK7jw36OmPZ0Yf0tFsSGVpkJCqt3smD3pKGvU6QKw`, repeated at `$GgS3LFUgVbSywxoBrFcHnD3NmZ7dWvmgBiy0PwlS8gM`). The two plan rows take `capErrors` and the two meter rows `capped: false`; every other expectation in each row stands, and the cap order's files-not-to-modify clause carries the exception. The standing-rule option was not taken: each later additive field asks again.
