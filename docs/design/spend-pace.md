# Spend pace

Status: the extension records spend, shows the active plan's pace and holds requests per provider (`opencode-go`, `openai`) against each provider's own remaining-use reading. Decision: `decisions/external-tools/017-spend-pace-measurement.md`, `work-orders/WO-provider-spend-holds.md`.

Normative statements are marked **Rule**. Other text explains a rule.

## Metered plans

**Rule.** `METERED_PLANS` (`extensions/lib/spend-pace/config.ts`) is the one table of shared provider plans. A row names its pi model providers (empty for external harnesses), its usage-only auth provider when different (`openai` reads usage through `openai-codex` while model calls stay on `openai`), its table allowance for measurement, its `readingSource`, its `paceWindow` (`monthly` or `weekly`), its `requiredWindows`, its `maxAgeMs`, and whether it carries a pi footer row or participates in multi-provider sweeps. `planForProvider` is the one pi-provider lookup; a provider no row names is neither metered nor held.

**Rule.** The table holds four shared plans:

- `opencode-go`: provider `["opencode-go"]`, allowance 40/100/200 rolling/weekly/monthly, reading source `opencode-go` (`/zen/go/v1/usage`), pace window `monthly`, required `["rolling", "weekly", "monthly"]`, max age 5 min, footer row yes, `capErrors: []`.
- `openai`: provider `["openai"]`, usage auth `openai-codex`, reading source `openai-codex` (`GET https://chatgpt.com/backend-api/wham/usage`), pace window `weekly`, required `["weekly"]` (rolling 5h optional because `prolite` returns no secondary window), max age 30 min, footer row yes, `capErrors: [/subscription_sharing_usage_limit_exceeded/, /subscription_sharing_usage_unavailable/]`, `sweepLabel: "GPT"`. Actual model calls never route through `openai-codex` (owner 2026-12-22).
- `claude`: external (`providers: []`), reading source `claude-file` (`~/.cache/claude-code/rate-limits.json`), pace window `weekly`, required `["weekly"]` (a 5h-only statusline payload still arms the 5h rolling cap), max age 30 min, `capErrors: []`, `sweepLabel: "Claude"`.
- `gemini`: external (`providers: []`), reading source `agy-cli` (`agy usage --json`), pace window `weekly`, required `["weekly"]`, max age 30 min, `capErrors: []`, `sweepLabel: "Gemini"`.

`SWEEP_PLAN_NAMES` and `readSweepReadings` derive directly from `METERED_PLANS` (`sweepLabel !== undefined`) — one declaration, no separate list.

**Rule.** `agy`'s private 3P Claude quota (`3p-5h`, `3p-weekly` from `agy usage --json`) is stored apart under `plans/agy-3p` (`AGY_3P_STATE_NAME`) and is never placed in `METERED_PLANS`, `lean`, or `SWEEP_PLAN_NAMES`. It is displayed by `status` and `refresh` marked `agy-only` for `agy`'s own decorrelated reviews (owner 2026-12-22).

**Rule.** Each plan's anchor, history, fetch lock, day-open records and hold episodes live under `planStateDir(dir, plan)`: `opencode-go` keeps the root `$SPEND_PACE_DIR` for compatibility; every other plan lives under `$SPEND_PACE_DIR/plans/<plan>`. Lifts (`override.json`, `task-lifts.json`) and the ledger (`ledger/<UTC day>.jsonl`) live at `$SPEND_PACE_DIR`.

## Cost

**Rule.** The spend recorded is pi's `usage.cost.total`, for the providers a metered plan names, from four sources:

- each assistant message (`message_end`);
- each cache refresh, a `usage` entry of kind `cache_warm`, read from the session at the next `cache_warming_decision`, `agent_settled` or `session_shutdown`;
- each compaction that ran on the fleet seat. `compaction-model.ts` emits `FLEET_COMPACTION_EVENT` on `pi.events` with the usage after its summary succeeds. A compaction that fell back to the session's own model emits nothing;
- each branch summary (`session_tree`) whose session model belongs to a metered plan and that an extension did not make.

**Rule.** Every recorded row names the plan its spend belongs to. Other providers record nothing.

**Rule.** Every row names whom its spend was for: `seat`, `role` and `wo` (§ Ledger). The row is written with them; no session file or meta file is read later to fill them in.

pi's cost is a list-price estimate from the model table, not the provider's billed figure.

## Ledger

**Rule.** `$SPEND_PACE_DIR/ledger/<UTC day>.jsonl` is the only record of spend. `recordSpend` (`extensions/lib/spend-pace/ledger.ts`) is its only writer.

