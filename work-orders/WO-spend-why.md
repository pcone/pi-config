# WO: spend, and why

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan**, 2026-12-09, against pi-config `6ead08d` and agent-chat `main`. Line numbers are at those tips. Stages 1 and 2 wait on Q1, stage 2b on Q2 (§ Open questions); stages 0, 3, 4 and 5 do not.

## Rulings carried

- **Goal** (owner 2026-12-09, `$136d6N9KC9HmK5hAbl2Kx_xAZyplMGE5Yb6dNbmxseM`): "Yeah if we can enhance the data collection without increasing cost we should - I want to be able to track spend, and why fairly well".
- **Record at write, never join session logs** (owner 2026-12-09, `$duTgQ08ZVvx1F7FVlNTayezXWKv-uuuHlX_jIK6W558`: "E.g. our abandoned session log stuff got really expensive to parse"; `~/.pi/agent/sessions` is 516 MB). Recorder's reading: the owner rejected report-time parsing of session logs on cost. Seat, role and work order go into each `SpendRow` when it is written, and the report reads only the ledger.
- **Retention** (coordinator, 2026-12-09, recorded here as a plan input, not an owner ruling): ledger days older than 90 days are deleted.

"Why" means, for every dollar in the ledger: the seat it was spent for (a subagent's spend belongs to the seat that dispatched it, transitively), the work order, and the role. "Without increasing cost" means no model call, no file read or parse in a hook, and a row under the 4 KB cap (`MAX_ROW_BYTES`, `ledger.ts:24`).

## The gap, at the tip

`SpendRow` is `{t, sid, cls, model, cost, kind}` (`extensions/lib/spend-pace/ledger.ts:15-22`). `sid` of a subagent is `subagent-<uuid>`: it names a process, not the seat that paid for it. Measured on `~/.cache/spend-pace/ledger` (6 days, 25,465 rows, $28.77): 283 subagent sids cost $23.46, 82% of the spend, and no row says whose.

What the dispatch already carries:

| Fact | Where | Reachable from the child at write time? |
|---|---|---|
| Role (agent spec name) | `meta.agentName`, `/tmp/pi-subagent-<sid>.meta.json` | No. Env has `PI_SUBAGENT_DEPTH`, `PI_PEER_NAME` (= own sid), `PI_SUBAGENT_WORKTREE`, `PI_SUBAGENT_PARENT_CWD`, `PI_SUBAGENT_ALLOWLIST`, `PI_IS_SUBAGENT` (`rpc.ts:247-290`) |
| Dispatcher | `meta.parentSessionId` (`recovery.ts:89-103`) | No, meta only. Parent may itself be a subagent (126 of 278 parents) |
| Work order | the `subagent` tool param `workOrderPath` (`index.ts:1394`), repo-relative, checked to exist at spawn (`index.ts:1532-1547`) | No. `meta.workRecord.woId` exists only for a non-reviewer in a repo with `scripts/wo_record.py` and a `WO-YYYY-NNN` name (`records.ts:119-122`): 30 of 283 sids |
| Seat name | session name (`session_info` entry; `pi.getSessionName()`), else chat peer name | Top level: yes, in memory |

The metas sit in `/tmp` (tmpfs, gone at reboot, 1,653 files). Every ledger sid had a meta today, so a join would work now. It is rejected by the ruling above, and it would also lose rows after a reboot.

## The headless gap

`apps/headless-run/spawn.ts:42` starts every headless run as `pi -ne -e <extension> … --print`. `-ne` loads no extension but the phase's own, and no `phases.ts` table lists spend-pace (`apps/chat-review/phases.ts:15,21`, `apps/disk-review/phases.ts:14`). So chat-review and disk-review spend is neither recorded nor held. The design docs say nothing of it (`rg -i 'headless|chat-review|disk-review' docs/design/spend-pace.md decisions/external-tools/017-spend-pace-measurement.md` finds nothing; agent-chat's `docs/design/chat-review.md` and `disk-review.md` mention neither spend nor the pace). Unrecorded spend defeats "track spend, and why", so stage 2b closes it.

