# WO-jerry-spend-calibrate: the openai plan's estimate, its calibration, and the footer row

Status: **landed**, 2026-12-14 (`b8b9bdd`). Sequence 2 of 3 of `work-orders/WO-jerry-spend.md`: Mechanism §2 and §3. The cap (§4) is the next order, landed at `ad6c8f9`.

### Metadata

- **work_order_id**: WO-jerry-spend-calibrate
- **parent_plan_id**: WO-jerry-spend
- **sequence_position**: 2 of 3
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: complex
- **review_policy**: required

### Task Summary

**One-sentence description**: The `openai` plan's percentage use is a calibrated token estimate — the ledger's dollars over a window against the owner's stated reading of that window — shown in pi's footer as `~N%` with the calibration's age, and in `status`.

**Goal**: an `openai` footer row and `status` lines whose every percent comes from one allowance per window, set by `bin/spend-pace calibrate openai <window> <percent> --owner-event <id>`; a window the owner has not calibrated shows its dollars and no percent.

### Premise

`usage.cost.total` is present on every assistant message and already priced from the model table, and a plan's percents are `dollars / allowance × 100` with the allowance in dollars per 100%. Probe: `tests/spend-pace-measure.test.ts` row 1 shows a priced row for one turn; `rg -n 'usage.cost.total' extensions/lib/spend-recorder.ts` shows the one read. If a faux-provider session on `openai` records no priced row, stop with `PREMISE FALSIFIED` and show the row it wrote.

### Preparatory refactor

**`none`.** `extensions/lib/spend-pace/config.ts` gains a second row of the same table shape order 1 landed (`METERED_PLANS`, `planForProvider`); the ledger already tags rows with their plan; `source.ts` already holds the row-reader `Record` keyed by `PlanRowSource`, which is exhaustive, so this order's source cannot land without a reader. Producers counted: one table (`METERED_PLANS`), one provider lookup (`planForProvider`), one row-reader map (`METERED_FOOTER_ROWS`), one renderer (`renderQuotaSnapshot`). No copy, no new mechanism.

### Rulings

- Owner 2026-12-14, `$bIgXmKfF_SL_EzSITO31UgcZ0uHjnKreJrW8F8238vs`: "yeah lets go with the recommendation, we'll have to go with the calibrated token measuring approach I rejected earlier for usage tracking - can we add a tracker to the footer in pi for that".
- Owner 2026-12-14, question SL15 (`docs/reviews/spend-and-lanes.md#SL15`), `$kPtm1iUUPxG0fhl_IUCag46B-yXIa7iX22mFmg1L7Q4`: "Yeah sounds good" to the recommended option — an uncalibrated window shows its spend in dollars, never a percent with no allowance behind it. `work-orders/WO-jerry-spend.md` § Mechanism 3 carries the sentence.
- Order `work-orders/WO-jerry-spend.md` § Mechanism 2: "The allowance is configured in list-price dollars per window: the 5-hour and the weekly window … a `bin/spend-pace calibrate openai <window> <percent> --owner-event <id>` command rescales that window's allowance so the ledger's sum over it matches his reading. Each calibration is kept with its event id, and `status` shows the last one and its age."
- Order § Mechanism 3: "The footer gains an `openai` row, styled like the Go row: estimated percent used in each window, marked as an estimate (`~`), plus the calibration's age."
- Order § Prohibitions: "No call to `chatgpt.com/backend-api`." / "No hold on `openai` requests."
- **Author's choices** (orchestrator, this dispatch; record them in the design doc as choices, not rulings):
  - A window is a **trailing** span from `now`: the plan publishes no reset instants and `anchor.json` is Go's reading, so `rolling` is the last 5 h and `weekly` the last 7 d, for both the calibration and the estimate. One definition, so a calibration reproduces exactly the percentage the owner stated.
  - A percent is rounded to the whole percent (`Math.round`), the unit the owner reads and the gate uses.
  - The row's calibration age is the **newest** calibration across the plan's windows; each window's own age is not printed.

**Rejected alternatives**: none the owner rejected for this order.

### Owner readings before the command exists

The first calibration, once `calibrate` lands, replays these against the ledger at the same instant.