**Rule.** `$SPEND_PACE_DIR` unset is `~/.cache/spend-pace`. Set to empty or whitespace it is an error naming the variable, never an empty or cwd-relative directory. Any other value is used unchanged.

**Rule.** A row is one `O_APPEND` write of `\n<json>\n`, under 4 KB. A non-finite cost is rejected before any write.

**Rule.** The reader consumes through the last newline. A row still being written waits in the file until its newline lands.

The leading newline ends a crashed writer's fragment on its own line, so the fragment is counted as torn.

**Rule.** Rows older than 90 days are removed by `bin/scratch-sweep`, one day file at a time, by the file's mtime. `recordSpend` names each file by its rows' UTC day, so mtime follows name order; a day file restored or touched out of order can leave a hole after `firstDay()`, which calibration reads as $0.

`Ledger.firstDay()` is the UTC midnight of the oldest day file that remains, or `null` for an empty ledger.

**Rule.** A row is `{t, sid, cls, model, cost, kind, plan, seat, role, wo}`. `seat` and `role` are non-empty strings; `wo` is a work-order stem or `null`. `recordSpend` rejects a row without a `seat` or `role`, and a row whose `plan` is not a name in `METERED_PLANS`.

**Rule.** A row written before the table names no `plan`. It reads as an `opencode-go` row, the only plan that could have written it. A `plan` the table does not name is malformed; its dollars still count toward the sums. The reader has no other bucket for it.

- `seat` is the seat the spend was for. A top-level session's seat is its peer name (`piPeerName`, `extensions/lib/peer-name.ts`): `PI_PEER_NAME` as given, else the session name slugged, else `pi-<session id>`. A subagent's seat is `PI_SPEND_SEAT`, which its dispatcher sets at spawn to the dispatcher's own seat, so a chain of subagents ends at one seat. A headless run's seat is its job.
- `role` is the agent spec of a subagent (`PI_SPEND_ROLE`), the phase of a headless run, else the class (`seat` or `owner`) of a top-level session.
- `wo` is the work order a subagent declared, or inherited from its dispatcher (`PI_SPEND_WORK_ORDER`). It is `null` for a top-level session and for a subagent with none.

**Rule.** Two seats name a row whose attribution cannot be resolved. Each is written, never dropped:

- `unattributed:unstamped`: a subagent (`PI_SUBAGENT_DEPTH` 1 or more) with no `PI_SPEND_SEAT`. Its dispatcher sent no stamp, which happens when it runs code from before the stamp existed. Its `role` is `subagent` and `wo` is `null`.
- `unattributed:bad-name`: a top-level session whose name `piPeerName` rejects, because it slugs to nothing or runs past 64 characters. Its `role` is its class and `wo` is `null`.

A row with either seat reports its cause once per process. The report shows each as its own bucket (`docs/design/spend-pace.md` § Owner surface).

**Rule.** The attribution is read in one place, `extensions/lib/spend-attribution.ts`, and every row is written from it. Rows are not joined to session logs or metas afterwards, so the report reads the ledger alone.

## Readings and the anchor

**Rule.** Readings of the endpoint share one fetch per directory in a process. The footer and the extension are loaded as separate modules, so the shared state lives on `globalThis`. A reading up to 60 s old (`ANCHOR_REFRESH_MS`) is served from memory. A fetch in flight is awaited by every caller.

**Rule.** Across processes the fetch runs under `fetch.lock`, created exclusively with the holder's pid. The holder fetches, stores the anchor and removes the lock. A process that finds the lock polls for it, up to `LOCK_WAIT_POLLS` polls of `LOCK_POLL_MS`, and tries to take it at each poll. A process that takes the lock reads the stored anchor first and uses it if it is fresh, so a peer's reading is not fetched twice. A reader that gets no lock and no fresh anchor from a peer within the polls counts as a failed reading for that cycle.

**Rule.** A lock whose pid is dead is broken by the next process that tries it, a waiter included. A lock whose pid was never written is broken once it is `LOCK_UNWRITTEN_MS` (30 s) old. A live holder keeps the lock for as long as it fetches, which the fetch's own timeout bounds at about 5 s.

**Rule.** The fetch is one per cycle when it succeeds. A failed fetch may be retried by each waiter in turn: each takes the lock after the one before and finds no fresh anchor.

Explanation: N sessions on one box would otherwise each fetch every minute. A lock with a pid needs no clock and no daemon. A holder that is alive and hung past the polls costs the waiters one failed reading, and they stay unarmed for that cycle.

