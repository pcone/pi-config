# WO: spend, and why

Slug-only until dispatch (`rules/work-order-numbering.md`). Landed (2026-12-10): stages 0, 1, 2, 3, 4 (pi-config `9947846`) and 5 (agent-chat `8c9b454`); stage 2b is unblocked (SL10 answered 2026-12-10). Status: **plan**, reworked 2026-12-09 after plan review, against pi-config `6ead08d` and agent-chat `main`. Line numbers are at those tips; call sites are also named by role. Q1 is answered (A, owner 2026-12-09, registry row SL1); Q2 is answered (D, owner 2026-12-09, registry row SL2); stages 0, 3, 4 and 5 wait on neither.

## Rulings carried

- **Goal** (owner 2026-12-09, `$136d6N9KC9HmK5hAbl2Kx_xAZyplMGE5Yb6dNbmxseM`): "Yeah if we can enhance the data collection without increasing cost we should - I want to be able to track spend, and why fairly well".
- **Record at write, never join session logs** (recorder's reading of the owner's cost objection, 2026-12-09, `$duTgQ08ZVvx1F7FVlNTayezXWKv-uuuHlX_jIK6W558`: "E.g. our abandoned session log stuff got really expensive to parse"; `~/.pi/agent/sessions` is 516 MB). The owner named the cost of report-time parsing of session logs; the rule against a join is the recorder's reading of that, not his words. Seat, role and work order go into each `SpendRow` when it is written, and the report reads only the ledger.
- **Retention** (coordinator, 2026-12-09, a plan input, not an owner ruling): ledger days older than 90 days are deleted.

"Why" means, for every dollar in the ledger: the seat it was spent for (a subagent's spend belongs to the seat that dispatched it, transitively), the work order, and the role. "Without increasing cost" means no model call, no file read or parse in a hook, and a row under the 4 KB cap (`MAX_ROW_BYTES`, `ledger.ts:24`).

## The gap, at the tip

`SpendRow` is `{t, sid, cls, model, cost, kind}` (`extensions/lib/spend-pace/ledger.ts:15-22`). A subagent's `sid` is `subagent-<uuid>`: it names a process, not the seat that paid for it. Measured on `~/.cache/spend-pace/ledger` (6 days, 25,465 rows, $28.77): 283 subagent sids cost $23.46, 82% of the spend, and no row says whose.

What the dispatch already carries:

| Fact | Where | Reachable from the child at write time? |
|---|---|---|
| Role (agent spec name) | `meta.agentName`, `/tmp/pi-subagent-<sid>.meta.json` | No. Env has `PI_SUBAGENT_DEPTH`, `PI_PEER_NAME` (= own sid), `PI_SUBAGENT_WORKTREE`, `PI_SUBAGENT_PARENT_CWD`, `PI_SUBAGENT_ALLOWLIST`, `PI_IS_SUBAGENT` (`rpc.ts:247-290`) |
| Dispatcher | `meta.parentSessionId` (`recovery.ts:89-103`) | No, meta only. The parent may itself be a subagent (126 of 278 parents) |
| Work order | the `subagent` tool param `workOrderPath` (`index.ts:1394`), repo-relative, checked to exist at spawn (`index.ts:1532-1547`); `agents/orchestrator.md:131-132` already tells orchestrators to pass it | No, and the meta does not persist it (`SpawnMetaFields`, `recovery.ts:59`). `meta.workRecord.woId` exists only for a non-reviewer in a repo with `scripts/wo_record.py` and a `WO-YYYY-NNN` name (`records.ts:119-122`): 30 of 283 sids |
| Seat name | session name (`session_info` entry; `pi.getSessionName()`), else chat peer name | Top level: yes, in memory |

The metas sit in `/tmp` (tmpfs, gone at reboot, 1,653 files). Every ledger sid had a meta today, so a join would work now. It is rejected by the ruling above, and it would also lose rows after a reboot.

## The headless gap

`apps/headless-run/spawn.ts:42` starts every headless run as `pi -ne -e <extension> … --print`. `-ne` loads no extension but the phase's own, and no `phases.ts` table lists spend-pace (`apps/chat-review/phases.ts:15,21`, `apps/disk-review/phases.ts:14`). So chat-review and disk-review spend is neither recorded nor held. No design doc says that is intended (`rg -i 'headless|chat-review|disk-review' docs/design/spend-pace.md decisions/external-tools/017-spend-pace-measurement.md` finds nothing; agent-chat's `chat-review.md` and `disk-review.md` do not mention spend or the pace). Unrecorded spend defeats "track spend, and why", so stages 2b close it.

## What holds when built

1. Every row written after stage 2 names its `seat`. A subagent's `seat` is its dispatcher's seat, resolved at spawn, so a chain orchestrator to implementer to reviewer ends at one seat.
2. Every row names its `role`: the agent spec of a subagent (`implement`), the phase of a headless run (`analysis`), else `seat` or `owner`.
3. A subagent row names its `wo` (a work order stem such as `WO-spend-why`) when the dispatch declared one, directly or through an ancestor; else `wo: null`, reported as `no work order declared`. A seat or owner row has `wo: null`, reported as `(the seat's own turns)`.
4. A row whose seat the resolver cannot give is written, not dropped, with `seat: "unattributed:unstamped"` or `"unattributed:bad-name"` (two designed states, § Resolver), each its own bucket in the report with the sids in it.
5. `bin/spend-pace report` reads the ledger and the stored anchor, nothing else. Its buckets and leaves sum to `Ledger.sumBetween` over the same window.
6. Every headless run records: `seat` is the job (`chat-review`, `disk-review`), `role` the phase name.
7. The hooks read process memory only. The ledger grows by about 65 bytes a row (about 40%).

