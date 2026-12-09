# WO: idle lanes

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan**, 2026-12-09, against pi-config `ce04686` and agent-chat `fb71687`. Line numbers are at those tips; call sites are also named by role. Stages 0, 1, 2 wait on nothing. Stage 3 waits on the sign-off (§ Sign-off). Stages 4 and 5 wait on Q1. Q2 blocks nothing.

## Rulings carried

- **Goal** (owner 2026-12-09, `$BDidE5N-7Ea3xjS97iuSrI7fDmuVpHv80mdgqGLvS4U`: "Agree", to the proposal to plan these fixes as one pi-config/agent-chat work order). The proposal: hold signal, item-scoped waits, an idle-lane detector, and the kill rule.
- **An owner question blocks only the work that needs its answer** (owner 2026-12-01, `decisions/sessions/006`). The recorder's reading there: "in parallel" covers the session's own other items.
- **A pending wait is session state; mail does not clear a manual wait** (owner 2026-11-02, `decisions/checkpoint/003` rulings 1 and 2). Ruling 1 reads "`continue` unset continues only when no wait is pending". Stage 2 narrows it (§ Sign-off, item 2).
- **A hold is a pause, not a fault** (owner 2026-12-05, `APPEND_ORCHESTRATE.md` § Subagents). The release spread exists so the held sessions do not resume together (owner 2026-12-08, `docs/design/spend-pace.md` § The hold).

