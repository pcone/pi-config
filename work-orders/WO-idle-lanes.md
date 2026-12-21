# WO: idle lanes

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan**, 2026-12-09, against pi-config `ce04686` and agent-chat `fb71687`. Line numbers are at those tips; call sites are also named by role. Reworked 2026-12-09 after plan review (REJECT_AND_REWORK, targeted). Stages 0, 1 and 4 wait on nothing. Stage 2 waits on the owner's answer to sign-off item 2. Stage 3's item 3 is signed (owner 2026-12-11, SL6). Stage 5 waits on Q1. Q2 blocks nothing.

## Idle alarm replan (2026-12-21)

The owner superseded stage 5's spend exclusion after it landed. Pause the two-hour clock for the lane's model set even when no request is in flight. The threshold and report-only action stay. See [sessions/007](../decisions/sessions/007-idle-lanes.md) and agent-chat `docs/design/chat.md` § Idle lanes. The stage list below records the original plan; stage 6 retains its separate follow-ups.

**Producer census.** At pi-config `e1dd0fe` and agent-chat `1255cfa`, `rg -n 'touchEpisode\(|endEpisode\(|releaseSettledAt\(|persistAnchor\(|writeLift\(|clearLift\(' extensions ../agent-chat-mira/apps --glob '*.ts'` finds one caller each for the held-request tick, end marker, idle settle and anchor persistence, and one CLI caller each for lift and clear. The held-request callbacks cannot see a hold without a request. Anchor history records readings, not admission intervals; overwritten lifts cannot be replayed from it. `LANES` lists seat names, not model sets. The Go gate evaluates request classes; the Claude status snapshot and GPT cap do not produce hold intervals.

**Reworked stages, not ready for dispatch.**

1. Plan the authority for a lane's model set and for its hold transitions. Use the admission policy as the source, not a second set of thresholds in chatd. Resolve the relationship to model routing, the request classes for the lane's models, release spread, and the start of reliable history before assigning implementation. Do not treat a cap, stale observation or a missing record as a hold.
2. Give the idle feeder the elapsed quiet time outside the applicable hold intervals. Preserve time already accrued before a hold and do not double-count overlapping pauses. Verify with the injected nudge clock: idle before a hold, a hold without requests that begins and ends between scans, unrelated model holds, restarts, threshold boundary, and no repeat mail for an already reported idle episode. Contrast both the old episode reset and a check that only suppresses mail while the gate is held.

## Rulings carried

- **Goal** (owner 2026-12-09, `$BDidE5N-7Ea3xjS97iuSrI7fDmuVpHv80mdgqGLvS4U`: "Agree", to the proposal to plan these fixes as one pi-config/agent-chat work order). The proposal: hold signal, item-scoped waits, an idle-lane detector, and the kill rule.
- **An owner question blocks only the work that needs its answer** (owner 2026-12-01, `decisions/sessions/006`). The recorder's reading there: "in parallel" covers the session's own other items.
- **A pending wait is session state; mail does not clear a manual wait** (owner 2026-11-02, `decisions/checkpoint/003` rulings 1 and 2). Ruling 1 reads "`continue` unset continues only when no wait is pending". Stage 2 narrows it, and only after the owner rules (§ Sign-off, item 2): "Agree" to the proposal does not cover the narrowing.
- **A hold is a pause, not a fault** (owner 2026-12-05, `APPEND_ORCHESTRATE.md` § Subagents). The release spread exists so the held sessions do not resume together (owner 2026-12-08, `docs/design/spend-pace.md` § The hold).