A session that is none of these records as `pi-<sid>`, by design and not as an error: a `pi` run by a skill, and an owner seat that has no name.

## Mechanism

**Row.** `SpendRow` gains three fields:

```ts
interface SpendRow { t; sid; cls; model; cost; kind; seat: string; role: string; wo: string | null }
```

`seat` and `role` are always strings: "nothing" is not an answer a row can carry. `recordSpend` asserts both non-empty, and the 4 KB cap as today.

**Resolver.** `extensions/lib/spend-attribution.ts` is the one reader of `PI_SPEND_*` and of the class rule.

- `classOf(env, inputClass)` is total: `PI_SUBAGENT_DEPTH >= 1` gives `subagent`; else a set `PI_SPEND_SEAT` (a headless run) gives `seat`, so typed-input detection never promotes it to `owner`; else `inputClass` (`seat` or `owner`, from the `input` hook). `spend-pace.ts:90` `currentClass` becomes `classOf(process.env, inputClass)`. It has six callers (the four writers, the hold at `:154`, the cache-warm stop at `:280`), so the gate reads the same answer the rows do.
- `seatWoOf({ env, sessionName, sid })` returns `{ seat, wo }`, in this order: with `PI_SPEND_SEAT` set, they come from `PI_SPEND_SEAT` and `PI_SPEND_WORK_ORDER` (an absent `_WORK_ORDER` is `null`); else with `subagentDepth(env) >= 1` (`extensions/lib/subagent-depth.ts:11`, the one reader of the depth; never a fresh `>= 1` parse) it throws `UnstampedSubagent`, naming `PI_SPEND_SEAT`; else a top-level session's `seat` is `piPeerName(...)` (below), which throws `BadSessionName` on a name it rejects, and `wo` is `null`. It is the one home of the seat-and-work-order rule.
- `attributionOf({ env, sessionName, sid, inputClass })` returns `{ seat, role, wo }`: `seat` and `wo` from `seatWoOf`; `role` from `PI_SPEND_ROLE` when `PI_SPEND_SEAT` is set (a missing `_ROLE` throws `MissingSpendRole`, a typed error like the other two), else `classOf(env, inputClass)`. `classOf` reads the depth the same way.
- **Why two functions** (owner 2026-12-09, "Agree", `$0jQshqzrJvrRLTxWz0HRIeNe5KvO_W-gtZH8DsLgB0M`, to option A of the stage 1 stop-report): `inputClass` exists only in the recorder's `input` hook (`spend-recorder.ts`), and a spawn never needs the dispatcher's role. `childAttribution` calls `seatWoOf`, so the spawn site needs no input class. Rejected: sharing the recorder's class state with the subagent extension, a cross-extension channel for a value the child does not use.
- **A throw does not drop dollars.** `spend()` (the one row builder) catches the resolver's typed throw and writes the row with `role` = the class, `wo: null`, and a seat literal that names the cause: `unattributed:unstamped` for `UnstampedSubagent` (a rollout transient: a dispatcher that did not reload after stage 1) and `unattributed:bad-name` for `BadSessionName` (a session name `peerNameFor` rejects: it slugs to nothing, or exceeds 64 characters). It also reports the cause once through the extension's `onceReporter`. The notice goes to a subagent's stderr, which nobody reads, so it is not the detector: the report is (§ Report). A literal is a state this order defines and the report names; it is not a default for a missing value. The producer to fix is the dispatching process for `unstamped`, the session name for `bad-name`.
- **Why the producer fails hard and the consumer records.** `childAttribution` throws at spawn: the dispatcher is alive, sees the refusal, and no dollar is yet spent. The write cannot refuse the same way: it runs in a child's hook where nobody reads the error, after the model request has been paid for. Dropping the row is rejected (pi swallows a hook's error; the compaction hook swallows its own, in the `FLEET_COMPACTION_EVENT` handler). **Rejected shape:** the child refuses its first model request when unstamped, which would make the state impossible instead of recorded. It was not chosen because it is unverified whether pi lets a hook fail a request (`before_provider_request` is documented to delay, not to veto); if a spike shows it can, this is the better shape and the `unstamped` literal goes.
- What each of the four write sites does when `recordSpend` itself throws (a non-finite cost, a row over 4 KB) is unchanged: `turn`, `cache_warm` and `branch_summary` let it propagate to pi's hook error path; `compaction` logs and swallows (`:243`).