Known limit: a live process that reuses a dead holder's pid keeps the lock, because the pid check cannot tell it from the holder. Every other process then gets no reading, the stored anchor ages past `ANCHOR_MAX_AGE_MS` (5 min), and the gate fails open until the lock is removed. The cost is fail-open for as long as that process lives; an mtime ceiling on a live-pid lock would end it, and is not built.

**Rule.** A complete reading carrying every window in the plan's `requiredWindows` is stored as `anchor.json` and appended to `anchor-history.jsonl` under `planStateDir(dir, plan)`. A payload carrying a malformed window (rather than an absent one) is rejected whole rather than silently dropping a cap. For `claude`, non-peek reads of `rate-limits.json` persist newer readings to `plans/claude/` history so daily pace opens from pre-day history; `peek` reads (`status`, `lean`) write nothing.

**Rule.** No hook waits on a reading. Session start, settle and the 60 s tick start a refresh and do not await it. A failure is reported once for each episode of the same failure.

## Units, period use and allowance

**Rule.** The gate works in the provider's used percent, not in dollars (owner 2026-12-04). A window is 100 (`WINDOW_PERCENT`). The ledger measures and calibrates; the gate never reads it.

**Rule.** A window's use at `now` is the reading's percent while the window runs. Once `now` reaches the window's reset the reading predates it and the use is 0. An unused window without a reset instant (`agy` 0% remaining-fraction 1.0) reads 0%. For the plan's `paceWindow` (`monthly` for `opencode-go`, `weekly` for `openai`, `claude` and `gemini`), a reset means a new period, and the pace is unarmed (`reading predates the renewal`) until the next reading.

**Rule.** Every plan uses the same daily pace formula (`dayAllowance`) over its `paceWindow`: `L` is `periodDays(renewal)` (28–31) for `monthly` plans and `7` for `weekly` plans (owner 2026-12-23). The pace day starts at the period renewal's time of day (`paceDayStart`), and the day's opening record is written once per pace day and period under `planStateDir(dir, plan)/day-open/`. Today's use is the period percent now less the opening percent.

**Rule.** The day's allowance, in percent of the period, is:

```
d       = days left in the period, today included
L       = period length in days (28 to 31 for monthly, 7 for weekly)
R       = 100 - opening percent
even    = 100 * d / L
allowance = R/d                     if max(0, R - even) = 0
          = 100/L + (R - even)/7    otherwise
```

The even-pace term and the day term both divide by the same `L`. On 2026-12-04, with 52 used, d is 13 and L is 30, so R is 48, even is 43.3 and the allowance is 4.0.

The page reports whole percents, so today's use moves in steps of 1 and a fractional allowance gates on the next whole step. A day can overshoot its allowance by up to a point; the next days' allowances repay it, so the period stays on pace (owner 2026-12-08, `$JJofDjM1vqC7Pe3N_ajTgVn6599ARDUtJXn2kKwy4HY`: "Agree", to keeping this over holding at the last whole step under). The hold text says `(whole steps)` so a reading like `4% of 3.4%` reads as intended. A simulation of this rule against the alternatives is in `docs/investigations/spend-pace-rounding-2026-12.md`.

**Rule.** The shared state directory and the clock are arguments. Only `extensions/lib/spend-pace/index.ts` reads the environment or the home directory.

## Classes and admission

**Rule.** A request's class is `subagent` when `PI_SUBAGENT_DEPTH` is 1 or more. Otherwise it is `seat` when `PI_SPEND_SEAT` is set (a headless run, whatever its input). Otherwise it is `owner` when the input is typed at a TUI (`source` interactive and `ctx.mode` `tui`) or starts with `[owner, `, and `seat` otherwise. The input's class is set on input and held for the run. `agent_settled` resets it to `seat`. `classOf` (`extensions/lib/spend-attribution.ts`) is the one reader of this rule.

**Explanation.** pi's `PromptOptions.source` defaults to `"interactive"` for callers that omit it, and print mode (`pi -p`) omits it, so the source alone would promote a scripted run to `owner`. The input hook's context carries the run mode; the owner class requires the TUI mode. Owner chat mail is identified by its `[owner, ` prefix in any mode.

**Rule.** The class table is `CLASSES` in `config.ts`, and `limitsFor(class, allowance)` in `pace.ts` turns it into the three thresholds that `admit`, the hold's status text and `status` all read. A request is held when today's use passes `allowance × dayFactor`, or the rolling or weekly use passes 100 × `capFraction`.