Out of scope, owned by tools triage (pi-config#42 and its follow-up): the stale-ctx crash in `subagent-async` (`index.ts:1058` `liveSessionCtx()` tests "some session is live", not "the session that armed me"), and `bin/reload-pi-seats` reloading a seat with a child in flight (`reload.ts:16` consults the pane's `Working` rule, not the derived subagent wait). This order does not plan, touch or depend on either.

## The gap, at the tip

Probes: `~/Developer/notes/idle-lanes-2026-12-08/findings.txt`. The tfd pi lanes sat idle about 22 h, 2026-12-08 04:40Z to 2026-12-09 03:20Z. Four independent causes:

1. **No "held now" answer.** `spend-pace status` prints `episode: #10 began …, last held 16097s ago` (`extensions/lib/spend-pace/cli.ts:125`). Hold #10's last tick was 23:59:58Z; the day rolled at 00:00Z and no episode #11 exists. delta read "last held Ns ago" as still held. It also read `limit owner: … 5h 97%, 7d 97%` (`cli.ts:100`) as use; those are the owner class's thresholds. `status` prints today's use but never the 5 h or 7 d use (`cli.ts:95`). A hold's end posts nothing.
2. **A manual wait nothing clears.** delta recorded `wait_for kind=other "spend-pace hold #10 to lift"`. The reload kickoff then said "Answer what arrives and start nothing else" (`extensions/lib/waits.ts:272`) and delta stopped. theta recorded a lane-wide `wait_for kind=owner` on TH167, TH168 and PM1 though its next item (WO-2026-589, in its seat file) was unblocked. `Wait` has no item (`waits.ts:42-51`), and a lane-era kickoff has no line telling a seat to clear a wait that has already happened.
3. **Nothing detects an idle lane.** charlie, the tfd integrator, is a Claude Code seat that wakes only on mail (`agent-chat:docs/design/chat.md:391` "A watch is one-shot"). `rg -i 'idle|stall|nudge'` over `agent-chat/extensions/chat` and `apps/chatd` finds a chain idle timer, a delivery gate and the model-error mail, and no seat idle check.
4. **A kill read as a hold.** delta treated a subagent killed by `progress-timeout` after 3/3 429 retries as "held work — do not re-dispatch" (`APPEND_ORCHESTRATE.md:64`). A held child is never killed: its hold tick is its heartbeat (`docs/design/spend-pace.md` § The hold).

Premise and probe. Premise: a seat's session file is written at every turn and tool result, so its mtime is the seat's last activity. Evidence: delta's last write 04:29:39Z, theta's 04:41:05Z, sigma's 04:23:00Z, none after. The probe that tells idleness from "model working a long tool": a running child is derivable from disk and a hold's window from the episode files (§ C), and a tool in flight with neither is the case the detector reports. If a seat is found writing nothing while a child runs or inside a hold's release window, and the detector mails it, the exclusion is wrong: stop with `PREMISE FALSIFIED`.

## What holds when built

1. `spend-pace status` prints, per class, `held now: yes|no` from `gateFor` (the gate's answer, not the episode's age). An unarmed pace prints `held now: none (unarmed: <why>)`.
2. `status` prints the measured use (`use: day x%, 5h x%, 7d x%`) and labels the class thresholds `held above`. No line pairs a threshold with the word `limit` alone.
3. The `episode:` line says `ongoing` or `ended` from the one episode-gap rule `touchEpisode` already uses.
4. When a held request's gate clears, the first process of that class to see it posts one line to `#peers`, once per episode and class.
5. Every wait carries a scope, `lane` or `item <label>`, and the kind decides which are allowed, in one table (`WAIT_SCOPES`): `owner` item only; `restart` and `subagent` lane only; `peer` and `other` either. A manual wait is added with exactly one of `blocks: "<item>"` and `lane: true`. Derived waits and snapshots written before this order take the kind's `unscoped` scope from the same table.
6. An unset `continue` continues unless a `lane` wait is pending. Item waits are listed, never stop the checkpoint.
7. The kickoff for item waits says "start nothing that depends on it"; for lane waits "start nothing else". A kickoff that names a manual wait also tells the seat to clear it if what it waited for has happened; one with only derived waits does not.
8. A hold is never a wait. Held requests wait in the gate; `held now` in `status` says whether one is on. The rule text says a hold is not recorded as a wait.
9. The `[Killed via progress-timeout …]` marker says it is not a spend-pace hold and the work may be re-dispatched. `APPEND_ORCHESTRATE.md` says the same (§ Sign-off, item 3).
10. chatd mails the repo's integrator once per idle episode of each lane seat: `IDLE_LANE_AFTER_MS` has passed since the later of its last session-file write and the end of the last hold's release window, and no child runs.

## Mechanism

### A. Hold signal (pi-config, `extensions/lib/spend-pace`)

- `status` calls `gateFor(pace, cls, now)` for each class in `CLASSES` and prints one line: `held now: subagent yes (day 5% of 4.0%), seat yes (...), owner no`. The reason text comes from the one function `holdReason(cls, gate)` extracted from `reason(t)` in `hold.ts` (stage 0), which the hold status line and notice already share. `use:` prints `pace.state.todayUse`, `usedRolling`, `usedWeekly`. `status` already composes `pace` with `peek = true`, so it calls `gateFor(pace, cls, now)` on that value and writes nothing. A stored anchor older than 5 min is unarmed, so a stale anchor prints `held now: none (unarmed: …)`. That fails open exactly as the gate does (owner O3, 2026-12-04), which is the right answer for the question "would a request wait now".
- `episodeOngoing(episode, now)` in `notice.ts` is the gap rule `touchEpisode` uses (`now - lastSeen <= EPISODE_GAP_MS`); `status` calls it. The `episode:` line keeps `last held Ns ago` and adds the state word.
- End notice. `awaitAdmission` gains `onClear(now)`, called once when the gate clears, before the release delay, and not when the signal aborts. The extension's `hold` calls `endEpisode(dir, cls, now)` (`notice.ts`): it publishes `episode/<n>.ended-<cls>` through `publishNew` (`files.ts`) and returns true for the one process that created it; that process calls `postNotice` with `holdEndNotice`. `latestEpisode` matches `^(\d+)\.json$`, so the marker files do not read as episodes. The text: `spend pace: <cls> requests are no longer held (episode #<n>, held <duration>). Held sessions resume over up to 10 minutes.`
- Why `#peers` and no mention. A top-level post without a mention pushes to no seat (`chat.md` § classify). That is intended: a push to every seat when a hold ends is the release herd the spread (owner 2026-12-08) prevents. Seats learn the end from `status`. The end notice informs the owner and the record. It is safe only while nothing consumes `digest`: the `#peers` puppets sit at "all messages", and arm 11 of `classify` returns `digest` with no consumer (`chat.md:127`, "S4's digests do"). A digest consumer must exclude this notice, or push it knowingly; the design doc states that.

### B. Waits (pi-config, `extensions/lib/waits.ts`, `extensions/checkpoint.ts`)

The wait store is the registry: no wait registry or question registry ties a wait to an item (`rg -i 'blocks|item|scope' extensions/lib/waits.ts` finds two comments about "scoping an answer" to a session, nothing about an item; `docs/design/checkpoint-waits.md` has no scope). Registry rows (tfd `TH167`, `PM1`) and work-order stems name items, so the item is a label the seat copies from its own registry, not a new id space. Extend `Wait`; add no second structure.

- `Wait.scope: { kind: "lane" } | { kind: "item"; item: string }`, and one table in `waits.ts`:

  ```
  WAIT_SCOPES: Record<WaitKind, { allowed: readonly ("lane" | "item")[]; unscoped: "lane" | "item" }>
  owner:   allowed [item]        unscoped item
  restart: allowed [lane]        unscoped lane
  subagent: allowed [lane]       unscoped lane
  peer:    allowed [lane, item]  unscoped lane
  other:   allowed [lane, item]  unscoped lane
  ```

  A `Record<WaitKind, …>` cannot omit a kind. The table is the one answer to "may this kind be lane-wide": `addManualWait` rejects a scope its kind does not allow, the snapshot validator (`isWait`) rejects the same on replay, and the tool carries no scope rule of its own. `owner` is item only because `decisions/sessions/006` says an owner question suspends its item and nothing else. `restart` is lane only because a restart changes the whole session. A running child and an unanswered `expectReply` stay lane waits (003 made them gate the session; this order does not reopen them): both are `unscoped: lane` kinds, and `pendingWaits` stamps every derived wait with its kind's `unscoped` scope. Sign-off item 2 lists these as plan-added.
- The `wait_for` tool takes `blocks` (the item label) or `lane: true`, exactly one; the tool turns them into a `scope` and `addManualWait` validates it against the table. Neither, both and an empty label throw there.
- Derived sources return `DerivedWait = Omit<Wait, "scope">`, so the `subagent-async` and `chat` sources compile unchanged: no agent-chat edit for waits.
- A snapshot written before this order has no `scope`. `manualWaits` takes the kind's `unscoped` scope from the table; an `item` scope takes the wait's own `reason` as its label, the only label it carried. That is a table lookup the design gives a meaning to (003's waits gated the session; `owner` waits are item-only by 006), not a fallback. A snapshot whose `scope` is present and not allowed for its kind throws, naming the entry. theta's persisted lane-wide `owner` wait therefore replays without throwing and becomes an item wait on its reason: its checkpoint continues.
- `resolveContinuation` pends on lane waits only. `describePending` lists every wait; its outcome label for item-only waits is `continuing (blocked items: <labels>)`.
- `waitKickoff`: lane waits give `WAITING ON: …`, "Start nothing else. Answer what arrives." and the existing sentence "A manual wait clears only through wait_for({ clear: true }); a derived wait clears when its source ends." (`waits.ts:272-273`, unchanged). When at least one pending wait is manual, the kickoff adds "If what you waited for has already happened, clear the wait with wait_for({ clear: true }) and carry on."; with derived waits only it does not (a derived wait clears itself, and the line would invite clearing what cannot be cleared). That line is stage 1, not stage 2: it narrows nothing in 003. Item waits give `BLOCKED ITEM <label>: <kind> — <reason>` and "Start nothing that depends on a blocked item. Take the next unblocked item from your seat file and queue." One function, still the one site both callers use (`composeKickoff`, `before_agent_start`).
- No derived hold wait. Rejected: a `spend-pace` source that reports a `hold` wait while the gate is held. `kickoffPending` is snapshotted at `session_start` (`waits.ts:376-385`) and injected at the first agent start, so a reload during a hold would re-park the seat after the hold ended: the incident again. It also adds nothing: a held dispatch already waits in the gate (`awaitAdmission`), and `held now` answers the question. A seat that records a hold as a manual wait has the lane kickoff's "clear the wait if it has happened" line, and the rule text (§ Sign-off, item 3) says not to.
- `checkpoint_fork` copies manual waits with their scope (`checkpoint.ts:1131`, `carried`).
- The six prose sites that tell a model to use `wait_for` (`checkpoint.ts:895,903,910,1024,1231`, `waits.ts:323`) gain sentences from the one constant. Stage 0 moves only the two copies of the sentence (§ Preparatory refactor item 3); the other four sites take the constant in the stage that first adds a sentence to it. Stage 1 adds "a hold is not a wait: held requests wait in the gate, and `spend-pace status` says whether one is on". Stage 2 adds "name the item the wait blocks; use `lane` only when nothing can start".

### C. Idle-lane detector (pi-config table, agent-chat pass)

Home: chatd, in agent-chat. It already runs timed passes (`diskWatch`, `asks.tick`, `presencePass`), already reads each seat's `sessionFile` through `statusOf` (online or not: the profile keeps `dev.pi.session_file` for a named seat), and already mails an integrator through `systemDm` (`asks.ts:534`, `integratorOf`). A pi seat's own extension cannot report a dead pi, and a Claude seat has no pass. pi-config cannot import agent-chat (`bin/sibling-couplings`). One home for the shape, `apps/chatd/integrator-nudge.ts`: the 10-minute timer, the `#ops` failure line, the once-only state and `systemDm` to the repo's integrator. The idle-lane detector, `apps/chatd/idle-lanes.ts`, is its first feeder. `WO-sweep-due` (agent-chat `wo/sweep-due`, stage 5) also mails an integrator from a 10-minute pass; two copies of that shape is the parallel mechanism this order must not add. Its detector becomes the module's second feeder.

Rejected: a systemd user timer plus script in pi-config (precedent `reaper.timer`). It would need chatd's `who` and `system_mail` from outside the daemon, a second route to the same data. Rejected: each lane seat nudging itself. A dead seat cannot, and a seat that misreads its state is the failure.

- Data. pi-config `extensions/lib/triage-seats.ts` gains `LANES: Readonly<Record<string, readonly string[]>>` beside `INTEGRATORS` (`tfd: ["delta", "sigma", "theta"]`, peer names per `decisions/sessions/005`) and `IDLE_LANE_AFTER_MS`. A test row asserts every `LANES` repo has an integrator (the two tables key by repo and must not drift).
- Derived waits off-process. Two layers, so `waits.ts` imports no feature code (its registry exists so nothing there imports across features, `waits.ts:153`).
  - `waits.ts` declares the ids: `DECLARED_DERIVED = { "subagent-async": { inProcess: false }, chat: { inProcess: true } }`, and nothing else about a source. It exports `registerWaitSource(source)`, the plain registration (agent-chat's `registerWaitSource({ id: "chat", collect })` call is unchanged), which throws unless the id is declared `inProcess: true`. It exports `registerDiskSource(source)`, which throws unless the id is declared `inProcess: false`. A call tells a table registration from a plain one by which function it is, and each function rejects the other's ids, so a disk id cannot register plain and an undeclared id cannot register at all.
  - `extensions/lib/derived-waits.ts` binds the collectors: `DISK_COLLECTORS: Record<DiskSourceId, collect>` with `DiskSourceId` the declared ids whose flag is `false` (a mapped type, so a declared disk id with no collector does not compile; a row asserts the same at run time). `{ "subagent-async": inFlightWaits }` is the only entry; `inFlightWaits` is the stage 0 extraction. `registerTableSource(id)` calls `registerDiskSource({ id, collect: DISK_COLLECTORS[id] })`; `subagent-async` registers through it. `diskDerivedWaits({ sessionId })` calls every `DISK_COLLECTORS` entry.
  - The `chat` source stays in agent-chat, because its state is the sending process's `awaitingReply` map (`checkpoint-waits.md` § Limits) and a closure cannot be read from chatd. A fourth source is declared in `DECLARED_DERIVED` or fails at registration; a disk source also needs a collector to compile. The test rows map an id to its declaration.
  - A derived wait whose kind's `unscoped` scope is `item` and that carries no reason to label it throws in `pendingWaits` (the label is the reason, § B); none of the current sources emits one. A seat awaiting a peer reply for hours reads as idle to the detector; that is a stuck lane too.
- The feeder, run by the module's pass every `INTEGRATOR_NUDGE_PASS_MS` (10 min, as `DISK_PASS_MS`): for each repo in `LANES`, for each seat, `statusOf` gives `session` and `sessionFile`. `stat` the file. The idle clock starts at `max(mtime, releaseSettledAt(latestEpisode))`, where `releaseSettledAt` is the latest episode's `lastSeen + RELEASE_SPREAD_MS + CLASSES.seat.releaseDelayMs` (`notice.ts`, stage 4; the lane seats are `seat` class). Idle iff `now - start > IDLE_LANE_AFTER_MS` and `diskDerivedWaits` is empty. A hold writes nothing to a seat's session file: while it runs the episode's `lastSeen` is current, and for up to the spread plus the delay after it ends the held request has not yet gone, so the seat has not yet written. Measured from the file alone, a hold that just ended would read as hours of idleness and mail the integrator on the morning the hold clears. The detector reads episodes, not the gate: no anchor is read, so a stale anchor (fail-open) cannot hide an idle seat, and a dead seat is reported whatever the anchor says. An episode held for the `subagent` class alone delays a mail by at most the settle window; accepted. Cost per pass: one `stat` per lane seat plus one `readdir` and one small read of the episode directory; the registry read runs only for a seat past the threshold and not yet mailed for this clock start.
- Fail hard. A lane seat with no registration and no profile session, an unreadable file, an unreadable episode directory, or a repo in `LANES` with no integrator (or an integrator `resolvePeer` cannot find) throws; the feeder throws and the module posts one `#ops` line naming the detector and the seat, and retries next pass (as `logDiskFailures`). Nothing treats a missing file as "not idle".
- The module sends each item a feeder returns, `{ repo, key, stamp, text }`, to `core.resolvePeer(integratorOf(repo))`'s user through `systemDm(user, text, txnId)` (`INTEGRATORS` holds peer names, not user ids). The idle feeder's `key` is the seat, its `stamp` the idle clock start, and its `text` is `idle lane: <seat> (<repo>) has written nothing since <iso> (<n> h), is <online|offline>, has no running subagent and no hold in the last <spread> window. Session: <file>. Read its seat file and the registry for unblocked work, then DM it.` An offline seat says `offline: its pi process is not registered`. That is the dead-seat report (§ Deferred debt). The module owns the send, the resolve and the failure line; a feeder owns only its detection and its text.
- Once per episode, by one mechanism for every feeder. The module's state is `@pi-system` account data `dev.pi.integrator_nudges`, `{ "<detector id>": { "<key>": <stamp sent> } }` (the shape `dev.pi.idle_lanes` would have had, generalised and keyed per detector), as the disk watch keeps `dev.pi.disk_alerts`, so a chatd restart does not repeat a mail. An item whose stored stamp equals its stamp is skipped. The state is written only after `systemDm` has succeeded, so a failed send is retried by the next pass. For the idle feeder a write to the file, or a later hold, moves the stamp and ends the episode. txnId `nudge-<detector id>-<key>-<stamp>`. Each pass a feeder also reports its live keys, and the module drops that detector's stored keys not among them, so the state holds only open episodes; a quiet feeder reports an empty list and its state empties.
- Limits, stated in the design doc: it cannot see a manual lane wait (a `wait_for` reads only the seat's own branch, and parsing session logs is rejected on cost: recorder's reading of the owner's cost objection on the spend-why order, 2026-12-09, `$duTgQ08ZVvx1F7FVlNTayezXWKv-uuuHlX_jIK6W558`: "E.g. our abandoned session log stuff got really expensive to parse"; the owner named the cost, not a rule); a lane parked entirely on owner questions gets one mail per episode; a lane seat is assumed to run on `opencode-go`, so the episode exclusion is right for it; an idle integrator is not reported.

### D. The kill rule

- `killedMarker` (`sleep-guard.ts:364`) is the one text for the four kill vias. The `progress-timeout` marker becomes `[Killed via progress-timeout — process terminated, work in this subagent is lost. Not a spend-pace hold: a held child is never killed, so re-dispatch it if the work is still wanted]`. The other three keep their text. The hand-run copy `test-progress-kill-timeout.cjs:193` (KEEP IN SYNC; `bin/test` does not run it) takes the same edit. Intended test changes, named so no one reads them as tests bent to pass: the exact-text pins of the old marker at `tests/subagent-async-kill.test.ts:249` (`PROGRESS_MARKER`, used at `:731`), `tests/subagent-sleep-guard.test.ts:54` (used at `:190`) and `tests/subagent-abnormal-stop.test.ts:331` take the new text. `tests/spend-pace-heartbeat.test.ts:68` matches the prefix `[Killed via progress-timeout` and is unchanged; so are the turn-limit, turn-cap and `subagent_kill` pins.
- `APPEND_ORCHESTRATE.md` § Subagents: the wording under § Sign-off, item 3. Owner-ruled text.
- `docs/design/spend-pace.md` § The hold states the three facts the seats misread: `status` answers `held now`, an end posts one notice, a killed child is not held. It also says a hold is not a wait.

## Preparatory refactor

Behaviour-preserving, behind characterization tests, one commit (stage 0). The same implementer does it, then the change.

1. **`holdReason(cls, gate)` from `hold.ts` `reason(t)`**: `holdText` and `holdNotice` need `what`/`resumes`, and the end notice and the `held now` line would be the third and fourth copies. Pinned by `tests/spend-pace-hold.test.ts` hold text and notice rows, unchanged.
2. **`inFlightWaits(sessionId)` from the `subagent-async` source's inline `collect`** (`index.ts:1115`), into `extensions/lib/subagent-state.ts` beside `listInFlightSubagents`. Stage 4 builds the source table on it; the detector would otherwise be a second copy of that `collect`. Pinned by `tests/checkpoint-waits.test.ts` "derived: subagent" (row 5) and `tests/subagent-wait-wake-e2e.test.ts`, unchanged.
3. **`WAIT_USE_HINT`**: the sentence `"A wait you are holding for is carried into that prompt; record it with \`wait_for\` when nothing else can see it."` is copied at `checkpoint.ts:903` and `:1024`; one constant in `waits.ts`, both sites use it. Pinned by the checkpoint tool-description rows in `tests/checkpoint-preamble.test.ts` if they assert it; else the stage adds a row asserting the two descriptions contain the constant.

No `storedGate` helper: `status` composes `pace` once and calls `gateFor` on it, the cache-warm site (`spend-pace.ts:280`) is the one other stored-anchor-to-gate path, and the detector reads episodes, so a helper would have one caller. `rg 'gateFor\(' extensions --glob '!tests'` finds 3 lines (the definition at `compose.ts:81`, `hold.ts:57`, `spend-pace.ts:280`), 4 after stage 1 (`status`, once per class).

Structure trend. `extensions/checkpoint.ts` has one open growth strike (2026-11-04, carrier WO-2026-076, `docs/investigations/structure-trend.md`). Stages 0 and 2 touch it. Each appends a growth snapshot there, re-measured at the landed tip (`wc -l extensions/checkpoint.ts` before and after). The edits are prose through one constant, so the delta is zero or negative; a positive delta is the flagged landing that closes the area, and the stage stops with `REFACTOR FIRST` and does not land.

Producer counts for the structure the change joins (run at the tip above; re-run at the landed tip):

| Claim | Command | Count |
|---|---|---|
| derived wait sources | `rg -c 'registerWaitSource\(' extensions ~/Developer/agent-chat/extensions ~/Developer/agent-chat/apps --glob '!tests'` | 2 call sites (`subagent-async`, `chat`) + the definition now. After stage 4 still 2 registering call sites (`chat` through `registerWaitSource`, `subagent-async` through `registerTableSource`), and the definitions `registerWaitSource`, `registerDiskSource`, `registerTableSource` |
| `Wait` constructed | `rg 'source: "(manual\|derived)"( as const)?,' extensions ~/Developer/agent-chat/extensions` | 3 constructions (`addManualWait`, `subagent-async`, `chat`); the type declaration `source: "manual" \| "derived";` does not match |
| kickoff text | `rg 'waitKickoff\(\|composeKickoff\(' extensions` | 1 text site (`waitKickoff`), 2 callers (`composeKickoff`, `before_agent_start`); `sendKickoff` has 2 callers in `checkpoint.ts` (`:758`, `:1141`) |
| hold notice posters | `rg 'postNotice\(' extensions` | 1 (`spend-pace.ts:164`) |
| `killedMarker` | `rg 'killedMarker' extensions` | 1 function, 1 hand-run copy |
| integrator table | `rg 'INTEGRATORS\|integratorOf\(' extensions ~/Developer/agent-chat/apps` | 1 table, 1 reader in agent-chat (`asks.ts:371,534`) |
| chatd timers | `rg 'setInterval\(' ~/Developer/agent-chat/apps/chatd/daemon.ts` | 6 real timers (`:205,207,212,213,214,215`; `:118` is a type), 7 after stage 5: the one nudge timer, added by whichever of this order and `WO-sweep-due` lands first, and not added again by the second |

Cost of the always-on pass (tools budget): one `stat` per lane seat and one episode-directory read per 10 min. Measure wall time of a pass with 3 seats and report it; the registry read runs once per idle episode.

## Stages

One reviewable commit each; stage 0 is two commits if the tests need their own.

**Stage 0 (pi-config): preparatory refactor** (items 1-3, and the `checkpoint.ts` structure-trend snapshot). No behaviour change. Gate: the named tests pass unchanged.

**Stage 1 (pi-config): hold signal.** `status` lines, `episodeOngoing`, `onClear`, `endEpisode`, `holdEndNotice`; design doc § The hold, § Owner surface. The § Open points bullet "`status` does not list the sessions held now" stays: `held now` answers per class, not per session. The spend-pace doc also states that a hold is not a wait. Also, because delta's fix must not wait on the scope ruling: the manual-only "clear the wait" kickoff line and the "a hold is not a wait" sentence in `WAIT_USE_HINT`, with their rows (the kickoff change is `waitKickoff` only; 003 is untouched).

**Stage 2 (pi-config): scoped waits.** § B. Sign-off item 2 is signed (owner 2026-12-09, SL5). Also `decisions/checkpoint/003`: a superseded note citing that answer (not the "Agree"); `docs/design/checkpoint-waits.md` (Kinds, the scope table, § How a wait clears, the kickoff text); README `wait_for` line; the item/lane sentence in `WAIT_USE_HINT`; `inFlightWaits`' return type becomes `DerivedWait[]`, and stage 2 edits `derived-waits.ts` (if stage 4 has landed) to match; a decision record `decisions/sessions/007-idle-lanes.md` (scope, the rejected derived hold wait, the detector's home and rejected alternatives); the `checkpoint.ts` structure-trend snapshot.

**Stage 3 (pi-config): the kill rule.** `killedMarker` text, its copy and the three named test pins; `APPEND_ORCHESTRATE.md` text. Sign-off item 3 is signed (owner 2026-12-11, SL6).

**Stage 4 (pi-config): the detector's data.** `LANES` beside `INTEGRATORS`; `releaseSettledAt` in `notice.ts`; `DECLARED_DERIVED`, `registerWaitSource`'s check and `registerDiskSource` in `waits.ts`; `derived-waits.ts` (`DISK_COLLECTORS`, `registerTableSource`, `diskDerivedWaits`), with `subagent-async` registering through it. Waits on nothing, and does not depend on stage 2: `inFlightWaits` returns the pre-scope `Wait[]` until stage 2 changes it. Lands before stage 5.

**Stage 5 (agent-chat): the nudge module and the idle feeder.** Landed 2026-12-11 as agent-chat `edecf49`, after sweep-due extracted the module; SL13 moved to stage 6. `apps/chatd/integrator-nudge.ts` (timer, `#ops` failure line, once-only state `dev.pi.integrator_nudges`, resolve and `systemDm`; a feeder registers `{ id, run(now) }` returning `{ items: { repo, key, stamp, text }[], live: string[] }`); `apps/chatd/idle-lanes.ts` (the feeder, with `IDLE_LANE_AFTER_MS`, whose value waits on Q1); wiring in `daemon.ts` (a `Deps` test seam for the pass interval, the clock and the spend-pace directory, as `diskPassMs`); `docs/design/chat.md` § Integrator nudges and § Idle lanes; `tests/chatd/integrator-nudge.test.ts`, `tests/chatd/idle-lanes.test.ts`. Waits on stage 4 pushed and on Q1. Order against `WO-sweep-due`: if sweep-due lands first, its stage 5 carries the extraction of `integrator-nudge.ts` and this stage rebases onto it, adding only the idle feeder (and the `dev.pi.integrator_nudges` state it already uses); if this stage lands first, sweep-due's stage 5 adds its detector to this module and adds no timer, no state key and no send of its own. Whichever lands second re-runs the other's feeder rows against the shared module.

**Stage 6: follow-ups in pi-config (SL11, SL12) and across pi-config and agent-chat (SL13).**
- SL11: `readClaudeLimits` (`extensions/lib/spend-pace/lean.ts`) throws, naming the file and the error, when the file exists but does not parse or has no numeric `at`. The lean, `bin/spend-pace status` and agent-chat's sweep-due line print `unknown (<file>: <error>)`; a missing file stays no reading. The row in `tests/spend-pace-cli.test.ts` that pins the old reading splits into a missing-file row and an error row.
- SL13 (carried from stage 5, which landed as agent-chat `edecf49` without it): chatd has no pid for a named pi seat. The chat extension sends `hello.pid` only for scripted and subagent sessions (`agent-chat:extensions/chat/index.ts:181`), and `Registration` keeps only `claudePid`. Stage 6 sends the pid for every pi session, keeps it on the registration with a start token for liveness, and passes it to `diskDerivedWaits`, which adopts children whose `ownerPid` matches. The KNOWN GAP row in `tests/checkpoint-waits.test.ts` flips. Until then a child started before a session switch can cause one false idle mail.
- SL12: the start line and the `ended-<cls>` marker are keyed by the held run, not the episode, so a re-hold within `EPISODE_GAP_MS` posts its own "are held" and end lines. A new row holds, clears and re-holds within 15 s and asserts two pairs.

**SL13 (owner 2026-12-10):** the disk wait source also adopts a child whose `ownerPid` is the seat's pi process id, as the seat's own source does (`decideRecoveryAdoption`), so a child started before a session switch counts. The KNOWN GAP row in `tests/checkpoint-waits.test.ts` flips to a row requiring it. If the process is gone or is not that seat's pi process, its pid adopts nothing.

Landing order and suites. Stages 0-4 touch `waits.ts`, `triage-seats.ts` and `spend-pace/notice.ts`, which agent-chat imports (`agent-chat/extensions/chat/index.ts`, `apps/chatd/asks.ts`, the lean hook); each pi-config landing also runs agent-chat's full suite on its tip (`bin/test-with-agent-chat`; the command `bin/sibling-couplings` lists). Stage 5 pulls pi-config `main` first. Never push red.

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
| a kickoff naming a manual wait contains the "clear the wait" line (`tests/checkpoint-waits.test.ts`); one naming only a derived wait (a running child) does not, and still carries the manual/derived sentence | render the line for every wait |
| the `checkpoint` and `checkpoint_fork` descriptions and the `wait_for` description contain "a hold is not a wait" | add it at one site only |

Stage 2 (`tests/checkpoint-waits.test.ts`):

| Row | Mutation |
|---|---|
| an item wait leaves an unset `continue` continuing; a lane wait stops it | `resolveContinuation` pends on every wait |
| the item kickoff says "start nothing that depends on"; the lane kickoff says "start nothing else" | one text for both |
| `wait_for` with neither `blocks` nor `lane`, with both, and with an empty label each refuse | drop one check |
| `kind: owner` with `lane` and `kind: restart` with an item each refuse; `peer` and `other` accept both | read the scope rule from the tool instead of `WAIT_SCOPES`, or loosen one row |
| every `WAIT_KINDS` entry has a `WAIT_SCOPES` row, and `unscoped` is within `allowed` | add a kind with no row; set `owner.unscoped` to `lane` |
| a replayed snapshot with a scope its kind does not allow throws naming the entry | skip the table check in `isWait` |
| theta's snapshot (a lane-era `owner` wait with no `scope`) replays without throwing as an item wait labelled by its reason, and an unset `continue` continues | reject a missing `scope`, or read it as `lane` |
| a snapshot `other` wait with no `scope` replays as `lane` and still stops | read every missing scope as `item` |
| derived waits from `subagent` and `peer` sources arrive as `lane` | stamp derived waits `item` |
| a fork carries an item wait with its item | copy the wait without `scope` (it then takes the kind's `unscoped`) |
| `describePending` names item waits and the outcome `continuing (blocked items: …)` | list lane waits only |
| both `checkpoint` and `checkpoint_fork` descriptions contain `WAIT_USE_HINT` | inline the sentence at one site |

Stage 3 (the three named pins, rewritten to the new text): the `progress-timeout` marker contains `Not a spend-pace hold`, and the turn-limit, turn-cap and `subagent_kill` marker texts are unchanged. Mutation: return the old marker (the three pins go red); change the turn-cap text (its pin goes red).

Stage 4 (`tests/bug-triage.test.ts` neighbour, `tests/checkpoint-waits.test.ts`, `tests/spend-pace-hold.test.ts`):

| Row | Mutation |
|---|---|
| every `LANES` repo has an integrator | add a `LANES` repo with none |
| `diskDerivedWaits` returns a running child's wait for its session id and none for another | ignore `sessionId` |
| `registerWaitSource` throws for an undeclared id and for `subagent-async`; `registerDiskSource` throws for `chat` and for an undeclared id; `chat` registers through `registerWaitSource` as before; a derived wait of an item-scoped kind with an empty reason throws | drop either check, or make the two functions one |
| `DISK_COLLECTORS` has a key for every declared id with `inProcess: false` and no other | declare a disk id with no collector |
| `diskDerivedWaits` covers every table entry with a `collect` and skips `inProcess` ones | hard-code the list |
| `releaseSettledAt` is `lastSeen + RELEASE_SPREAD_MS + CLASSES.seat.releaseDelayMs` for a fixed episode | omit the delay |

Stage 5 (`tests/chatd/integrator-nudge.test.ts` for the shared rows, `tests/chatd/idle-lanes.test.ts` for the idle feeder; fake clock, seams for `stat`, the episode directory and the send):

| Row | Mutation |
|---|---|
| a lane seat unwritten past the threshold with no child and no episode mails its repo's integrator once | send on every pass |
| a running child suppresses the mail | skip `diskDerivedWaits` |
| a hold that ended 5 minutes ago (episode `lastSeen` 5 min old, file unwritten for 12 h) does not mail; the same episode 3 h old does, once | measure from the file's mtime alone |
| an ongoing episode (`lastSeen` now) suppresses the mail | ignore the episode directory |
| a write to the session file ends the episode; a later idle period mails again | key the state by seat only |
| a chatd restart (state in `dev.pi.integrator_nudges`) does not repeat the mail | keep the state in memory |
| a failed `systemDm` leaves the state unwritten and the next pass mails | write the state before the send |
| two feeders (the idle feeder and a stub with its own id) run in one pass on one timer and one state store: one `dev.pi.integrator_nudges` read and write per pass, both entries present under their detector ids, and the second feeder's entry survives the first's write (`tests/chatd/integrator-nudge.test.ts`) | keep the state per detector file, or per feeder read-modify-write of its own key, so the second write drops the first's entry |
| two feeders with the same `key` do not suppress each other | key the once-only state by `key` alone, not by detector id and key |
| a key no longer in the feeder's `live` list is dropped from `dev.pi.integrator_nudges` at the next pass; another detector's keys are kept | skip the prune |
| one feeder throwing posts one `#ops` line naming it, and the other feeder's mails still go | let one throw end the pass |
| the mail goes to the user `resolvePeer` returns for `integratorOf(repo)`; an integrator `resolvePeer` cannot find posts one `#ops` line and mails no one | pass the peer name as a user id |
| an offline seat mails with `offline: …` | skip seats with no registration |
| a seat with no session, an unreadable file or an unreadable episode directory posts one `#ops` line and no mail | treat it as not idle |
| a seat past the threshold by 1 ms mails; one under does not | `>=` against `>` swapped at the boundary |
| a repo in `LANES` with no integrator posts `#ops` and mails no one | fall back to another seat |

## Deferred debt

- **A dead-seat restarter.** The detector reports an offline lane seat (sigma's pi died with its pane at a bare `zsh`); it does not start one. A restarter starts a pi in tmux with a name and a resumed session: new surface, and a process the box starts on its own say-so (`APPEND_SYSTEM` § New public surface needs an ask). Carrier: Q2. If the owner says yes, a work order is written then; until it is, the integrator relays an offline report to the owner.
- **The seat that wakes only on mail (charlie).** The detector's mail is the wake. charlie's own idleness is not reported; carrier: none needed while the owner reads `#peers`, and recorded as a limit in the design doc, not debt.

## Sign-off (owner text and rulings this order changes)

1. **`IDLE_LANE_AFTER_MS`**: Q1.
2. **Whole-lane stops** (signed by the owner 2026-12-09: "(A) Accept the proposed ruling (recommended).", `#owner-asks`, `$M4RSd6qCrN5ioA8bOM7p4T51K4hB8npeE-kd0Lgb5tU`; registry row SL5). Ruling: "a seat stops its whole lane only for a wait marked lane-wide; a wait on your answer can never be lane-wide". It narrows decision 003 ruling 1 ("`continue` unset continues only when no wait is pending"; owner 2026-11-02): after stage 2 only a lane wait stops it. `sessions/006` (2026-12-01) already rules that an owner question suspends only its item, but it does not rule on `continue`, and "Agree" (2026-12-09) approved the plan's shape, not this narrowing; so 003 is not touched until the owner answers. Plan-added parts that ride on the same answer: a running child and an unanswered `expectReply` stay lane-scoped; `restart` waits are lane only; `peer` and `other` waits may be either; a pre-order `owner` wait replays as an item wait labelled by its reason. If the owner declines, stage 2 does not land and the kickoff-wording fix ("start nothing that depends on it") has no scope to stand on.
3. **`APPEND_ORCHESTRATE.md` § Subagents, spend-pace hold bullet** (signed by the owner 2026-12-11: "(A) Sign the drafted wording (recommended).", `#owner-asks`, `$h3BGf5fYxOA4ZADWvw3xl_aOUqTMmYMjU9L8AmcFnHk`; registry row SL6). Replaces the first bullet:

   > - Do not kill a held subagent, and do not re-dispatch it. A subagent is held only while `subagent_status` shows `Held by spend pace:`. One the harness killed (`[Killed via progress-timeout …]` after 429 retries, a timeout, a turn cap) ended: it is not held and not paused. Re-dispatch it when its work is still wanted; a dispatch made during a hold waits like any other request.
   > - Whether a hold is on comes from `spend-pace status` (`held now`), never from `last held … ago`. When it says no class is held, start the work. Do not record a hold as a wait: held requests wait in the gate, and a wait you record yourself is yours to clear.

   Why: delta read a progress-timeout kill as held work and read a 12-hour-old "last held" as a live hold. Owner-ruled text: land it verbatim.

## Owner questions

**Q1. How long idle before chatd tells the integrator?** No doc settles it (`rg -il 'idle' decisions docs/design` in pi-config and agent-chat finds the 3-day session finish, the chain idle timer and the checkout reaper; none is about a seat's turn activity). Options:
- **2 hours (recommended).** A lane that ended a turn and received nothing for 2 h has no running child and no hold in the last 10 minutes; the incident was 22 h; a review or build wait is a running child and excluded.
- **1 hour.** Fewer lost hours; more mails for a lane parked on the owner.
- **6 hours.** Fewer mails; a quarter of a day lost before the integrator hears.
**Answered 2026-12-09 (owner): 2 hours**, "2 hours (recommended)." (`#owner-asks`, `$G4-Say5pSru0FZjX5sLALgyq7OUEbY4O6PnegXKW6vU`; registry row SL3). `IDLE_LANE_AFTER_MS` is 2 h. The constant is re-tunable without a new ruling.

**Q2. Should anything restart a dead lane seat?** Options:
- **No: report only (recommended).** The detector's mail names an offline seat; the integrator tells the owner, who restarts it. No process starts on its own say-so.
- **Yes: a restarter.** A systemd user unit or script starts `pi` in the seat's tmux pane with its name and session. New surface; needs the pane layout, the seat's resume command and a guard against restarting a seat the owner stopped on purpose. A separate work order, written on a yes.
Blocks nothing.

## Not in this order

- The stale-ctx crash and `reload-pi-seats` with a child in flight: pi-config#42 and its follow-up.
- Reaching a seat by room post when a hold ends: rejected (the herd).
- A hold gate for seats not on `opencode-go`.
- A derived `hold` wait: rejected (§ B).