Out of scope, owned by tools triage (pi-config#42 and its follow-up): the stale-ctx crash in `subagent-async` (`index.ts:1058` `liveSessionCtx()` tests "some session is live", not "the session that armed me"), and `bin/reload-pi-seats` reloading a seat with a child in flight (`reload.ts:16` consults the pane's `Working` rule, not the derived subagent wait). This order does not plan, touch or depend on either.

## The gap, at the tip

Probes: `~/Developer/notes/idle-lanes-2026-12-08/findings.txt`. The tfd pi lanes sat idle about 22 h, 2026-12-08 04:40Z to 2026-12-09 03:20Z. Four independent causes:

1. **No "held now" answer.** `spend-pace status` prints `episode: #10 began …, last held 16097s ago` (`extensions/lib/spend-pace/cli.ts:125`). Hold #10's last tick was 23:59:58Z; the day rolled at 00:00Z and no episode #11 exists. delta read "last held Ns ago" as still held. It also read `limit owner: … 5h 97%, 7d 97%` (`cli.ts:100`) as use; those are the owner class's thresholds. `status` prints today's use but never the 5 h or 7 d use (`cli.ts:95`). A hold's end posts nothing.
2. **A manual wait nothing clears.** delta recorded `wait_for kind=other "spend-pace hold #10 to lift"`. The reload kickoff then said "Answer what arrives and start nothing else" (`extensions/lib/waits.ts:272`) and delta stopped. theta recorded a lane-wide `wait_for kind=owner` on TH167, TH168 and PM1 though its next item (WO-2026-589, in its seat file) was unblocked. `Wait` has no item (`waits.ts:42-51`).
3. **Nothing detects an idle lane.** charlie, the tfd integrator, is a Claude Code seat that wakes only on mail (`agent-chat:docs/design/chat.md:391` "A watch is one-shot"). `rg -i 'idle|stall|nudge'` over `agent-chat/extensions/chat` and `apps/chatd` finds a chain idle timer, a delivery gate and the model-error mail, and no seat idle check.
4. **A kill read as a hold.** delta treated a subagent killed by `progress-timeout` after 3/3 429 retries as "held work — do not re-dispatch" (`APPEND_ORCHESTRATE.md:64`). A held child is never killed: its hold tick is its heartbeat (`docs/design/spend-pace.md` § The hold).

Premise and probe. Premise: a seat's session file is written at every turn and tool result, so its mtime is the seat's last activity. Evidence: delta's last write 04:29:39Z, theta's 04:41:05Z, sigma's 04:23:00Z, none after. The probe that tells idleness from "model working a long tool": a running child or a hold is derivable from disk (§ C), and a tool in flight with neither is the case the detector reports. If a seat is found writing nothing while a derived wait holds, the exclusion is wrong: stop with `PREMISE FALSIFIED`.

## What holds when built

1. `spend-pace status` prints, per class, `held now: yes|no` from `gateFor` (the gate's answer, not the episode's age). An unarmed pace prints `held now: none (unarmed: <why>)`.
2. `status` prints the measured use (`use: day x%, 5h x%, 7d x%`) and labels the class thresholds `held above`. No line pairs a threshold with the word `limit` alone.
3. The `episode:` line says `ongoing` or `ended` from the one episode-gap rule `touchEpisode` already uses.
4. When a held request's gate clears, the first process of that class to see it posts one line to `#peers`, once per episode and class.
5. Every wait carries a scope: `lane` or `item <label>`. A manual wait is added with exactly one of `blocks: "<item>"` and `lane: true`. A `kind: owner` wait cannot be lane-scoped.
6. An unset `continue` continues unless a `lane` wait is pending. Item waits are listed, never stop the checkpoint.
7. The kickoff for item waits says "start nothing that depends on it"; for lane waits "start nothing else".
8. A hold is a derived `hold` wait: present while the `subagent` class's gate is held, absent otherwise, never persisted. `wait_for` cannot record a `hold`.
9. The `[Killed via progress-timeout …]` marker says it is not a spend-pace hold and the work may be re-dispatched. `APPEND_ORCHESTRATE.md` says the same (§ Sign-off, item 3).
10. chatd mails the repo's integrator once per idle episode of each lane seat: no write to its session file for `IDLE_LANE_AFTER_MS`, no running child, no hold.

## Mechanism

### A. Hold signal (pi-config, `extensions/lib/spend-pace`)

- `status` calls `gateFor(pace, cls, now)` for each class in `CLASSES` and prints one line: `held now: subagent yes (day 5% of 4.0%), seat yes (...), owner no`. The reason text comes from the one function `holdReason(cls, gate)` extracted from `reason(t)` in `hold.ts` (stage 0), which the hold status line and notice already share. `use:` prints `pace.state.todayUse`, `usedRolling`, `usedWeekly`.
- `episodeOngoing(episode, now)` in `notice.ts` is the gap rule `touchEpisode` uses (`now - lastSeen <= EPISODE_GAP_MS`); `status` calls it. The `episode:` line keeps `last held Ns ago` and adds the state word.
- End notice. `awaitAdmission` gains `onClear(now)`, called once when the gate clears, before the release delay, and not when the signal aborts. The extension's `hold` calls `endEpisode(dir, cls, now)` (`notice.ts`): it publishes `episode/<n>.ended-<cls>` through `publishNew` (`files.ts`) and returns true for the one process that created it; that process calls `postNotice` with `holdEndNotice`. `latestEpisode` matches `^(\d+)\.json$`, so the marker files do not read as episodes. The text: `spend pace: <cls> requests are no longer held (episode #<n>, held <duration>). Held sessions resume over up to 10 minutes.`
- Why `#peers` and no mention. A top-level post without a mention pushes to no seat (`chat.md` § classify). That is intended: a push to every seat when a hold ends is the release herd the spread (owner 2026-12-08) prevents. Seats learn the end from `status` and from the derived wait clearing (§ B). The end notice informs the owner and the record.

### B. Waits (pi-config, `extensions/lib/waits.ts`, `extensions/checkpoint.ts`)

The wait store is the registry: no wait registry or question registry ties a wait to an item (`rg -i 'blocks|item|scope' extensions/lib/waits.ts` finds two comments about "scoping an answer" to a session, nothing about an item; `docs/design/checkpoint-waits.md` has no scope). Registry rows (tfd `TH167`, `PM1`) and work-order stems name items, so the item is a label the seat copies from its own registry, not a new id space. Extend `Wait`; add no second structure.

- `Wait.scope: { kind: "lane" } | { kind: "item"; item: string }`. `addManualWait` takes `scope` as a required field. The `wait_for` tool takes `blocks` (the item label) or `lane: true`, exactly one; neither, both, an empty label, and `kind: "owner"` with `lane` each throw. Why owner is never lane: `decisions/sessions/006` says an owner question suspends its item and nothing else.
- Derived sources return `DerivedWait = Omit<Wait, "scope">`. `pendingWaits` adds `scope: lane`. The `subagent-async` and `chat` sources then compile unchanged: no agent-chat edit. A running child and an unanswered `expectReply` stay lane waits (the owner ruled them lane-wide in 003 and this order does not reopen them).
- `WAIT_KINDS` gains `hold`. `MANUAL_KINDS = WAIT_KINDS` minus `hold` feeds `KIND_SCHEMA` and the manual snapshot validator, so a manual `hold` cannot be written or replayed. The schema and validator already derive from one list (`waits.ts:302`); the split keeps that.
- A snapshot written before this order has no `scope`. `manualWaits` reads it as `lane`, which is what 003 meant by a wait; the reading goes when `rg '"checkpoint-wait"'` over the live seats' session files shows none without `scope` (checked in stage 2's report, not an ongoing branch). A snapshot with a `scope` that is neither shape throws, naming the entry.
- `resolveContinuation` pends on lane waits only. `describePending` lists every wait; its outcome label for item-only waits is `continuing (blocked items: <labels>)`.
- `waitKickoff`: lane waits give `WAITING ON: …` and "Start nothing else. Answer what arrives." Item waits give `BLOCKED ITEM <label>: <kind> — <reason>` and "Start nothing that depends on a blocked item. Take the next unblocked item from your seat file and queue." One function, still the one site both callers use (`composeKickoff`, `before_agent_start`).
- Derived hold wait. `extensions/lib/spend-pace` exports `holdWaits(dir, now): DerivedWait[]`: one `hold` wait when `storedGate(dir, "subagent", now, peek)` is held, `since` the latest episode's `startedAt`, `reason` from `holdReason`. `extensions/spend-pace.ts` registers it as the source `spend-pace`; it collects only while the live session's model is `opencode-go`. The `subagent` class is the lowest threshold, so it is held whenever `seat` or `owner` is, and it is the class a seat's dispatch would meet. The wait clears itself when the gate says not held; nothing persists. delta's incident replays as: reload after 00:00Z, `status` shows `held now: none`, no wait, no `WAITING ON`.
- `checkpoint_fork` copies manual waits with their scope (`checkpoint.ts:1131`, `carried`).
- The five prose sites that tell a model to use `wait_for` (`checkpoint.ts:895,903,910,1024,1231`, `waits.ts:323`) gain one sentence from one constant (stage 0): name the item the wait blocks; use `lane` only when nothing can start; a hold is not recorded.