| class | dayFactor | capFraction | releaseDelay |
| --- | --- | --- | --- |
| subagent | 1.0 | 0.80 | 60 s |
| seat | 1.25 | 0.90 | 15 s |
| owner | 1.5 | 0.97 | 0 |

**Rule.** An owner lift (`override.json`: `until`, `ownerEvent`, `at`) overrides every condition until `until`. `bin/spend-pace lift` writes it (§ Owner surface).

**Rule.** A task lift (`task-lifts.json`: work order to `until`, `ownerEvent`, `at`) overrides every condition for requests of that work order until its `until`. A request with no work order matches no task lift. `bin/spend-pace lift … --wo <work order>` writes it.

**Why.** A global lift releases every held session. A task lift releases only the work the owner named.

## The hold

**Rule.** The extension holds in `before_provider_request` for requests whose `ctx.model.provider` belongs to any plan in `METERED_PLANS` (`opencode-go`, `openai`), evaluating only that plan's stored anchor and state directory. Holding one provider never affects requests to any other provider (owner 2026-12-22). Compaction does not go through this hook and is not held: a session at its context limit that cannot compact is stuck. Rate, as distinct from budget, is logged and to be paced for every request, compaction included, by a fetch wrapper (`docs/design/model-proxy.md`).

**Rule.** The hook reads the plan's pace from `storedPlanAnchor` and never awaits the network. A missing or stale anchor starts a refresh beside the read. The refresh shares one fetch across processes per plan state directory (§ Readings and the anchor).

**Rule.** `gateFor(pace, class, wo, now)` is the one answer: not held, or held and why (`day`, `rolling`, `weekly`). `wo` is the request's work order, `null` for none. An unarmed pace is not held. Every hold status line, `#peers` notice, and mechanical hook refusal (`holdRefusalText`) names the held provider and includes `"this doesn't affect other providers"` (owner 2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`).

**Rule.** A hold is not a wait. A held request waits in the gate, and no `wait_for` record stands for it. `status` says whether a hold is on (`held now`).

**Rule.** A held request waits and re-evaluates every `HOLD_POLL_MS` (5 s). It waits on `ctx.signal`: a cancelled turn ends the hold at once and the request fails as aborted through the provider's own path. A held request completes no turn and records no spend.

**Rule.** When the hold ends the request waits the class's `releaseDelayMs` plus a uniform random part of `RELEASE_SPREAD_MS` (600 s), then goes. The owner class has no delay and no spread. A request that was never held has no delay.

**Why.** A day roll or a lift ends every hold at once. The spread keeps the held sessions from resuming together and meeting the provider's 429 burst (owner 2026-12-08).

**Settled.** A held session writes nothing while it is held, so a reader that measures a seat's idleness from its session file starts that clock at the later of its last write and `releaseSettledAt(episode)` (`notice.ts`): the episode's `lastSeen` plus `RELEASE_SPREAD_MS` plus the `seat` class's `releaseDelayMs`, taking the newest episode across every plan in `METERED_PLANS` (`latestEpisodeAcrossPlans`). It reads the episode, not the gate, so a stale anchor cannot hide an idle seat.

**Rule.** While held, the status key `spend-pace-hold` (`HOLD_STATUS_KEY`) reads `held (<plan> <class>): <what is over> · resumes ~<time> · <seconds held>s · this doesn't affect other providers · the owner replies "lift 6h" to the #peers notice; a session then runs: <bin/spend-pace> lift 6h --owner-event <the owner's event id>`. It changes on every tick, and it is cleared when the last held request of the process ends. The pace refresh writes its own key, `spend-pace`, and never this one.

**Rule.** The tick on `spend-pace-hold` is the heartbeat of a held subagent, and no other status is. The parent counts a `setStatus` RPC event with that key as child activity (`isSpendPaceHeartbeat`, `extensions/subagent-async/index.ts`): it restarts the 30 minute silence timer's clock and the 5 minute stalled-turn window. Without it a day-long hold would be killed at 30 minutes.

**Rule.** The parent shows the held text in `subagent_status` (as `Held by spend pace: …`) and logs the hold's start and clear in the live log, one line each, so a parent reads the child as paused and does not kill it.

Explanation: every session writes `spend-pace` every minute. Were that key a heartbeat, a hung subagent on any model would never be stall-noticed or silence-killed. Only the hold writes `spend-pace-hold`, and only while it waits.

**Rule.** `cache_warming_decision` answers `stop` while the process's class is held.