**Seat name.** The rule that names a pi session (`PI_PEER_NAME` as given; else the session name, slugged to `[a-z0-9._-]`; else `pi-<session id>`; 1 to 64 characters of `[A-Za-z0-9._-]`) lives in agent-chat `peerNameFor` (`apps/chatd/names.ts:60-79`). A second copy would drift, and a raw name is unbounded against the row cap. Move the pi branch into pi-config `extensions/lib/peer-name.ts`: `piPeerName`, and with it `slugName`, `validatePeerName`, `SESSION_ID` and `NAME_RE`, which are deleted from `names.ts`, not copied. agent-chat's `names.ts` re-exports `slugName`, `validatePeerName` and `SESSION_ID` from the pi-config module, so its importers (`daemon.ts`, `verbs.ts`, `cli.ts`, `finish.ts`) and `tests/chatd/names.test.ts` are unchanged; it imports `NAME_RE` where `localOf` and `localpart` still use it. `peerNameFor` calls `piPeerName` for `pi` and `subagent`. agent-chat imports pi-config, so the direction holds. `seatName` is `piPeerName`. A seat's row seat then equals its chat peer name, so stage 5 can join to `turns.json` peer names.

**Child attribution.** `childAttribution(dispatcher, agentName, woSource)` in `spend-attribution.ts` is the only place a child's `{seat, role, wo}` is composed: `seat` from `seatWoOf(dispatcher)`, `role` is `agentName`, and `wo` is the declared stem when `woSource` is a declared `workOrderPath`, else the dispatcher's own `wo`; for a resume, the persisted `meta.workOrder`. `spawnSubagent` (`spawn.ts:74`) calls it once, inside, from the `pi` and `ctx` it already holds, so the two call sites (the new-spawn site `index.ts:1635` and the resume site `:1994`) pass only `woSource`, a required parameter. `SubagentEnvConfig` (`rpc.ts:229`) gains a required `attribution`, and `buildSubagentEnv` writes the three variables; the additions win over the parent's env (`rpc.ts:304`), so a grandchild's seat is the child's own `PI_SPEND_SEAT`. `meta.workOrder` persists the resolved value (declared or inherited, `string | null`), so a resume reuses what the spawn used. Seat and role are not persisted: a resume's seat is the resumer's, its role `meta.agentName`. A meta without `workOrder` (written before this order) reads as `null`.

**Why `workOrderPath`, not the brief text.** It is a structured field the dispatcher already sets and the harness already verifies (`index.ts:1532`). Measured on the metas: a brief names a work order for $17.01 of $23.46, and the `workRecord` proxy covers $8.94. The proxy is a lower bound: the meta never persisted `workOrderPath`, so the share of dispatches that passed it is unmeasured until this order's report (Q1).

**Report.** `bin/spend-pace report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]` (`cli.ts`). Default window: the current pace day. It reads the day segments of the window through `Ledger`, cuts them into pace days with `paceDayStart(t, renewal)` (`pace.ts:29`) using the stored anchor's monthly renewal, and groups pace day, then seat, then work order, then `role`. It prints dollars and rows per leaf, the totals, and a footer:

- **buckets**, each with dollars and rows: `pre-attribution` (rows with no `seat` key), `unattributed:unstamped` and `unattributed:bad-name` (each its own bucket, and each lists the sids in it: for an unstamped subagent, `meta.parentSessionId` in `/tmp/pi-subagent-<sid>.meta.json` names the dispatcher to reload; the report reads no meta), `no work order declared` (subagent rows with `wo: null`), `malformed` (JSON with numeric `t` and `cost` that fails the row shape);
- the buckets are disjoint and window-wide: each parsed row lands in exactly one place, decided in this order. `parseRow`'s variant first: `malformed`, then `legacy` (`pre-attribution`). An attributed row goes by its `seat`: a literal `unattributed:unstamped` or `unattributed:bad-name` goes to that bucket. Otherwise an attributed `subagent`-class row with `wo: null` goes to `no work order declared`, and every other row is a leaf;
- the torn count (`Ledger.stats().torn`: a line that is not JSON, or has a non-numeric `t` or `cost`; a writer killed mid-write, by design), and the malformed count, separate and each shown;
- a reconciliation line: leaves plus buckets equal `sumBetween`; a mismatch exits 1. Torn lines carry no dollars and are outside the sum.

A malformed row still counts in `sumBetween` and in calibration: the dollars were spent, and the numeric `t` and `cost` are all those need. With no stored anchor the report exits 1 naming the cause: the pace day is not computable. `--json` is the same data for chat-review.

**chat-review.** Today it reads no ledger: its "spend" is tokens from `chat_turns.py` (`apps/chat-review/collect.ts:51-52`). Stage 5 adds `spend.json` to the run directory, from `node_modules/pi-config/bin/spend-pace report --json` over the same window, and one line in `PROMPT.md` § What to read and § What to measure.

**Retention.** One `Target` in the `TARGETS` table of `bin/scratch-sweep:40-47`: the ledger directory, `jsonl_file`, 90 days, the shape of the `pi-requests` row. The sweep is the one source of the 90. `calibrate.ts:23` pairs readings across the whole `anchor-history.jsonl`, so once days are swept a pair before the first surviving day sums 0 dollars over a real percent rise and drags the implied rate down. `Ledger.firstDay(): number | null` is the start of the oldest day file, or `null` for an empty ledger. `impliedRates(history, sumBetween, firstDayMs)` takes the bound as a required number and skips a pair that starts before it; `status` calls it only when `firstDay()` is not `null`, and otherwise prints `implied: no ledger rows`. No default arm: the caller decides the empty case.