## What holds when built

1. Every row written after stage 2 names its `seat`. A subagent's `seat` is its dispatcher's seat, resolved at spawn, so a chain orchestrator to implementer to reviewer ends at one seat.
2. Every row names its `role`: the agent spec of a subagent (`implement`), the phase of a headless run (`analysis`), else `seat` or `owner`.
3. A subagent row names its `wo` (a work order stem such as `WO-spend-why`) when the dispatch declared one, directly or through an ancestor; else `wo: null`, which the report names `no work order declared`. A seat or owner row has `wo: null`, reported as `(the seat's own turns)`.
4. A row that cannot be attributed is in a named, counted report bucket and in the total. Nothing is dropped.
5. `bin/spend-pace report` reads the ledger and the stored anchor, nothing else. The sum of its buckets equals `Ledger.sumBetween` over the same window.
6. Every headless run records: `seat` is the job (`chat-review`, `disk-review`), `role` the phase name (`research`, `analysis`).
7. The hooks read process memory only. The ledger grows by about 65 bytes a row (about 40%).

## Mechanism

**Row.** `SpendRow` gains three fields:

```ts
interface SpendRow { t; sid; cls; model; cost; kind; seat: string; role: string; wo: string | null }
```

`seat` and `role` are always strings: "nothing" is not an answer a row can carry. `recordSpend` asserts both non-empty, and the 4 KB cap as today.

**One resolver.** `attributionOf({ env, sessionName, sid, cls })` in a new `extensions/lib/spend-pace/attribution.ts` returns `{ seat, role, wo }`, in this order:

- `PI_SPEND_SEAT` set: `seat`, `role`, `wo` are read from `PI_SPEND_SEAT`, `PI_SPEND_ROLE`, `PI_SPEND_WORK_ORDER`. A missing or empty `PI_SPEND_ROLE` throws, naming it. An absent `PI_SPEND_WORK_ORDER` is `null` (meaning 3 above). A subagent stamps all three at spawn; a headless run stamps seat and role (stage 2b).
- Else `PI_SUBAGENT_DEPTH >= 1` throws, naming `PI_SPEND_SEAT`: a subagent whose dispatcher did not stamp it.
- Else a top-level session: `seat` is `PI_PEER_NAME` when set, else the session name, else `pi-<sid>` (the unnamed-session rule of `peerNameFor`, `agent-chat:apps/chatd/names.ts:60-79`); `role` is `cls`; `wo` is `null`.

`spend-pace.ts` calls it for each row; `subagent-async` calls it on the dispatching process to stamp the child. One function, two readers, so the child's seat is the seat the dispatcher would itself record.

**Stamp at spawn.** `SubagentEnvConfig` (`rpc.ts:229`) gains a required `attribution: { seat; role; wo: string | null }`, and `buildSubagentEnv` writes the three variables. Because `buildSubagentEnv` spreads over the parent's env (`rpc.ts:304`), a child that dispatches inherits nothing stale: the additions win, and the grandchild's `seat` is the child's own `PI_SPEND_SEAT`. `wo` for the child is `stem(params.workOrderPath)` when the dispatch passes it, else the dispatcher's own `wo` (a reviewer dispatched by an implementer inherits the order). `spawnSubagent` (`spawn.ts:74`) takes `attribution` as a required parameter, so both call sites (`index.ts:1635`, `:1994`) must supply it. `SpawnMetaFields` (`recovery.ts:59`) persists `workOrder`, and a resume re-derives `role` from `meta.agentName`, `seat` from the resumer, `wo` from `meta.workOrder`. A meta with no `workOrder` (written before this order) is `null`.