**Rule.** A fault in the gate (a corrupt state file, say) admits the request and is reported once, as an error notice, for each run of the same message. The refresh and the gate share that run: while either fails on one cause, neither repeats it.

### Hold notice

**Rule.** A hold episode is a run of held ticks across all processes on the directory, with no gap over `EPISODE_GAP_MS` (15 s). Each episode is a file `episode/<n>.json`. A held process touches the latest episode, or publishes `n + 1` when the latest is past the gap. The process that publishes posts one line to `#peers`.

**Rule.** The post is `pi.events.emit("chat:post", { to, text, done })`. The chat extension is to answer by calling `done()` (or `done(error)`). With no answer within `CHAT_POST_WAIT_MS` the hold goes on and an error notice says no chat extension took it. The listener is agent-chat 82f6c98, `extensions/chat/index.ts` chat:post: it posts through `chat_send`'s send, and calls `done()` when chatd accepts or `done(message)` when it refuses (`bin/sibling-couplings`).

**Rule.** The line names the class held, what is over its limit, when it resumes, the reply `lift 6h`, and the command a session runs on hearing it. The command's path is the `bin/spend-pace` of the checkout the extension loads from (`spendPaceBin`).

**Rule.** When a held request's gate clears, the process that publishes `episode/<n>.ended-<class>` first posts one end line: `spend pace: <plan> <class> requests are no longer held (episode #<n>, held <duration>). Held sessions resume over up to 10 minutes.` A later clear of that class in that episode posts nothing. A clear after an abort posts nothing. The end line is lost if the process dies between the marker and the post, or if the post fails; nothing retries it.

The end line carries no mention, so it wakes no seat: a release that every seat hears at once is the herd the spread prevents. A digest consumer must exclude it, or push it knowingly (`chat.md` § classify).

Explanation: the lift goes through a session because the owner is on chat and only a session can run the CLI. The CLI cannot check an event id, so it records it.

## Owner surface

**Rule.** `bin/spend-pace` runs the commands of `extensions/lib/spend-pace/cli.ts` over the same core as the gate.

- `status` is strictly read-only (`peek = true`). It prints the stored `opencode-go` anchor, windows, day, `held now`, thresholds, lean, lifts, episode and implied rates, followed by the stored readings, day pace and `held now` for `openai`, `claude`, `gemini`, and `agy-3p` (`agy-only`). A missing Claude file prints `claude: no reading`; an unparseable or malformed Claude file prints `claude: error (<file>: <error>)` and `lean: unknown (<file>: <error>)` (owner SL11, 2026-12-11).
- `refresh [plan]` refreshes stale anchors on demand (`opencode-go`, `openai`, `gemini`/`agy-3p`, `claude`) under each plan's shared `fetch.lock`, skipping plans whose anchor is still fresh (`<= ANCHOR_REFRESH_MS`).
- `lean` prints the lean in one line (§ Lean). It reads stored state only, exits 0, and prints `pace lean: unknown (<error>)` when it cannot compute.
- `lift <duration> --owner-event <event id> [--wo <work order>]` writes `override.json`, or with `--wo` the work order's task lift in `task-lifts.json`. A duration is whole minutes, hours or days: `30m`, `6h`, `1d`. The event id is required and starts with `$`: it is the owner's chat event that asked for the lift. No agent lifts on its own say-so, and a dispatcher's message is not the owner's.
- `restore [--wo <work order>]` removes the lift, or with `--wo` that work order's task lift.
- `report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]` prints the spend in a window as leaves (pace day, seat, work order, role) and buckets. Give both dates or neither; both days are included. The default window is the current pace day. `--json` prints the same numbers as one object.

**Rule.** `report` reads the ledger and the monthly renewal of `anchor.json`, nothing else. Its leaves and buckets must sum to the ledger's sum over the window (within 1e-9 dollars), or it exits 1. With no stored anchor it exits 1.

**Buckets.** Each parsed line lands in one place, decided in this order: a malformed line (numeric `t` and `cost`, other fields fail their shape) goes to `malformed`; a line with no `seat` key goes to `pre-attribution`; a line whose `seat` is `unattributed:unstamped` or `unattributed:bad-name` goes to that bucket; a subagent line with `wo: null` goes to `no work order declared`. Every other line is a leaf. A seat or owner line with `wo: null` is a leaf shown as `(the seat's own turns)`. Torn lines (not JSON, or no numeric `t` or `cost`) are counted apart and are outside the sums.