**Headless runs (Q2 option D).** `spend-pace.ts` splits in two. `extensions/lib/spend-recorder.ts` holds the recorder: `sid`, the seen-entries count, the input class, `scanWarm`, `spend()`, and the hooks `session_start` (sid only), `input`, `agent_start`, `agent_settled`, `session_shutdown`, `message_end`, `session_tree` and the fleet-compaction event. `extensions/spend-pace.ts` calls the recorder and adds the gate, the footer refresh, the tick, the cache-warm stop and the hold notice. A new `extensions/spend-record.ts` calls the recorder alone. `installRecorder(pi)` returns a handle exporting `scanWarm` and the class state, which the full extension needs for `cache_warming_decision` and the gate. A process never loads both extensions (SL10, owner 2026-12-10): the full extension sets a marker on `globalThis`, and `spend-record.ts` throws at load when it finds it. A row pins that `spawnPhase` keeps `-ne`. A seat never loads the headless one, so a marker that outlives `/reload` does no harm. The `WeakMap` keyed by `pi` this order first specified cannot work: pi gives each extension its own `pi` object (SL10 § Settled by). One source for what is recorded; no mode flag. `spawnPhase` (`apps/headless-run/spawn.ts:41`), the one funnel, gains a required `phase` and for every run prepends `node_modules/pi-config/extensions/spend-record.ts` to the `-e` list and adds `PI_SPEND_SEAT=<s.job>`, `PI_SPEND_ROLE=<s.phase>` to the child env. Doing it in the funnel leaves the phase tables (`tests/chat-review.test.ts:345,392`) as the tool-bearing set, and a future job inherits it. `seat` is `s.job`, not `PI_PEER_NAME`: chat-review's research phase has none (`apps/chat-review/run.ts:135`).

## Preparatory refactor

Behaviour-preserving, behind the rows named, passing unchanged except where stated.

**R1, the recorder split** (`extensions/spend-pace.ts`). The four `recordSpend` calls (`:181` cache_warm, `:219` turn, `:235` compaction, `:251` branch_summary) each repeat `sid` and `cls: currentClass()`, and the class and sid state sits among the gate's. Move the recorder into `spend-recorder.ts` with one `spend(kind, t, model, cost)`; the extension calls it. Stages 2 and 2b then change one module. Pinned by `tests/spend-pace-measure.test.ts` (turn row, class seat, other provider leaves the ledger empty), `tests/spend-pace-hold.test.ts`, `tests/spend-pace-heartbeat.test.ts` and `tests/spend-pace-core.test.ts`.

**R2, `Ledger` keeps whole rows.** `parseRow` (`ledger.ts:50`) parses `sid`, `cls`, `model`, `kind` and drops them; `rows()` returns `{t, cost}`. Make `rows()` return the row. `sumBetween` and `impliedRates` read `{t, cost}` as before. Pinned by `tests/spend-pace-core.test.ts` (rows, torn, shrink, partial write) and `tests/spend-pace-compose.test.ts:261`.

**R3, one pi naming rule.** Move the pi branch of `peerNameFor` into `extensions/lib/peer-name.ts` and have agent-chat call it. Pinned by agent-chat `tests/chatd/names.test.ts`, passing unchanged.

Producers counted (at `6ead08d`, agent-chat `main`):