**Why `workOrderPath`, not the brief text.** It is a structured field the dispatcher already sets and the harness already verifies (`index.ts:1532`). Parsing `WO-…md` out of the brief would copy a regex over free text. Measured on the metas: a brief names a work order for $17.01 of $23.46, while the declared path plus inheritance covers $8.94 (the `workRecord` proxy, a lower bound). Dispatchers pass the path in text more than in the param, so `no work order declared` will be large at first (Q1).

**Headless runs.** `spawnPhase` (`apps/headless-run/spawn.ts:41`) is the one funnel. It gains a required `phase` and does two things for every run: prepends `node_modules/pi-config/extensions/spend-pace.ts` to the `-e` list, and adds `PI_SPEND_SEAT=<s.job>` and `PI_SPEND_ROLE=<s.phase>` to the child env. Doing it in the funnel keeps the phase tables (`tests/chat-review.test.ts:345,392` pin them) as the tool-bearing extension set, and a future job inherits it. `seat` is `s.job`, not `PI_PEER_NAME`: chat-review's research phase deliberately has none (`apps/chat-review/run.ts:135`). With the stamp present the class is `seat`, never `owner`, whatever `source` pi gives a `--print` prompt. What the pace does to such a run is Q2.

**Report.** `bin/spend-pace report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]` (`cli.ts`). Default window: the current pace day. It reads the day segments of the window through `Ledger`, cuts them into pace days with `paceDayStart(t, renewal)` (`pace.ts:29`) using the stored anchor's monthly renewal, and groups pace day, then seat, then work order, then `role`. It prints dollars and rows per leaf, the totals, and a footer:

- **unattributed buckets**, each with dollars and rows: `pre-attribution` (rows with no `seat` key), `no work order declared` (subagent rows with `wo: null`), `malformed` (JSON that parses but fails the row shape);
- the Ledger's torn-row count (`Ledger.stats().torn`: lines cut by a writer killed mid-write, by design);
- a reconciliation line: sum of leaves equals `sumBetween`; a mismatch exits 1.

With no stored anchor the report exits 1 naming the cause: the pace day is not computable. `--json` is the same data for `chat-review`.

**chat-review.** Today it reads no ledger: its "spend" is tokens from `chat_turns.py` (`apps/chat-review/collect.ts:51-52`). Stage 5 adds `spend.json` to the run directory, from `bin/spend-pace report --json` over the same window, and one line in `PROMPT.md` § What to read and § What to measure.

**Retention.** A row in the `TARGETS` table of `bin/scratch-sweep:40-47`: the ledger directory, `jsonl_file`, 90 days, the same shape as the `pi-requests` row. The sweep is the one source of the 90. `calibrate.ts:23` pairs readings across the whole `anchor-history.jsonl`, so once days are swept a pair before the first surviving day sums 0 dollars over a real percent rise and drags the implied rate down. `Ledger` gains `firstDay()`; `impliedRates` skips a pair that starts before it and `status` prints the skipped count. This reads the bound from the data the sweep leaves, so the TS side holds no copy of the 90.

## Preparatory refactor

Behaviour-preserving, behind the rows named below, passing unchanged. Two commits.

**R1, one writer funnel in `extensions/spend-pace.ts`.** The four `recordSpend` calls (`:181` cache_warm, `:219` turn, `:235` compaction, `:251` branch_summary) each repeat `sid` and `cls: currentClass()`. Replace them with one local `spend(kind, t, model, cost)` that builds the row. Stage 2 then adds the attribution in one place. Pinned by `tests/spend-pace-measure.test.ts` (turn row, class seat, other-provider leaves the ledger empty), `tests/spend-pace-hold.test.ts` and `tests/spend-pace-core.test.ts` (ledger rows, torn rows).