**Sids.** Each bucket lists its distinct sids, in the text and in `--json`. A malformed line with no string `sid` is counted as `(no sid) ×N` in its bucket's list.

A lift ends at its `until`: the gate compares it, and the file may stay. A lift and a task lift are at most `MAX_LIFT_MS` (7d). A longer duration is refused before anything is written, so no lift disables the gate for good.

**Rule.** `status` writes nothing. It evaluates with `composePace(…, peek = true)`: a day's opening that is not on record is computed and not stored, and only the gate's evaluation stores it.

## Lean

**Rule.** `leanOf` (`extensions/lib/spend-pace/lean.ts`) is pure: it takes the pi pace and the Claude reading and returns `lean` (`claude`, `even` or `pi`), `opusAllowed`, and `why` with its numbers. `leanNow` gathers the two inputs from stored state only: `storedAnchor` with `composePace(…, peek)`, and the statusline's file. It makes no network call.

**Rule.** The ratios compare each plan's use with the share of its period gone:

- pi: `share = todayUse / allowance`, `piRatio = share / max(dayElapsed, 0.05)`, where `dayElapsed` is the fraction of the pace day gone. An allowance of 0 gives `piRatio = ∞`.
- Claude: `weekUse = seven_day.used_percentage / 100`, `claudeRatio = weekUse / max(weekElapsed, 0.05)`, where `weekElapsed` is the fraction of `resets_at − 7d … resets_at` gone.

**Rule.** The lean is the first of these that holds, with `BAND = 0.15` and the 5-hour stop at 80 (`config.ts`):

1. No Claude reading, or one older than 30 min, or one with no 7-day window, or whose 7-day reset has passed: `even`.
2. pi unarmed: `even`.
3. Claude 5-hour at or over 80%: `pi`.
4. `claudeRatio ≥ 1 + BAND`: `pi`.
5. `claudeRatio ≤ piRatio − BAND` and `claudeRatio < 1`: `claude`.
6. Otherwise `even`.

**Rule.** `opusAllowed` holds iff `claudeRatio < 1` and the Claude 5-hour use is under 80. It does not depend on the pi pace. A 5-hour window whose reset has passed, or one absent from the file, is no 5-hour reading.

**Rule.** While Claude's 5-hour use is at or over `LEAN_FIVE_HOUR_STOP` (80%), `leanLine` appends `; claude workers paused` (decision `settings/010`, owner 2026-12-07) so there is no interim loss of the worker stop before mechanical Claude hooks are wired (`WO-provider-spend-holds.md` Q1). Without a usable Claude reading the lean is `even` and Opus `off`; a malformed Claude file throws naming the file (`SL11`), so `leanLine` prints `pace lean: unknown (<file>: <error>)`.

**Explanation.** The lean lets Claude seats weigh the two plans: a Claude plan over its even pace sends work to pi, and pi over its pace sends work to Claude (owner 2026-12-05, $hYO-2LqCXGiXsJ0LM8qIkkt0uaYdIxDrsZkxnCCSAU4). The Opus gate is the owner's ruling of the same date ($9q2NVQGbbFbPfHRirXev8emxDYwmaCd6qnvVF2EVWqc: Opus only while Claude's weekly use is under its even pace). Model choice stays per task; the lean does not downgrade a task to a smaller Claude model (owner 2026-12-05, $Tb2HVUKKbApMgy2N9c3OmaBPJQ94bSL5t-KZ1Epx3Kw).

**Rule.** Claude Code seats route by the line (`~/.claude/CLAUDE.md` § Route by the pace lean, decision `settings/010`). With `opus off`, work that needs Opus goes to a pi seat, never to a smaller Claude model. Lean `claude` keeps more work on Claude workers after a deeper spike; lean `pi` sends pinned work to pi seats. The lean does not start or suggest the Fable sweep; § Sweep due does.

Superseded in part (owner 2026-12-09, thread `$LHTqnvQ65UI_M1OJG1bLpODLTtGCtTTKDfPkmpozZP4`, decision `settings/012`): the 2026-12-05 suggestion that a seat make the owner run the sweep after a lean-pi stretch (`$x93J8RKtfPMFX96_aTEqTJfnCLLn5hUN51S0vFZlLIE`) is replaced by the due line.

## Sweep due