| What | `rg` | Count |
|---|---|---|
| Writers of `SpendRow` | `rg -n 'recordSpend\(' --glob '*.ts' extensions ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions` | 5: the definition (`ledger.ts:31`) and 4 calls, all in `extensions/spend-pace.ts` |
| Users of the class | `rg -n 'currentClass\(' extensions/spend-pace.ts` | 6 calls (4 writers, the hold `:154`, the warm stop `:280`) and the definition `:90` |
| Readers of the ledger | `rg -n 'new Ledger\(' --glob '*.ts' extensions ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions` | 1: `cli.ts:110` (and `sumBetween`, `ledger.ts:89`, inside the class). At stage 4's tip: 2, the second stage 3's `report` |
| Callers of `impliedRates` | `rg -n 'impliedRates\(' --glob '*.ts' extensions tests` | 2 callers (`cli.ts:110`, `tests/spend-pace-compose.test.ts:261`) and the definition `calibrate.ts:23`. At stage 4's tip: 3 calls, the third a new row in the same test file |
| Sites that spawn a subagent | `rg -n 'spawnSubagent\(' --glob '*.ts' extensions` | 2 calls, `index.ts:1635` (new) and `:1994` (resume), through one definition `spawn.ts:74` |
| Sites that build a child's env | `rg -n 'buildSubagentProcessEnv\(' --glob '*.ts' extensions` | 1 call, `spawn.ts:335` |
| Headless pi spawns, by behaviour | `rg -n 'spawnShared\|spawnPhase\|"-ne"' --glob '*.ts' ~/Developer/agent-chat/apps` | 1 funnel (`headless-run/spawn.ts:41`, the only `spawn(` of `pi` in `apps/`); 2 jobs: `chat-review/run.ts:81` (called at `:139` research and `:146` analysis) and `disk-review/run.ts:90`; 3 phase spawns |
| Other `pi` processes that spend | `rg -n 'spawn\(' extensions/subagent-async/spawn.ts ~/Developer/agent-chat/apps/headless-run/spawn.ts` | 2 (`spawn.ts:331`, `headless-run/spawn.ts:45`); plus seats the owner starts |
| Pi naming rules | `rg -n 'slugName\|PI_PEER_NAME' --glob '*.ts' extensions ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions` | 1 rule (`names.ts`) plus readers; after R3, one definition in pi-config |
| Env var lists the suite scrubs | `rg -n 'PI_SUBAGENT_DEPTH' tests/helpers/subagent-env.ts` | 1: `SUBAGENT_ENV_VARS` (`:25`) joins the three new names |

The completion report re-runs each `rg` at its tip. A count that differs blocks the landing.

After stage 2 every row is built by `spend()` from `attributionOf` and `classOf`, every subagent env by `buildSubagentEnv` from `childAttribution`, every shape check by one `parseRow`, every pi session name by `piPeerName`.

## Stages

Each stage is one implementer, one standard review, one commit per repo it touches, in the order given. Read `~/Developer/pi-config/agents/implement.md`. agent-chat imports `extensions/lib/spend-pace/index.ts` (`apps/chatd/cli.ts:21-22`), which re-exports every module of that directory, and, after 0.4, `extensions/lib/peer-name.ts`. A pi-config stage that touches a file in that closure also runs agent-chat `bin/test-with-pi-config` on the tip before the push. `spend-recorder.ts` and `attribution.ts` are not pure core (the recorder takes `pi`, the resolver reads env), so they live beside it as `extensions/lib/spend-recorder.ts` and `extensions/lib/spend-attribution.ts` and stay out of `index.ts`; a stage that touches only them is outside the closure, and `bin/sibling-imports` shows it. Stage 2 touches `ledger.ts`, so it runs the cross suite. The implementer rebases onto the current tip (line numbers moved at `af02a53`) and finds sites by role.

### Stage 0: the preparatory refactor

Four commits, in order. 0.1 (pi-config): R1, plus a characterization row for the recorder's hook list. 0.2 (pi-config): R2, plus a row for the row shape on disk (every `kind` writes `{t,sid,cls,model,cost,kind}` and nothing else). 0.3 (pi-config): `extensions/lib/peer-name.ts` holds `piPeerName`, `slugName`, `validatePeerName`, `SESSION_ID`, `NAME_RE`, with unit rows, no caller yet. 0.4 (agent-chat, after 0.3 is on pi-config `main`): those four are deleted from `apps/chatd/names.ts`, which re-exports `slugName`, `validatePeerName` and `SESSION_ID` and calls `piPeerName`; every importer and `tests/chatd/names.test.ts` are unchanged. No row changed.

### Stage 1: the dispatch carries the attribution (pi-config; Q1 answered A)

Commit 1.1: `spend-attribution.ts` (`classOf`, `seatWoOf`, `attributionOf`, `childAttribution`, `MissingSpendRole`, the env names), with unit rows and no caller. Commit 1.2: `rpc.ts`, `spawn.ts` (the one `childAttribution` call; a runtime assert that `woSource` and the dispatcher identity are present), `index.ts` (both call sites pass `woSource`; the new-spawn site persists `workOrder`), `recovery.ts` (`SpawnMetaFields.workOrder`), `tests/helpers/subagent-env.ts`. Nothing reads the variables yet, so the stage is inert.

**Landing check before stage 2** (the unstamped state's producer is a dispatcher still running pre-stage-1 code): (a) stage 1 is on `main`; (b) `bin/reload-pi-seats` for tmux panes; (c) `bin/reload-pi-seats` reaches tmux only, so list the rest with `ps -C pi -o pid=,lstart=,args=` and restart each pi process that started before stage 1's commit time and is not a reloaded pane (a skill's `pi` run exits by itself); a running subagent is not restarted, but finishes on its own, and any rows it writes land in the `unattributed:unstamped` bucket of (d) (owner 2026-12-09, "Yeah let them finish", `$J9NiDkaYH7Ra6l-JhjcyU7M2Swl2crIHVYWAXli_PT4`); (d) after stage 2 lands, `bin/spend-pace report` shows the `unattributed:unstamped` bucket with its sids; for each, `meta.parentSessionId` in `/tmp/pi-subagent-<sid>.meta.json` names the dispatcher still running pre-stage-1 code, and the operator restarts it. The bucket, not the child's notice (its stderr is unread), is the detector for what (c) misses.

### Stage 2: the row names the seat (pi-config)

Files: `ledger.ts` (the three fields; `recordSpend` asserts), `extensions/lib/spend-recorder.ts` (`spend()` calls `attributionOf`, catches its typed throws into the two literals), `extensions/spend-pace.ts` (`currentClass` becomes `classOf`; the one site that changes in the gate module), `docs/design/spend-pace.md` § Cost, § Ledger, § Classes and admission (the fields; the class rule; both states, `unattributed:unstamped` and `unattributed:bad-name`, defined with their producers) and `decisions/external-tools/018-spend-attribution.md` (record at write; the join, the brief-text parse, the throw, and the child-refuses-its-first-request shape rejected, each with its reason and the owner quote). The docs are written first in the commit's order and the code's comments cite § Ledger; no code cites a state the docs do not yet state. Fixtures use UUID-shaped sids (`piPeerName` rejects any other for an unnamed session), so the existing rows' `"s"` and `"p0"` sids change with the other literal edits, the literal rows in the existing tests that call `recordSpend` or assert the row (`tests/spend-pace-core.test.ts`, `-compose.test.ts`, `-measure.test.ts`): edited deliberately, each gaining `seat`, `role`, `wo`; S0a changes with them.

`.env.test:13` sets `PI_SUBAGENT_DEPTH=1` for every `bun test`, and agent-chat links the file. A row that drives the extension scrubs it with `scrubSubagentEnv` (as the heartbeat row does) or stamps `PI_SPEND_*` itself. A row that does neither sees an unstamped subagent and its rows are `unattributed:unstamped`; S2i pins that. `.env.test` is not edited.

### Stage 2b-i: the recorder-only extension (pi-config; Q2 answered D; after stage 2)

Files: `extensions/spend-record.ts` (calls the recorder), `docs/design/spend-pace.md` § Classes (a headless run records, as `seat`, and is never held), `bin/sibling-couplings` (`apps/headless-run/spawn.ts  stamps PI_SPEND_SEAT and PI_SPEND_ROLE that extensions/lib/spend-attribution.ts reads; loads extensions/spend-record.ts with -e`).

### Stage 2b-ii: headless runs record (agent-chat; Q2 answered D; after 2b-i is on pi-config `main`)

Files: `apps/headless-run/spawn.ts` (`phase`, the `-e`, the two variables), `apps/chat-review/run.ts:81` and `apps/disk-review/run.ts:90` (pass `phase`), `bin/sibling-couplings` (`extensions/spend-record.ts  loaded with -e by apps/headless-run/spawn.ts`; `extensions/lib/spend-attribution.ts  reads the PI_SPEND_* that apps/headless-run/spawn.ts stamps`), `docs/design/chat-review.md` and `disk-review.md` (one sentence each).

### Stage 3: the report (pi-config)

Commit 3.0, before the report: `ledger.ts` `parseRow` yields attributed, legacy and malformed variants, each carrying numeric `t` and `cost`, and `stats()` gains `malformed`. The row shape is § Mechanism's and does not wait on Q1, so the report reads the one classifier rather than a second shape check. Today's rows parse as `legacy`.

Files: `extensions/lib/spend-pace/report.ts` (pure: rows, window, renewal, to groups), `cli.ts` (`report`), `bin/spend-pace` usage, `docs/design/spend-pace.md` § Owner surface, `README.md:88`.

### Stage 4: retention and the calibration bound (pi-config)

Files: `bin/scratch-sweep` (one `Target`), `README.md` § heavy.slice table, `ledger.ts` (`firstDay()`), `calibrate.ts` and `cli.ts` (the signature in § Retention), `tests/spend-pace-compose.test.ts:261` (the row calls `impliedRates` with the new argument: its expected values do not change), `docs/design/spend-pace.md` § Ledger (rows older than 90 days are removed by `bin/scratch-sweep`) and § Calibration. Independent of stages 1 to 3; may land first.

### Stage 5: chat-review reads the report (agent-chat)

Files: `apps/chat-review/collect.ts` (write `spend.json` next to `turns.json` from `node_modules/pi-config/bin/spend-pace report --json` over the window), `apps/chat-review/PROMPT.md` (read `spend.json`; measure dollars per seat and per work order; name the four buckets), `docs/design/chat-review.md:35` (step 5 lists the file), `bin/sibling-couplings` (`bin/spend-pace  run by apps/chat-review/collect.ts`). Lands after stage 3 is on pi-config `main`. A non-zero report exit fails collect, as `collect.ts:49-52` already does for its other commands.

## Acceptance rows

Each row names the mutation that turns it red, run on that row alone.

| # | Row | Mutation |
|---|---|---|
| S0a | Every `kind` writes the same six fields (`tests/spend-pace-core.test.ts`); changed deliberately by stage 2 | Add a field in `spend()`; red |
| S0b | `rows()` returns `sid`, `cls`, `kind`, `model` as written | Return `{t, cost}` again; red |
| S0c | `installRecorder` registers exactly `session_start`, `input`, `agent_start`, `agent_settled`, `session_shutdown`, `message_end`, `session_tree` and the compaction event (a fake `pi` collects them) and returns a handle exporting `scanWarm` and the class state (`inputClass()`); the full extension registers those plus the gate's and calls `scanWarm` from `cache_warming_decision` | Register `before_provider_request` in the recorder; red |
| S0e | Both `spend-pace.ts` and `spend-record.ts` loaded on one fake `pi`: each hook registered once and one row per turn; a second fake `pi` (a `/reload`) installs afresh | Key the marker by a boolean on `globalThis`; the reload half red; drop the marker, the double-row half red |
| S0d | `piPeerName`: given env wins; a name slugs; unnamed is `pi-<sid>`; a name that slugs to nothing, or over 64 characters, throws naming the input; agent-chat `names.test.ts` passes unchanged | Skip the slug; red |
| S1a | `buildSubagentEnv` sets `PI_SPEND_SEAT`, `_ROLE`, `_WORK_ORDER` from `attribution`; `_WORK_ORDER` absent when `wo` is null | Drop `_ROLE` from the map; red |
| S1b | A grandchild's seat is the child's: dispatch from an env carrying `PI_SPEND_SEAT=a`; the grandchild env holds `a` | Make `seatWoOf` ignore `PI_SPEND_SEAT`; red |
| S1c | `childAttribution`: `wo` is the declared stem, else the dispatcher's, else null; a resume gives `meta.workOrder` | Ignore the dispatcher's `wo`; red |
| S1d | `spawnSubagent` called without `woSource` or without a dispatcher identity rejects naming it (a runtime assert; pi-config has no type-checker, so the type documents and the assert enforces) | Remove the assert; red |
| S1e | Exactly one non-test caller of `childAttribution`, and no call of `seatWoOf` or `attributionOf` outside `spend-attribution.ts` until stage 2's recorder (a grep row, as `tests/chat-review.test.ts` R24 does for `resolveAbsolute`) | Compose the attribution again in `index.ts`, by either name; red |
| S1h | A dispatcher whose session name `piPeerName` rejects: `childAttribution` throws `BadSessionName` and the spawn refuses, naming it; no child starts | Catch the throw in `spawnSubagent`; red |
| S1f | The new-spawn site persists `meta.workOrder` as the resolved value (declared, else inherited); a meta without it resumes as `null` | Persist the declared value only; the inherited-case row red |
| S2a | A seat turn writes `seat` = `piPeerName` of the session name; unnamed, `pi-<sid>`; `PI_PEER_NAME` wins | Swap the order of the two; red |
| S2b | A subagent turn (`PI_SUBAGENT_DEPTH=1`, `PI_SPEND_SEAT=s`, `_ROLE=implement`) writes `seat s`, `role implement`, `cls subagent`, for each of `turn`, `cache_warm`, `compaction`, `branch_summary` | Build one kind's row without `spend()`; red for that kind |
| S2c | An unstamped subagent (`PI_SUBAGENT_DEPTH=1`, no `PI_SPEND_SEAT`) writes a row with `seat unattributed:unstamped` and one error notice, for each of the four kinds; a session name that slugs to nothing writes `unattributed:bad-name` the same way | Let the resolver's throw escape for one kind; red for that kind. Swap the two literals; red |
| S2d | `recordSpend` throws on an empty `seat` and on an empty `role`; a non-finite cost still writes nothing | Drop the assert; red |
| S2f | A stamped run without `PI_SUBAGENT_DEPTH` has class `seat` for input `source` interactive and for `[owner, ` text; with `PI_SUBAGENT_DEPTH=1` it is `subagent`; the gate reads the same class (`gateFor` is called with it) | Read the input class first; red |
| S2g | `SUBAGENT_ENV_VARS` holds the three new names, and a file that scrubs sees them cleared | Drop one name; the scrub row red (the hermeticity row checks only the names `.env.test` injects, `INJECTED_ENV_VARS`, which do not include the stamps) |
| S2i | Under `.env.test`'s depth 1 with no stamp and no scrub, the extension's rows are `unattributed:unstamped` | Default the seat to the session name; red |
| S2j | `spawnPhase` args start `-ne -e <root>/node_modules/pi-config/extensions/spend-record.ts` and the child env holds `PI_SPEND_SEAT=<job>`, `PI_SPEND_ROLE=<phase>`, for chat-review research, chat-review analysis and disk-review analysis (`tests/chat-review-run.test.ts`, `tests/disk-review-run.test.ts`, with the `piEnv` fake) | Stamp in `chat-review/run.ts` only; the disk-review row red |
| S2k | `spend-record.ts` records a turn and registers no `before_provider_request`, `cache_warming_decision` or status key | Register the gate hook there; red |
| S2l | `bin/sibling-imports . pi-config` in agent-chat lists the couplings stage 2b adds (command and output in the completion report) | Omit the line; the listing lacks it |
| S3.0 | A pre-attribution row parses as legacy; a row with `seat` but no `role` is malformed, counts in `stats().malformed`, and its cost is in `sumBetween`; a line with a non-numeric `cost` is torn, counts in `stats().torn`, and is outside the sum | Treat malformed as torn; red |
| S3a | Report over a fixture ledger with 2 seats, 3 work orders, 4 roles, 2 pace days gives the expected per-leaf dollars | Group by UTC day instead of `paceDayStart`; red |
| S3b | A chain orchestrator, implement, review under seat `x` rolls to `x` | Key the leaf by `sid`; red |
| S3c | One legacy row, one `unattributed:unstamped` row, one `unattributed:bad-name` row, one subagent row with `wo: null`, one malformed row, one torn line: each bucket shows its dollars, rows and sids, torn is counted outside the sum, and leaves plus buckets equal `sumBetween` | Skip the legacy rows in the group step; the reconciliation exits 1 |
| S3d | No stored anchor: exit 1, the message names the anchor | Fall back to UTC days; red |
| S3e | `--json` equals the text's numbers (one builder feeds both) | Compute the text's totals with a rounding change; red |
| S3f | An `unattributed:unstamped` row (subagent class, `wo: null`) lands in its unattributed bucket only, not in `no work order declared`; leaves plus buckets equal `sumBetween` | Test `wo: null` before the seat literal; red |
| S4a | `scratch-sweep` removes a ledger day 91 days old and keeps one 89 days old; a non-jsonl file stays (the shape of `tests/scratch-sweep.test.ts:123-141`) | Set the age to 30 days; the 89-day row red |
| S4b | `impliedRates` skips a pair that starts before the bound; `status` prints the skipped count; with `firstDay()` null it prints `implied: no ledger rows` and does not call `impliedRates` | Remove the bound; the pair counts 0 dollars, red |
| S4c | `status` with a synthetic 90-day ledger (about 1 MB a day) and its anchor history finishes in 2 s | Measured, not mutated: if over, stage 4 bounds `impliedRates` to the current monthly period and says so |
| S5a | `collect` writes `spend.json` from the report; a non-zero report exit fails collect | Swallow the exit status; red |
| S5b | `PROMPT.md` names `spend.json` and each bucket | Remove the line; the prompt-parts row red |

Cost rows (measured at the stage 2 tip, in the completion report): ledger bytes a day before and after on the same fixture; wall time of one `message_end` hook before and after (the added work is two env reads and one in-memory string).

## Prohibitions

- No read of a session file, meta file or `/tmp` in a hook or in the report.
- No model call; no new file under `$SPEND_PACE_DIR`.
- No default arm for a missing seat: the only answers for an unresolvable one are the two defined `unattributed:*` rows and their notice.
- No parse of brief text for a work order.
- No change to the gate, the class table, the allowance or the lean, except the class derivation of stage 2 (`classOf`) and what Q2 settles.
- No new tool parameter on `subagent` (Q1 option C).
- No second `pi` spawn path in agent-chat `apps/`: a new headless job goes through `spawnPhase`.
- No second copy of the pi naming rule.

## Open questions (owner)

**Q1. How does a work order reach the ledger?** `workOrderPath` is the field that exists, and `agents/orchestrator.md:131-132` already tells orchestrators to pass it. How often they do is unmeasured: the meta never persisted it, and the $8.94 of $23.46 that the `workRecord` proxy covers is a lower bound, while briefs name an order for $17.01.
- **A. Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended).** Nothing new is asked of orchestrators; `no work order declared` shows the share and its dollars.
- **B. Also parse the work order out of the brief.** Covers the history at once. It would share the regexes that exist (`records.ts:120` `WO-\d{4}-\d{3}` on a basename; `watch-session-v2.ts:282` `\bWO-[A-Za-z0-9]+\b` on a task), which already disagree, and a brief that cites an earlier order would be read as the executed one.
- **C. A new `subagent` parameter, `work_order`.** It duplicates `workOrderPath` ("the order this task executes") and adds tool surface.

**Answered 2026-12-09 (owner): A**, "(A) Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended)." (`#owner-asks`, `$AO75rTy2jzgUNib2ZIGLC0LA9OzJUwvnrFZwbGgddkM`; registry row SL1). Stages 1 and 2 are dispatchable.

**Q2. What does the pace do to a headless run?** No doc settles it: `spend-pace.md` § Classes names classes for interactive and subagent processes, and § The hold has no case for a run a wall deadline kills. A held request waits up to `RELEASE_SPREAD_MS` after the hold clears; chat-review's wall is 45 min (`limits.ts` `WALL_MS`) and each run is capped at 30 + 50 model requests (`REQUEST_BUDGET`). A phase held past its deadline is killed, the run fails, and the owner gets the once-a-day failure DM naming a deadline, not a hold.
- **D. Record, never hold, through a recorder-only extension (recommended).** § Headless runs: the recorder is its own module, the full extension uses it, and headless runs load `spend-record.ts` with no gate, footer, tick or cache-warm stop. One source for what is recorded, no mode flag, no hold can fail a run falsely, and the run starts no anchor fetch. It needs the class change of stage 2 (`classOf`), so a stamped run is `seat` and never `owner`. Cost: the R1 split, which stage 0 does anyway.
- **A. Record, never hold, with a flag.** `spawnPhase` stamps `PI_SPEND_RECORD_ONLY=1` and the full extension skips the gate and refresh under it. Same behaviour as D with a second mode in one module; rejected for that.
- **B. Record and hold as class `seat`.** The same gate as an interactive seat (day 1.25, cap 0.90). A hold mid-run kills the run at the deadline and sends the failure DM; the failure text must then say a hold caused it.
- **C. Record, hold only before the run.** The wrapper asks `gateFor` once at start and exits 0 without running (the due-gate stays due, so the next timer fire retries). Adds agent-chat's first call of the gate, a coupling in `bin/sibling-couplings`, and a second reading of "held".

The class is `seat` in every option; a `job` class would add a row to `CLASSES` for no behaviour D needs. **Answered 2026-12-09 (owner): D**, "(D) Record, never hold, through a recorder-only extension (recommended)." (`#owner-asks`, `$5-p52TBB7lRg0gCvoU8wCeNeIIPR6RcyjKkI0N0cyzU`; registry row SL2).

## Deferred debt

- `anchor-history.jsonl` grows about 220 KB a day and `readAnchorHistory` (`anchor.ts:220`) reads it whole for `status` and `impliedRates`. No carrier yet: register it on the refactor-needed list (`docs/investigations/structure-trend.md`) at dispatch. This order bounds the pairs, not the file.
- A seat renamed mid-session splits its rows across two `seat` strings. The row keeps `sid`, so the report can merge by sid if it matters; not built, no carrier.