**R2, `Ledger` keeps whole rows.** `parseRow` (`ledger.ts:50`) parses `sid`, `cls`, `model`, `kind` and drops them; `rows()` returns `{t, cost}`. Make `rows()` return the row. `sumBetween` and `impliedRates` read `{t, cost}` as before. Pinned by `tests/spend-pace-core.test.ts` (rows, torn, shrink, partial write) and `tests/spend-pace-compose.test.ts:261` (implied rates).

Producers counted (at `6ead08d`, agent-chat `main`):

| What | `rg` | Count |
|---|---|---|
| Writers of `SpendRow` | `rg -n 'recordSpend\(' --glob '*.ts' extensions ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions` | 5: the definition (`ledger.ts:31`) and 4 calls, all in `extensions/spend-pace.ts` |
| Readers of the ledger | `rg -n 'new Ledger\(' --glob '*.ts' extensions ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions` | 1: `cli.ts:110` (and `sumBetween`, `ledger.ts:89`, inside the class) |
| Sites that spawn a subagent | `rg -n 'spawnSubagent\(' --glob '*.ts' extensions` | 2 calls, `index.ts:1635` (new) and `:1994` (resume), through one definition `spawn.ts:74` |
| Sites that build a child's env | `rg -n 'buildSubagentProcessEnv\(' --glob '*.ts' extensions` | 1 call, `spawn.ts:335` |
| Headless pi spawns, by behaviour | `rg -n 'spawnShared\|spawnPhase\|"-ne"' --glob '*.ts' ~/Developer/agent-chat/apps` | 1 funnel (`headless-run/spawn.ts:41`, the only `spawn(` of `pi` in `apps/`); 2 jobs: `chat-review/run.ts:81` (called at `:139` research and `:146` analysis) and `disk-review/run.ts:90`; 3 phase spawns in all |
| Processes that run `pi` for spend | `rg -n 'spawn\(' extensions/subagent-async/spawn.ts ~/Developer/agent-chat/apps/headless-run/spawn.ts` | 2: `spawn.ts:331` (subagents) and `headless-run/spawn.ts:45` (chat-review, disk-review); plus seats the owner starts |
| `SubagentEnv` variable lists | `rg -n 'PI_SUBAGENT_DEPTH' tests/helpers/subagent-env.ts` | 1: `SUBAGENT_ENV_VARS` (`:25`) joins the three new names |

The completion report re-runs each `rg` at its tip. A count that differs blocks the landing.

After stage 2 every row is built by `spend()` from `attributionOf`, every subagent env by `buildSubagentEnv` from one required `attribution`, and every shape check by one `parseRow`.

**No second path.** `attributionOf` is the only reader of the `PI_SPEND_*` variables and the only source of a row's seat. `peerNameFor` lives in agent-chat, which imports pi-config, so pi-config cannot call it; the unnamed rule is restated once, here, and a divergence (the session name is stored raw where chat slugs it) is cosmetic: the report groups by the stored string.

## Stages

Each stage is one implementer, one standard review, one commit (stage 0: two). Read `~/Developer/pi-config/agents/implement.md`. Any stage touching `extensions/lib/spend-pace/` is imported by agent-chat (`apps/chatd/cli.ts:21-22` import `index.ts`, which re-exports the directory), so its landing also runs agent-chat `bin/test-with-pi-config` on the tip before the push.

### Stage 0: the preparatory refactor (pi-config)

R1, R2 above. Files: `extensions/spend-pace.ts`, `extensions/lib/spend-pace/ledger.ts`, plus one characterization row for the row shape on disk (`tests/spend-pace-core.test.ts`: every `kind` writes `{t,sid,cls,model,cost,kind}` and nothing else). No row changed. Acceptance: those suites green unchanged; agent-chat cross suite green.

### Stage 1: the dispatch carries the attribution (pi-config; waits on Q1)

Files: `extensions/lib/spend-pace/attribution.ts` (new, with the resolver and the env names), `extensions/subagent-async/rpc.ts`, `spawn.ts`, `index.ts` (both call sites, `workOrderPath` stem and inheritance), `recovery.ts` (`SpawnMetaFields.workOrder`), `tests/helpers/subagent-env.ts`. Nothing reads the variables yet, so the stage is inert. After it lands, `bin/reload-pi-seats` so long-lived dispatchers stamp children; stage 2 must not land before that.

### Stage 2: the row names the seat (pi-config)

Files: `ledger.ts` (the `seat`, `role`, `wo` fields, `recordSpend` asserts, `parseRow` accepts the new shape and the old one as a distinct legacy variant), `extensions/spend-pace.ts` (`spend()` calls `attributionOf`; `pi.getSessionName()` read per row), `docs/design/spend-pace.md` § Cost and § Ledger (the row's fields; rule: a subagent without `PI_SPEND_SEAT` fails), new decision `decisions/external-tools/0NN-spend-attribution.md` (record at write; the join and the brief-text parse rejected, with the owner quote above). Pre-landing rows read as the `pre-attribution` variant: a variant the reader's type names, never a default.

### Stage 2b: headless runs record (agent-chat; waits on Q2; after stage 2 is on pi-config `main`)

Files: `apps/headless-run/spawn.ts` (`phase` in `SpawnSpec`, the extension and the two variables), `apps/chat-review/run.ts:81` and `apps/disk-review/run.ts:90` (pass `phase`), `docs/design/chat-review.md` and `disk-review.md` (one sentence each: the run's spend is recorded as seat `<job>`, role `<phase>`, and what Q2 settles), pi-config `docs/design/spend-pace.md` § Classes (the headless rule, once Q2 is answered). Under Q2 option A it also adds the record-only switch in `extensions/spend-pace.ts` (pi-config; a separate commit that lands first, with its row).

### Stage 3: the report (pi-config)

Files: `extensions/lib/spend-pace/report.ts` (pure: rows, window, renewal, to groups), `cli.ts` (`report`), `bin/spend-pace` usage, `docs/design/spend-pace.md` § Owner surface, `README.md:88`. Output is text, or `--json` with the same groups.

### Stage 4: retention and the calibration bound (pi-config)

Files: `bin/scratch-sweep` (one `Target`), `README.md` § heavy.slice table, `extensions/lib/spend-pace/ledger.ts` (`firstDay()`), `calibrate.ts`, `cli.ts` (`status` prints the skipped-pair count), `docs/design/spend-pace.md` § Calibration. Independent of stages 1 to 3; may land first.

### Stage 5: chat-review reads the report (agent-chat)

Files: `apps/chat-review/collect.ts` (write `spend.json` next to `turns.json`, from `node_modules/pi-config/bin/spend-pace report --json` over the window), `apps/chat-review/PROMPT.md` (read `spend.json`; measure dollars per seat and per work order, and name the three unattributed buckets), `docs/design/chat-review.md:35` (step 5 lists the file). Lands after stage 3 is on pi-config `main`. The run fails if the report exits non-zero (a collect step already fails the run, `collect.ts:49-52`).

## Acceptance rows

Each row names the mutation that turns it red, run on that row alone.

| # | Row | Mutation |
|---|---|---|
| S0a | Every `kind` writes the same six fields (`tests/spend-pace-core.test.ts`) | Add a field in `spend()`; red |
| S0b | `rows()` returns `sid`, `cls`, `kind`, `model` as written | Return `{t, cost}` again; red |
| S1a | `buildSubagentEnv` sets `PI_SPEND_SEAT`, `_ROLE`, `_WORK_ORDER` from `attribution`; `_WORK_ORDER` absent when `wo` is null | Drop `_ROLE` from the map; red |
| S1b | A grandchild's seat is the child's seat: dispatch from a child env carrying `PI_SPEND_SEAT=a`; the grandchild env holds `a` | Let `buildSubagentProcessEnv` skip the override for an inherited value; red |
| S1c | `wo` is `stem(workOrderPath)` when passed, else the dispatcher's, else null | Ignore the inherited value; red |
| S1d | `spawnSubagent` without `attribution` fails to type-check (`bun run typecheck` row on a `@ts-expect-error` call) | Make the parameter optional; red |
| S1e | A resume carries `meta.workOrder`; a meta without it gives `null` | Resume from the resumer's `wo`; red |
| S2a | A seat turn writes `seat` = session name; unnamed, `pi-<sid>`; `PI_PEER_NAME` wins over the name | Swap the order of the two; red |
| S2b | A subagent turn (env `PI_SUBAGENT_DEPTH=1`, `PI_SPEND_SEAT=s`, `_ROLE=implement`) writes `seat s`, `role implement`, `cls subagent` for turn, cache_warm, compaction and branch_summary | Build one kind's row without `spend()`; red for that kind |
| S2c | `PI_SUBAGENT_DEPTH=1` with no `PI_SPEND_SEAT` throws naming it, and writes nothing; `PI_SPEND_SEAT` with no `_ROLE` throws naming it | Default the seat to the sid; red |
| S2d | `recordSpend` throws on an empty `seat` and on an empty `role` | Drop the assert; red (one row per case) |
| S2e | A pre-attribution row (old six fields) parses as the legacy variant and a row with `seat` but no `role` key is malformed, not legacy | Treat any row missing `seat` or `role` as legacy; the second half red |
| S2f | `spawnPhase` args start `-ne -e <root>/node_modules/pi-config/extensions/spend-pace.ts` and the child env holds `PI_SPEND_SEAT=<job>`, `PI_SPEND_ROLE=<phase>`, for chat-review research, chat-review analysis and disk-review analysis (`tests/chat-review-run.test.ts`, `tests/disk-review-run.test.ts`, with the `piEnv` fake) | Add the extension in `chat-review/run.ts` only; the disk-review row red |
| S2g | A `--print` turn under the stamp writes `cls seat`, `seat chat-review`, `role research`, whatever the input `source` (a pi faux-provider run) | Drop the class override; the owner-class row red |
| S2h | Under Q2 option A: with `PI_SPEND_RECORD_ONLY=1` a turn is recorded, `before_provider_request` never waits when the class is over its limit, and `session_start` starts no refresh or timer | Ignore the flag in the gate; the held-request row red |
| S3a | Report over a fixture ledger with 2 seats, 3 work orders, 4 roles, 2 pace days gives the expected per-leaf dollars | Group by UTC day instead of `paceDayStart`; red |
| S3b | A subagent chain orchestrator, implement, review under seat `x` rolls to `x` | Key the leaf by `sid`; red |
| S3c | Unattributed buckets: one legacy row, one subagent row with `wo: null`, one shape-invalid line, one torn line each count and show dollars, and the leaves plus buckets equal `sumBetween` | Skip the legacy rows in the group step; the reconciliation exits 1 |
| S3d | No stored anchor: exit 1, message names the anchor | Fall back to UTC days; red |
| S3e | `--json` equals the text's numbers (one builder feeds both) | Compute the text's totals separately with a rounding change; red |
| S4a | `scratch-sweep` removes a ledger day 91 days old and keeps one 89 days old; a non-jsonl file stays (rows of `tests/scratch-sweep.test.ts:123-141`'s shape) | Set the age to 30 days; the 89-day row red |
| S4b | `impliedRates` skips a pair that starts before `firstDay()`, and `status` prints the skipped count | Remove the bound; the pair counts 0 dollars, red |
| S4c | `status` with a synthetic 90-day ledger (about 1 MB a day) and its anchor history finishes in 2 s | Measured, not mutated: if over, stage 4 bounds `impliedRates` to the current monthly period and says so |
| S5a | `collect` writes `spend.json` from the report; a non-zero report exit fails collect | Swallow the exit status; red |
| S5b | `PROMPT.md` names `spend.json` and each unattributed bucket | Remove the line; the prompt-parts row red |

Cost rows (measured at the stage 2 tip, in the completion report): ledger bytes a day before and after on the same fixture; wall time of one `message_end` hook before and after (the added work is two env reads and one in-memory string).

## Prohibitions

- No read of a session file, meta file or `/tmp` in a hook or in the report.
- No model call; no new file under `$SPEND_PACE_DIR`.
- No default arm for a missing seat: a subagent without `PI_SPEND_SEAT` throws.
- No parse of brief text for a work order.
- No change to the gate, the classes, the allowance or the lean: the gate never reads the ledger (`spend-pace.md` § Units).
- No new tool parameter on `subagent` (Q1 option C).
- No second `pi` spawn path in agent-chat `apps/`: a new headless job goes through `spawnPhase`.

## Open questions (owner)

**Q1. How does a work order reach the ledger?** Constraint: `workOrderPath` is the field that exists, and dispatchers fill it for $8.94 of the $23.46 of subagent spend, while the briefs name an order for $17.01.
- **A. Use `workOrderPath` and inheritance; ask orchestrators to pass it on every dispatch that executes an order (recommended).** The report shows the rest as `no work order declared`, so the miss is visible and its dollars drop as the habit lands. The ask is one line in `agents/orchestrator.md`; the global `APPEND_ORCHESTRATE.md` is yours to edit if you want it there.
- **B. Parse `WO-…md` out of the brief.** Covers the history at once, but copies a regex over free text and attributes a mention (a cited earlier order) as the executed one.
- **C. A new `subagent` parameter, `work_order`.** Cleaner name, but it duplicates `workOrderPath`, which already means "the order this task executes", and adds tool surface.

Stages 1 and 2 wait on this answer.

**Q2. What does the pace do to a headless run?** Settled by no doc: `spend-pace.md` § Classes names three classes for interactive and subagent processes, and § The hold has no case for a run that a wall deadline kills. A held request sleeps up to `RELEASE_SPREAD_MS` after it clears; chat-review's wall is 45 min (`limits.ts` `WALL_MS`) and each run is capped at 30 + 50 model requests (`REQUEST_BUDGET`). A phase held past its deadline is killed, the run fails, and the owner gets the once-a-day failure DM naming a deadline, not a hold.
- **A. Record, never hold (recommended).** `spawnPhase` also stamps `PI_SPEND_RECORD_ONLY=1`; the extension records and skips the gate, the footer refresh, the 60 s tick and the cache-warm stop. The runs are already bounded by their request budgets, no hold can fail a run falsely, and the run starts no anchor fetch of its own. Cost: one flag in `extensions/spend-pace.ts` (internal, two gate sites and the session-start refresh).
- **B. Record and hold as class `seat`.** No new mechanism; the same gate as an interactive seat (day 1.25, cap 0.90). A hold mid-run kills the run at the deadline and sends the failure DM. Needs the failure text to say a hold caused it, or the owner reads a fault.
- **C. Record, hold only before the run.** The wrapper asks `gateFor` once at start and exits 0 without running (the due-gate stays due, so the next timer fire retries); mid-run it never holds. Adds agent-chat's first call of the gate, a coupling to list in `bin/sibling-couplings`, and a second reading of "held" besides the hook's.

Class is `seat` in every option; a `job` class would add a row to `CLASSES` for no behaviour A needs. Stage 2b waits on this answer.

Stages 0, 3, 4 and 5 do not wait.

## Deferred debt

- `anchor-history.jsonl` grows about 220 KB a day and `readAnchorHistory` (`anchor.ts:220`) reads it whole for `status` and `impliedRates`. No carrier yet: to register on the refactor-needed list (`docs/investigations/structure-trend.md`) at dispatch. This order bounds the pairs, not the file.
- A seat renamed mid-session splits its rows across two `seat` strings. The row keeps `sid`, so the report can merge by sid if it matters; not built.