**Scope.** These rules govern Fable sweep admission across all shared sweep providers (`SWEEP_PLAN_NAMES`: `openai`, `claude`, `gemini` — never `agy-3p`). The [daily sweep](../../work-orders/WO-drop-claude-workarounds.md#sweep-boundary-planning-not-dispatchable) uses the same landing range and progress facts, not provider admission. Its launcher is a plan, not a running timer.

The Fable sweep is tfd's deep review of the code pi landed. It is due by landing count and starts when any shared sweep provider's gate is open. `extensions/lib/spend-pace/sweep-due.ts` is the one implementation of these rules; it reads no file and takes `now` as an argument.

**Rule (multi-provider gate).** `multiProviderSweepGateOf` (`sweep-due.ts`) evaluates `planSweepGateOf` across `SWEEP_PLAN_NAMES` (`openai`, `claude`, `gemini` — derived from `METERED_PLANS[*].sweepLabel`, never `agy-3p`). The sweep gate opens when any provider in that list is open, listing open providers most-weekly-quota-left first. When none is open and at least one is closed, the gate is closed with the earliest `opensAt` across closed providers. It is `unreadable` only when every sweep provider is unreadable. Single-provider `gateOf(reading, now)` remains the Claude specialization of `planSweepGateOf`.

**Rule (due).** A repo's sweep is due when its `unreviewed` count is at least `SWEEP_DUE_LANDINGS` (40). The count is tfd's `fable_sweep.py --count`.

**Rule (verdict).** The count answers map to verdicts:

- `none` is `no-sweep`.
- `reviewed` is `not-due`, as is any count below 40.
- `invalid` is `unknown`.
- A count of `kind` other than these four throws.

**Rule (progress).** A started record counts for a due verdict when its `marker` equals the count's `marker`. A matching record is `inProgress` while its `at` is less than `SWEEP_HEARTBEAT_MAX_MS` (6 h) before `now`, and `abandoned` from then on. A record whose marker differs is `none`.

**Rule (per-provider gate).** `planSweepGateOf(label, reading, now, maxAgeMs)` opens a single sweep provider when all three hold:

- its 5-hour use (if present) is under `LEAN_FIVE_HOUR_STOP` (80%) and its 7-day ratio is under 1 (`opusAllowedOf`, § Lean);
- its 7-day ratio is at most `SWEEP_PACE_MAX` (0.85);
- at least `SWEEP_WEEK_LEFT_MIN` (30) percent of its 7-day quota is left.

The gate reads each provider's anchor through `weeklyPlanSide`. An unusable reading makes that provider's gate `unreadable`.

**Rule (opensAt).** `planOpensAtOf(reading)` is the earliest ms at which a provider's gate opens if no more use is recorded. It reads the reading's own windows at any age. With `resetsMs = weekly.resetsAtMs`, `weekStartMs = resetsMs - WEEK`, and `u = weekly.percent / 100`:

- `paceAt = weekStartMs + WEEK * (u / 0.85)`, or `weekStartMs` when `u / 0.85` is at most `LEAN_ELAPSED_FLOOR`;
- `floorAt = weekStartMs` when 100 minus the used percent is at least 30, else `resetsMs`;
- `weekAt = min(max(paceAt, floorAt), resetsMs)`;
- `fiveAt = rolling.resetsAtMs` when the 5-hour use is at least `LEAN_FIVE_HOUR_STOP`, else 0; `fiveAt` is not capped at `resetsMs`;
- `opensAt = ceil(max(weekAt, fiveAt))`.

A reading with no 7-day window has no `opensAt`. `opensAtOf` is the Claude-reading wrapper around `planOpensAtOf`.

**Rule (reset).** An `opensAt` at or after `resetsMs` is reached on a fresh reading, not the old one. The old reading is `unreadable` from its reset. A fresh reading with the next window is open when its ratio and floor hold.

**Rule (line).** `sweepDueLine` gives one line per verdict and gate state, and no line for `no-sweep` and `not-due`:

- `unknown`: `sweep due: unknown (<why>)`.
- `due`, in progress: `sweep in progress since <iso>: start no second sweep.`
- `due`, otherwise: the count, then the gate's state. Open: the go-ahead text. Closed: the reason and `earliest open <iso>`, with `Start no sweep.` Unreadable: the reason, with `Start no sweep until the line reads open.`
- `due`, abandoned: the line adds `The sweep last reported <iso> and is treated as abandoned.`

**Explanation.** A landing count bounds the unreviewed work that piles up. The gate keeps a sweep from spending the Claude allowance the seats need, and reads the same reading as the lean, so "Opus allowed" means one thing in both. The due line is the owner's go-ahead (owner 2026-12-09, decision `settings/012`). The 30% floor counts quota left, not time left (`docs/reviews/spend-and-lanes.md` SL7). Its value is revisited after the first sweep (registry row `sweep-floor-review`). The 6 h heartbeat limit is a bookkeeping default, not an owner ruling. The hook and the integrator's wake, which consume these verdicts, are specified in `agent-chat:work-orders/WO-sweep-due.md`.

## Unarmed

**Rule.** Each plan's gate reads its stored anchor (`planStateDir(dir, plan)`). It is armed when the anchor is at most the plan's `maxAgeMs` old (`ANCHOR_MAX_AGE_MS` 5 min for `opencode-go`, `LEAN_READING_MAX_AGE_MS` 30 min for `openai`, `claude` and `gemini`) and its `paceWindow` has not reset (or, for a 5h-only Claude statusline payload, its 5-hour window is present). Otherwise it is unarmed, with a cause: `never fetched`, `no reading within <N> min`, or `reading predates the renewal`. An unarmed gate holds nothing.

**Rule.** The refresh path reads in this order, and the first matching line decides:

1. No auth credential for an HTTP-fetched plan (`opencode-go`, `openai-codex`): unarmed, `no API key`.
2. The stored anchor is at most 60 s old (`ANCHOR_REFRESH_MS`): armed with it. No fetch.
3. The reading is complete (`requiredWindows`): armed with it, and stored.
4. The stored anchor is at most the plan's `maxAgeMs` old: armed with it.
5. The reading is partial: unarmed, `incomplete reading`.
6. Otherwise the stored anchor's own cause.

**Rule.** The status line shows `pace: unarmed (<cause>)` for an unarmed refresh, and a notice is shown once per episode of one cause.

**Rule.** The footer's metered rows (`opencode-go`, `openai`) share one cached reader (`cachedFooterSnapshot`):

- a stored anchor at most 60 s old: its row, with no fetch;
- no API key (and no active `openai` cap): no row;
- otherwise the latest reading's row. A partial reading shows the windows it has. A failed reading keeps the last row (or shows `7d:cap` while a recorded `openai` cap is active).

Explanation: the owner chose fail-open over a hold on an outage (owner O3, 2026-12-04). The provider's own caps still apply. The footer keeps showing what the endpoint reported, as it did before the gate existed. The gate does not need the key: it reads the anchor a peer stored.

## Calibration and provider caps

`impliedRates` (`calibrate.ts`) pairs consecutive `opencode-go` readings in one window period. It takes the ledger's spend between them over the window's percent change, in dollars per percent. The plan's dollars per percent is its table allowance over 100 (`planDollarsPerPercent`); a window the plan states no allowance for is an error naming the plan and the window. These dollar figures are for measurement only.

The former `openai` list-price dollar estimate and `bin/spend-pace calibrate` command were retired once the Codex usage reading went live (owner 2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`).

**Rule (provider cap detection).** When a metered assistant turn ends with an error matching any pattern in `plan.capErrors` (on `openai`: `subscription_sharing_usage_limit_exceeded` and `subscription_sharing_usage_unavailable`, SL14/SL17), `spend-recorder.ts` records a cap timestamp in `$SPEND_PACE_DIR/cap/<plan>.json` (`recordCap`). While active (within 7 days and not superseded by a newer anchor showing `< 100%` or a window reset), `openai`'s footer renders `7d:cap` in the error colour and `status` prints `openai cap: since <iso>`.

**Rule.** The dollars paired with a Go reading are the `opencode-go` plan's ledger rows (`planDollars`); another plan's rows are not Go spend.

Pairs across a window reset, and pairs with no percent rise, are skipped. A pair that starts before `firstDay()` is skipped too: its days are swept, so its ledger spend would read as $0.

`spend-pace status` prints it from `anchor-history.jsonl` and the ledger. With no ledger day file it prints `implied: no ledger rows` and computes no rate. Otherwise it also prints `implied skipped:`, the number of reading pairs that start before `firstDay()`.

## Open points

- A compaction that falls back to the session's own model is not recorded. Compaction normally runs on the fleet seat.
- Pi's default summary can split a turn into two calls, and only one of them carries usage. A compaction recorded from that path can cost less than it did. The `session_compact` entry carries no provider, which is why the fleet path emits its own event.
- A branch summary made by an extension is not recorded, since its model is unknown here.
- A cache-warm entry is recorded at the next scan, one turn after its refresh.
- Spend before the first logged day is not in any local ledger. The endpoint's percent carries it, so the armed pace does not depend on it.
- `status` does not list the sessions held now: the episode file says only when a hold was last seen.