### C. Idle-lane detector (pi-config table, agent-chat pass)

Home: chatd, in agent-chat. It already runs timed passes (`diskWatch`, `asks.tick`, `presencePass`), already reads each seat's `sessionFile` through `statusOf` (online or not: the profile keeps `dev.pi.session_file` for a named seat), and already mails an integrator through `systemDm` (`asks.ts:534`, `integratorOf`). A pi seat's own extension cannot report a dead pi, and a Claude seat has no pass. pi-config cannot import agent-chat (`bin/sibling-couplings`). One home: `apps/chatd/idle-lanes.ts`.

Rejected: a systemd user timer plus script in pi-config (precedent `reaper.timer`). It would need chatd's `who` and `system_mail` from outside the daemon, a second route to the same data. Rejected: each lane seat nudging itself. A dead seat cannot, and a seat that misreads its state is the failure.

- Data. pi-config `extensions/lib/triage-seats.ts` gains `LANES: Readonly<Record<string, readonly string[]>>` beside `INTEGRATORS` (`tfd: ["delta", "sigma", "theta"]`, peer names per `decisions/sessions/005`) and `IDLE_LANE_AFTER_MS`. A test row asserts every `LANES` repo has an integrator (the two tables key by repo and must not drift).
- Derived waits off-process. `extensions/lib/derived-waits.ts` exports `diskDerivedWaits({ sessionId, dir, now })` = `inFlightWaits(sessionId)` (stage 0 extraction from the `subagent-async` source) plus `holdWaits`. Both extensions register the same functions. A row asserts every registered source id is either in `diskDerivedWaits` or in `IN_PROCESS_ONLY = ["chat"]`: a peer wait lives in the sending process (`checkpoint-waits.md` § Limits), so a seat awaiting a peer reply for hours reads as idle. That is a stuck lane too.
- The pass, every `IDLE_LANES_PASS_MS` (10 min, as `DISK_PASS_MS`): for each repo in `LANES`, for each seat, `statusOf` gives `session` and `sessionFile`. `stat` the file. Idle iff `now - mtime > IDLE_LANE_AFTER_MS` and `diskDerivedWaits` is empty. Cost per pass: one `stat` per lane seat; the registry read runs only for a seat past the threshold and not yet mailed for this mtime.
- Fail hard. A lane seat with no registration and no profile session, an unreadable file, or a repo in `LANES` with no integrator throws; the pass posts one `#ops` line naming it and retries next pass (as `logDiskFailures`). Nothing treats a missing file as "not idle".
- The mail, via `systemDm(integratorUser, text, txnId)`: `idle lane: <seat> (<repo>) has written nothing since <iso> (<n> h), is <online|offline>, has no running subagent and no spend-pace hold. Session: <file>. Read its seat file and the registry for unblocked work, then DM it.` An offline seat says `offline: its pi process is not registered`. That is the dead-seat report (§ Deferred debt).
- Once per idle episode. State in `@pi-system` account data `dev.pi.idle_lanes` (`{ "<seat>": <mtime mailed> }`), as the disk watch keeps `dev.pi.disk_alerts`, so a chatd restart does not repeat the mail. A write to the file changes the mtime and ends the episode. txnId `idle-lane-<seat>-<mtime>`.
- Limits, stated in the design doc: it cannot see a manual lane wait (a `wait_for` reads only the seat's own branch, and parsing session logs is rejected on cost, owner 2026-12-09 on the spend-why order); a lane parked entirely on owner questions gets one mail per episode; a lane seat is assumed to run on `opencode-go`, so the hold exclusion is right for it; an idle integrator is not reported.

### D. The kill rule

- `killedMarker` (`sleep-guard.ts:364`) is the one text for the four kill vias. The `progress-timeout` marker becomes `[Killed via progress-timeout — process terminated, work in this subagent is lost. Not a spend-pace hold: a held child is never killed, so re-dispatch it if the work is still wanted]`. The other three keep their text. The hand-run copy `test-progress-kill-timeout.cjs:193` (KEEP IN SYNC; `bin/test` does not run it) takes the same edit.
- `APPEND_ORCHESTRATE.md` § Subagents: the wording under § Sign-off, item 3. Owner-ruled text.
- `docs/design/spend-pace.md` § The hold states the three facts the seats misread: `status` answers `held now`, an end posts one notice, a killed child is not held.

## Preparatory refactor

Behaviour-preserving, behind characterization tests, one commit (stage 0). The same implementer does it, then the change.

1. **`storedGate(dir, cls, now, peek = false)` in `compose.ts`**: `gateFor(composePace(dir, now, storedAnchor(dir, now), peek), cls, now)`. Producers of "stored anchor to gate": `rg 'gateFor\(' extensions --glob '!tests'` finds 2 (`hold.ts:57`, `spend-pace.ts:280`); `rg 'composePace\(' extensions` finds 5 (`spend-pace.ts:117,144,280`, `lean.ts:132`, `cli.ts:80`). `spend-pace.ts:280` (cache-warm) calls `storedGate`. The new callers (`holdWaits`, `status`) would be the third and fourth copies. Pinned by `tests/spend-pace-hold.test.ts:596` (cache_warming_decision stops while held) and `tests/spend-pace-cli.test.ts` `S4 status`; both pass unchanged.
2. **`holdReason(cls, gate)` from `hold.ts` `reason(t)`**: `holdText`, `holdNotice` and the new end notice and wait reason all need `what`/`resumes`. Pinned by `tests/spend-pace-hold.test.ts` hold text and notice rows, unchanged.
3. **`inFlightWaits(sessionId)` from the `subagent-async` source's inline `collect`** (`index.ts:1115`), into `extensions/lib/subagent-state.ts` beside `listInFlightSubagents`. Pinned by `tests/checkpoint-waits.test.ts` "derived: subagent" (row 5) and `tests/subagent-wait-wake-e2e.test.ts`, unchanged.
4. **`WAIT_USE_HINT`**: the sentence `"A wait you are holding for is carried into that prompt; record it with \`wait_for\` when nothing else can see it."` is copied at `checkpoint.ts:903` and `:1024`; one constant in `waits.ts`, both sites use it. Pinned by the checkpoint tool-description rows in `tests/checkpoint-preamble.test.ts` if they assert it; else the stage adds a row asserting the two descriptions contain the constant.

Producer counts for the structure the change joins (run at the tip above; re-run at the landed tip):

| Claim | Command | Count |
|---|---|---|
| derived wait sources | `rg -c 'registerWaitSource\(' extensions ~/Developer/agent-chat/extensions ~/Developer/agent-chat/apps --glob '!tests'` | 2 call sites (`subagent-async`, `chat`) + the definition; 3 after stage 2 |
| `Wait` constructed | `rg 'source: "(manual\|derived)"' extensions ~/Developer/agent-chat/extensions` | 3 (`addManualWait`, `subagent-async`, `chat`) |
| kickoff text | `rg 'waitKickoff\(\|composeKickoff\(' extensions` | 1 text site (`waitKickoff`), 2 callers (`composeKickoff`, `before_agent_start`); `sendKickoff` has 2 callers in `checkpoint.ts` (`:758`, `:1141`) |
| hold notice posters | `rg 'postNotice\(' extensions` | 1 (`spend-pace.ts:164`) |
| `killedMarker` | `rg 'killedMarker' extensions` | 1 function, 1 hand-run copy |
| integrator table | `rg 'INTEGRATORS\|integratorOf\(' extensions ~/Developer/agent-chat/apps` | 1 table, 1 reader in agent-chat (`asks.ts:371,534`) |
| chatd timers | `rg -c setInterval ~/Developer/agent-chat/apps/chatd/daemon.ts` | 7 (one added) |

Cost of the always-on pass (tools budget): one `stat` per lane seat per 10 min. Measure wall time of a pass with 3 seats and report it; the registry read runs once per idle episode.

## Stages

One reviewable commit each; stage 0 is two commits if the tests need their own.

**Stage 0 (pi-config): preparatory refactor** (items 1-4). No behaviour change. Gate: the named tests pass unchanged.

**Stage 1 (pi-config): hold signal.** `status` lines, `episodeOngoing`, `onClear`, `endEpisode`, `holdEndNotice`; design doc § The hold, § Owner surface, § Open points (the last bullet, "`status` does not list the sessions held now", is replaced by the `held now` line, which answers for the gate, not for sessions).

**Stage 2 (pi-config): scoped waits and the derived hold wait.** § B. Also `decisions/checkpoint/003`: a superseded note citing the 2026-12-09 "Agree" (reading in § Sign-off); `docs/design/checkpoint-waits.md` (Kinds, the scope, § How a wait clears, the kickoff text); README `wait_for` line; a decision record `decisions/sessions/007-idle-lanes.md` (scope, the hold wait, the detector's home, the rejected alternatives).

**Stage 3 (pi-config): the kill rule.** `killedMarker` text and its copy; `APPEND_ORCHESTRATE.md` text; spend-pace.md. Waits on the sign-off.

**Stage 4 (pi-config): the detector's data.** `LANES`, `IDLE_LANE_AFTER_MS`, `derived-waits.ts`, the source-coverage row. Waits on Q1. Lands before stage 5.

**Stage 5 (agent-chat): the pass.** `apps/chatd/idle-lanes.ts`, wiring in `daemon.ts` (a `Deps` test seam for the pass interval and the clock, as `diskPassMs`), `docs/design/chat.md` § Idle lanes, `tests/chatd/idle-lanes.test.ts`. Waits on stage 4 pushed.

Landing order and suites. Stages 0-4 touch `waits.ts` and `triage-seats.ts`, which agent-chat imports (`agent-chat/extensions/chat/index.ts`, `apps/chatd/asks.ts`); each pi-config landing also runs agent-chat's full suite on its tip (`bin/test-with-agent-chat`; the command `bin/sibling-couplings` lists). Stage 5 pulls pi-config `main` first. Never push red.

## Acceptance rows

Each row: the revert that turns it red, run on that row alone. A row whose assertion holds either way pins nothing.

Stage 1 (`tests/spend-pace-cli.test.ts`, `tests/spend-pace-hold.test.ts`):

| Row | Mutation |
|---|---|
| `status` with use above the subagent threshold and below seat and owner prints `subagent yes, seat no, owner no` | print `yes` for every class when an episode exists |
| the incident replay: episode lastSeen 767 s old, day rolled, use 0 prints `held now: none` and `episode: … ended` | derive `held now` from the episode's age |
| `use:` shows 5h 1% and 7d 16% while the owner threshold line shows 97 and says `held above` | print the threshold in the `use` slot |
| unarmed pace prints `held now: none (unarmed: …)` | print `held now: no` with no cause |
| a held process whose gate clears posts one end line | drop `onClear` in `awaitAdmission` |
| two processes of one class clear at once: one post (subprocess race, as `spend-pace-hold.test.ts:672`) | post without `endEpisode`'s `publishNew` result |
| an aborted hold posts no end line | call `onClear` in a `finally` |
| a request never held posts none | call `onClear` outside the held branch |
| a second class clearing in the same episode posts its own line | key the marker by episode only |
| `latestEpisode` ignores `<n>.ended-<cls>` | loosen its regex to `^\d+` |

Stage 2 (`tests/checkpoint-waits.test.ts`):

| Row | Mutation |
|---|---|
| an item wait leaves an unset `continue` continuing; a lane wait stops it | `resolveContinuation` pends on every wait |
| the item kickoff says "start nothing that depends on"; the lane kickoff says "start nothing else" | one text for both |
| `wait_for` with neither `blocks` nor `lane`, with both, with an empty label, and `kind: owner` with `lane` each refuse | drop one check |
| a pre-order snapshot with no `scope` replays as `lane`; a bad `scope` throws naming the entry | replay it as an item, or as nothing pending |
| `hold` is refused by the tool schema and by a replayed snapshot | build `KIND_SCHEMA` and the validator from `WAIT_KINDS` |
| the hold wait is pending while `storedGate(subagent)` is held, gone after the day roll, and adds no entry to the branch | persist it with `addManualWait` |
| the delta replay: a session reopened after the hold cleared has no `WAITING ON` | register the hold as a manual wait |
| no hold wait for a session whose model is not `opencode-go` | drop the provider check |
| a fork carries an item wait with its item | copy the wait without `scope` (it then reads as lane) |
| `describePending` names item waits and the outcome `continuing (blocked items: …)` | list lane waits only |
| both `checkpoint` and `checkpoint_fork` descriptions contain `WAIT_USE_HINT` | inline the sentence at one site |

Stage 3 (`tests/subagent-async-kill.test.ts` or the kill-marker row there): the `progress-timeout` marker contains `Not a spend-pace hold`, and the other three marker texts are unchanged. Mutation: return the old marker.

Stage 4 (`tests/bug-triage.test.ts` neighbour): every `LANES` repo has an integrator (mutation: add a `LANES` repo with none); `diskDerivedWaits` returns a running child's wait for a session id and none for another (mutation: ignore `sessionId`); every registered wait source id is in `diskDerivedWaits` or `IN_PROCESS_ONLY` (mutation: register a fourth source).

Stage 5 (`tests/chatd/idle-lanes.test.ts`, fake clock and `statfs`-style seam for `stat`):

| Row | Mutation |
|---|---|
| a lane seat unwritten past the threshold with no child and no hold mails its repo's integrator once | send on every pass |
| a running child suppresses the mail | skip `diskDerivedWaits` |
| a held `subagent` class suppresses the mail | skip `holdWaits` |
| a write to the session file ends the episode; a later idle period mails again | key the state by seat only |
| a chatd restart (state in `dev.pi.idle_lanes`) does not repeat the mail | keep the state in memory |
| an offline seat mails with `offline: …` | skip seats with no registration |
| a seat with no session or an unreadable file posts one `#ops` line and no mail | treat it as not idle |
| a seat past the threshold by 1 ms mails; one under does not | `>=` against `>` swapped at the boundary |
| a repo in `LANES` with no integrator posts `#ops` and mails no one | fall back to another seat |

## Deferred debt

- **A dead-seat restarter.** The detector reports an offline lane seat (sigma's pi died with its pane at a bare `zsh`); it does not start one. A restarter starts a pi in tmux with a name and a resumed session: new surface, and a process the box starts on its own say-so (`APPEND_SYSTEM` § New public surface needs an ask). Carrier: Q2. If the owner says yes, a work order is written then; until it is, the integrator relays an offline report to the owner.
- **The seat that wakes only on mail (charlie).** The detector's mail is the wake. charlie's own idleness is not reported; carrier: none needed while the owner reads `#peers`, and recorded as a limit in the design doc, not debt.

## Sign-off (owner text and rulings this order changes)

1. **`IDLE_LANE_AFTER_MS`**: Q1.
2. **Decision 003 ruling 1, narrowed.** Today: "`continue` unset continues only when no wait is pending". After stage 2: only a `lane` wait stops it; an item wait names what not to start. Recorder's reading: the owner's 2026-12-09 "Agree" to "scope a wait to the item it blocks" covers this, and `sessions/006` (2026-12-01) already rules that an owner question suspends only its item. Stage 2 adds a superseded note to 003 citing both. A plan-added consequence: `kind: owner` cannot be lane-scoped.
3. **`APPEND_ORCHESTRATE.md` § Subagents, spend-pace hold bullet.** Draft, replacing the first bullet:

   > - Do not kill a held subagent, and do not re-dispatch it. A subagent is held only while `subagent_status` shows `Held by spend pace:`. One the harness killed (`[Killed via progress-timeout …]` after 429 retries, a timeout, a turn cap) ended: it is not held and not paused. Re-dispatch it when its work is still wanted; a dispatch made during a hold waits like any other request.
   > - Whether a hold is on comes from `spend-pace status` (`held now`), never from `last held … ago`. When it says no class is held, start the work. Do not record a hold as a wait: it is derived and clears itself.

   Why: delta read a progress-timeout kill as held work and read a 12-hour-old "last held" as a live hold. Owner-ruled text; nothing lands until the owner signs the wording.

## Owner questions

**Q1. How long idle before chatd tells the integrator?** No doc settles it (`rg -il 'idle' decisions docs/design` in pi-config and agent-chat finds the 3-day session finish, the chain idle timer and the checkout reaper; none is about a seat's turn activity). Options:
- **2 hours (recommended).** A lane that ended a turn and received nothing for 2 h has no running child and no hold; the incident was 22 h; a review or build wait is a running child and excluded.
- **1 hour.** Fewer lost hours; more mails for a lane parked on the owner.
- **6 hours.** Fewer mails; a quarter of a day lost before the integrator hears.
Blocks stages 4 and 5 only; the constant is one line and re-tunable without a new ruling.

**Q2. Should anything restart a dead lane seat?** Options:
- **No: report only (recommended).** The detector's mail names an offline seat; the integrator tells the owner, who restarts it. No process starts on its own say-so.
- **Yes: a restarter.** A systemd user unit or script starts `pi` in the seat's tmux pane with its name and session. New surface; needs the pane layout, the seat's resume command and a guard against restarting a seat the owner stopped on purpose. A separate work order, written on a yes.
Blocks nothing.

## Not in this order

- The stale-ctx crash and `reload-pi-seats` with a child in flight: pi-config#42 and its follow-up.
- Reaching a seat by room post when a hold ends: rejected (the herd).
- A hold gate for seats not on `opencode-go`.