- 2026-12-14 04:48 UTC (owner, at rokusho's terminal: "looks like we've hit spend limit for Jerry again - remaining weekly is 69%, 5hr reset is in 1h28m"): 5-hour window at its cap, resetting about 06:16 UTC; weekly window 31% used.
- 2026-12-14 (owner: "Weekly reset is in 6d 14h"): the weekly window started about 10 hours before the first reading.

### Scope

**Invariants** (must not change):
- `opencode-go`'s rows, its footer row, its gate and its hold. `extensions/spend-pace.ts` is not touched: the hold is opencode-go's alone.
- `bin/spend-pace`'s existing commands and their output: `status`'s existing lines stay byte-identical, and the new lines are added after the `implied` block.
- The ledger's row shape and writer. No new field; `plan` already says which plan a row belongs to.
- No network call of any kind: the `openai` row and `status` read stored state only.
- The Go calibration (`impliedRates`, § Calibration) is untouched.

**Files expected to change**:
- `extensions/lib/spend-pace/config.ts` — the `openai` row; `PlanRowSource` gains `"estimate"`.
- `extensions/lib/spend-pace/estimate.ts` (new) — `planMeter`, `WindowMeter`, `PlanMeter`, and the plan-filtered ledger sum.
- `extensions/lib/spend-pace/state.ts` — `Calibration`, `readCalibrations`, `writeCalibration`.
- `extensions/lib/spend-pace/source.ts` — `openaiFooterSnapshot`; `METERED_FOOTER_ROWS` gains `estimate`.
- `extensions/lib/spend-pace/cli.ts` — the `calibrate` command, its usage line, and the new `status` lines.
- `extensions/lib/quota.ts` — a `spend` part kind, `estimated` on a window part, and the row gate accepting a metered plan with no descriptor.
- `extensions/footer-session-id.ts` — the footer's row render call, now `renderQuotaSnapshot` gated by "the provider has a row".
- `docs/design/spend-pace.md` — § Metered plans gains the `openai` row and loses the word "today"; a new § Estimate; § Owner surface gains `calibrate`.
- `docs/design/quota-footer.md` — the descriptor no longer carries `render`; the `spend` part, `~`, and a row whose numbers are stored state.
- `tests/spend-pace-estimate.test.ts` (new), plus rows in `tests/spend-pace-cli.test.ts`, `tests/spend-pace-plans.test.ts`, `tests/spend-pace-footer.test.ts`, `tests/spend-pace-measure.test.ts`.

**Files to read (reference only)**:
- `extensions/lib/spend-pace/cli.ts` — `status`, `lift` and `reportCmd` for the argument and exit-code conventions to copy.
- `extensions/lib/spend-pace/state.ts` — `readDayOpen`/`openDay` for the malformed-file and whole-file-replace conventions.
- `extensions/lib/quota.ts` — `formatPart`, `QuotaPart`, `renderQuotaSnapshot`'s gate and width ladder.
- `tests/helpers/spend-pace-session.ts` — `startSession(provider, model, script, costs)`; `tests/helpers/faux-priced.ts`.
- `tests/spend-pace-footer.test.ts`, `tests/spend-pace-cli.test.ts` — the harness shapes this order's rows copy.

**Files NOT to modify**:
- `extensions/spend-pace.ts`, `extensions/lib/spend-pace/{compose,pace,hold,notice,report,anchor,lean,sweep-due,files,index}.ts` — out of scope.
- `tests/spend-pace-plans.test.ts`'s existing rows — this order adds rows; it changes none.
- Any existing test row: if one must change, stop with `PLAN MISMATCH` and name it. (The render-call change in `footer-session-id.ts` must leave `tests/footer-quota-characterisation.test.ts` and `tests/footer-*.test.ts` green unedited.)
  - **One exception (owner, 2026-12-14, `$Ft3aduPyqi-vsbBdILy171Sdx_EYK4uzOlGwQ8FFTAo`).** `tests/spend-pace-cli.test.ts`'s "an armed pace prints …" row compares `status`'s whole key list with `toEqual`, which §6's three unconditional lines red. That row's expected list takes the three keys — `openai 5h`, `openai 7d` and the calibration line — and every other expectation in it stands (question SL16, `docs/reviews/spend-and-lanes.md`).

**Out of scope**: the cap reading and its `cap` display (§4, the next order); the miss record; a monthly window for `openai`; any hold on `openai`.

### Prohibitions

- No hold on `openai`: `git diff --stat <base> HEAD -- extensions/spend-pace.ts` is empty, and `rg -n 'GO_PROVIDER' extensions/spend-pace.ts` counts what it counted at the base.
- No network for the new row: `rg -n 'fetch' extensions/lib/spend-pace/estimate.ts extensions/lib/spend-pace/source.ts` shows only `goFooterSnapshot`'s existing `latestReading`/`fetchGoUsage`; `rg -n 'backend-api|chatgpt\.com' extensions/` → 0.
- No second copy of a window or an allowance: `rg -n '5 \* 3_600_000|604_800_000|3_600_000 \* 24 \* 7' extensions/lib/spend-pace/` finds the two spans only in `METERED_PLANS`.
- No percent without an allowance: `rg -n 'percent' extensions/lib/spend-pace/estimate.ts` shows one computation, and every `null` allowance path yields `percent: null`.
- No second renderer: `rg -n 'renderQuotaSnapshot' extensions/` → the definition and one call site in the footer.

### Implementation Specification

**1. The table's `openai` row** (`config.ts`), beside the Go row:

```ts
openai: {
  providers: ["openai"],
  allowance: {},                       // no window has a stated reading until the owner calibrates it
  rowSource: "estimate",
  estimateWindows: [
    { name: "rolling", label: "5h", spanMs: 5 * 3_600_000 },
    { name: "weekly", label: "7d", spanMs: 7 * 86_400_000 },
  ],
},
```
`PlanRowSource` becomes `"anchor" | "estimate"`. `METERED_FOOTER_ROWS` gains `estimate: openaiFooterSnapshot`, so it stays exhaustive.

**2. Calibration state** (`state.ts`), `<dir>/calibration/<plan>.json`:

```ts
export interface Calibration { at: number; percent: number; allowance: number; ownerEvent: string }
export type Calibrations = Partial<Record<WindowName, Calibration>>;
export function readCalibrations(dir: string, plan: PlanName): Calibrations;   // no file: {}
export function writeCalibration(dir: string, plan: PlanName, window: WindowName, c: Calibration): void;
```
`writeCalibration` reads the file, replaces that window's entry and replaces the file whole (`replaceFile`, the `writeLift` pattern). A malformed file throws, naming it (the `readDayOpen` pattern). `{}` is the state § Estimate names: no window has a reading.

**3. The estimate** (`estimate.ts`):

```ts
export interface WindowMeter {
  name: WindowName;
  label: string;
  /** Ledger dollars this plan recorded over the window. */
  dollars: number;
  /** The calibrated estimate in whole percent, or null when the owner has stated no allowance for it. */
  percent: number | null;
  /** When the calibration behind `percent` was recorded; null while uncalibrated. */
  calibratedAtMs: number | null;
}
export interface PlanMeter { plan: PlanName; windows: WindowMeter[]; calibratedAtMs: number | null }
export function planMeter(dir: string, plan: PlanName, now: number): PlanMeter;
```
- A window's dollars are the ledger's rows whose `planOf(row)` is this plan, with `now - spanMs <= t < now`. Read through `Ledger.parsed`; no new ledger method.
- `allowance` is the calibration's stored `allowance`; there is no table value for these windows yet, and a table value would be a second source. `percent = Math.round(dollars / allowance * WINDOW_PERCENT)`.
- `calibratedAtMs` is the newest `at` across the plan's windows, `null` when none.
- No allowance → `percent: null`, `calibratedAtMs: null` for that window. An allowance of 0 cannot occur: `calibrate` refuses it (step 5).

**4. The footer's row** (`source.ts`):

```ts
export async function openaiFooterSnapshot(dir, now, key): Promise<QuotaSnapshot | undefined>
```
- No key: `undefined` — not signed in, no row.
- Otherwise one part per `estimateWindow`, in table order: a calibrated window is `{ kind: "window", label, usedPct: percent, estimated: true, dropOrder }`; an uncalibrated one is `{ kind: "spend", label, dollars, dropOrder }`. `dropOrder` is 0 for `rolling` and 1 for `weekly`, the Go ladder.
- When `calibratedAtMs` is set, append `{ kind: "tier", text: \`cal ${timeAgo(now - calibratedAtMs)}\`, dropOrder: 2 }` — `timeAgo` is `extensions/lib/view-text.ts`'s.
- Snapshot `{ provider: "openai", parts, overflow: "truncate" }`.

**5. `calibrate`** (`cli.ts`):

```
spend-pace calibrate <plan> <window> <percent> --owner-event <event id>
```
- `<plan>` must be a key of `METERED_PLANS`; `<window>` must be one of that plan's `estimateWindows` names. Both are usage errors, exit 2, listing what the plan has.
- `<percent>` is a whole number from 1 to 100; anything else is a usage error (a reading is the page's whole percent; 0 has no dollars per percent). Refuse before writing anything, the `parseDuration` pattern.
- `--owner-event` is required and starts with `$`, the same rule and message shape as `lift`.
- The window's dollars come from `planMeter`. Zero dollars is an error, exit 1: `spend-pace calibrate: no <plan> spend in the <window> window, so there is nothing to scale`.
- Write `{ at: io.now, percent, allowance: dollars * WINDOW_PERCENT / percent, ownerEvent }` for that window only.
- Print one line: `openai rolling calibrated to 47%: $12.30 over the window, $26.17 per 100%`.
- The `runCli` usage line gains `calibrate`.

**6. `status`** (`cli.ts`), after the `implied` block, one line per window of every plan that has `estimateWindows`, then one calibration line:

```
openai 5h: ~47%, calibrated 3h ago (owner event $…), $12.30 over the window
openai 7d: uncalibrated, $12.30 spent
calibration: openai rolling 47% at 2026-12-14T10:00:00.000Z, 3h ago (owner event $…)
```
With no calibration on record the last line is `calibration: none`. The age is `timeAgo`'s.

**7. The renderer** (`quota.ts`, `footer-session-id.ts`):
- `QuotaPart` gains `{ kind: "spend"; label: string; dollars: number; dropOrder: number }`, rendered `label:$<dollars.toFixed(2)>` dimmed (no pressure colour: it is not a percent).
- A `window` part gains `estimated?: true`; `formatPart` prints `~` immediately before the coloured percent (`~47%`).
- `QuotaSnapshot` gains nothing. `QuotaDescriptor.render` is removed: every descriptor pointed at the one renderer, and the footer now calls it directly. The footer's gate becomes "the provider has a quota row": `quotaDescriptorFor(provider) !== undefined || planForProvider(provider) !== undefined`. The footer's row-3 call site becomes `renderQuotaSnapshot(cachedQuota, model?.provider, model?.id, Math.max(30, width), theme)`.

**Required test boundary**: a real in-process pi session on the faux `openai` provider for the recorded row; `bin/spend-pace`'s `runCli` with a fixture directory for `calibrate` and `status`; `refreshQuotaNow` + `cachedQuotaSnapshot` for the footer row (the harness `tests/spend-pace-footer.test.ts` already uses); the rendered string for what a reader sees.

**Behavior and failure matrix** (each row is a test; each is red under its named mutation, run alone):

| case | expectation | mutation |
|---|---|---|
| the table's two plans | `Object.keys(METERED_PLANS)` is `["opencode-go", "openai"]`; the openai row's providers, `allowance: {}`, `rowSource: "estimate"`, and its two windows with spans 5 h and 7 d | change the weekly span to 6 d |
| an Astra turn is recorded | one faux `openai` turn appends a row with `plan: "openai"`, `kind: "turn"` and the priced cost | record it under `opencode-go` |
| calibrate rescales one window | after `calibrate openai rolling 47 --owner-event $evt` with $12.30 of 5 h spend, the rolling `allowance` is `12.30 * 100 / 47`; the weekly entry is absent; `planMeter`'s rolling percent is 47 | write the same allowance for every window |
| the event id is kept | the stored calibration's `ownerEvent` is the `$…` given | store `null` |
| the next footer shows the percent | the row renders `~5h:47%` and the other window as `7d:$…` | drop `estimated` so it renders `5h:47%` |
| the calibration's age | the row's last part is `cal 3h ago` for a calibration 3 h old; `status` prints the same age | print the window label instead |
| no row when `openai` is not signed in | `getApiKeyForProvider` returning undefined leaves `cachedQuotaSnapshot()` undefined and makes no fetch | return a row with no parts |
| an uncalibrated window shows dollars | with a ledger row and no calibration, the part is `{kind:"spend"}` and the rendered row has `5h:$6.40` and no `~` | render `0%` instead |
| `status`'s uncalibrated line | `openai 5h: uncalibrated, $6.40 spent` | print `openai 5h: 0%` |
| `status`'s calibration line | `calibration: openai rolling 47% at <iso>, 3h ago (owner event $…)`, and `calibration: none` with none on record | omit the line |
| calibrate refuses | unknown plan, a window the plan does not have, `0`, `101`, a missing event id, and a non-`$` event each exit 2 and write nothing; no spend in the window exits 1 | accept `percent` 0 |
| the Go row is unchanged | `tests/spend-pace-footer.test.ts` and `tests/footer-quota-characterisation.test.ts` pass unedited | route `anchor` to the estimate reader |

**Integration contract**: `source.ts` imports `estimate.ts`; `estimate.ts` imports `config.ts`, `ledger.ts`, `state.ts`, `pace.ts` (all leaf modules, no cycle). `quota.ts` imports `spend-pace/config.ts` (already does, for `GO_PROVIDER`). `cli.ts` imports `estimate.ts` and `state.ts`. `index.ts` re-exports `estimate.ts` and `state.ts`'s new names.

### Invariants

**Cross-file conventions**: only `index.ts` reads the environment or the home directory; shared state files are written whole and published (`replaceFile`); a malformed state file throws naming the file; the CLI's exit codes are 2 for usage and 1 for a state error.

**Default values to preserve**: the Go allowance 40/100/200; every existing `status` line; `WINDOW_PERCENT` 100; the Go `dropOrder` ladder.

**Ordering assumptions**: `calibrate` reads the ledger at `io.now`, so a calibration and the footer at the same instant agree.

**Error handling**: an unhandled state is an error at the first point it is visible — a malformed calibration file, a plan or window the table does not name, a percent outside 1..100, zero spend to scale. Never a fallback value and never a percent with no allowance behind it.

### Verification Criteria

- `bin/test tests/spend-pace-estimate.test.ts tests/spend-pace-cli.test.ts tests/spend-pace-plans.test.ts tests/spend-pace-footer.test.ts tests/spend-pace-measure.test.ts tests/spend-pace-ledger-variants.test.ts tests/spend-pace-report.test.ts tests/footer-quota-characterisation.test.ts tests/footer-opencode-usage.test.ts tests/footer-kimi-usage.test.ts tests/spend-recorder.test.ts tests/spend-pace-core.test.ts` — green.
- `bun -e 'await import("./extensions/lib/spend-pace/index.ts")'` and `bun -e 'await import("./extensions/footer-session-id.ts")'` exit 0.
- `bin/spend-pace status` on a fixture directory holding one openai calibration prints the new lines and every old line unchanged (paste both runs).
- Every matrix row red under its named mutation, run alone.

### Structural Risks

- [ ] **Test surface**: the recorded row comes from a real session; the footer row from `refreshQuotaNow`.
- [ ] **Recovery logic**: a failed read of a state file throws; nothing renders a zero in its place.
- [ ] **No unrequested changes**: no cap, no hold on openai, no change to the Go row.
- [ ] **No parallel path**: one percent computation, one allowance source per window, one renderer.

### Context

**Prior work orders completed in this plan**: `WO-jerry-spend-plan-table` — `METERED_PLANS` holds the Go row; ledger rows carry `plan`; `METERED_FOOTER_ROWS` is exhaustive over `PlanRowSource`.

**Upcoming work order**: `WO-jerry-spend-cap` — records a cap reading from the assistant message's error, shows `cap` in place of a window's percent until that window's span passes, and records a calibration miss when the highest window estimate at cap time is under 90.

### Completion Report Format

status / invariant_exhaustiveness / files_modified / tests (each new row with its red-turning mutation) / structural_checks (each prohibition with its output, then the four shared risks) / deviations_from_spec (`none` alone or a list) / assumptions_made / unexpected_changes / issues_encountered / test_coverage / adversarial_reviews / review_cap_reached.
