# WO-jerry-spend-plan-table: one metered-plan table behind the recorder, the ledger and the footer's row

Status: **landed**, 2026-12-14 (`5329ef6`). Executes the Preparatory refactor of `work-orders/WO-jerry-spend.md` (Mechanism §1) and nothing else: no `openai` row, no calibration, no footer change beyond the row-source lookup.

### Metadata

- **work_order_id**: WO-jerry-spend-plan-table
- **parent_plan_id**: WO-jerry-spend
- **sequence_position**: 1 of 3
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: Replace the three `opencode-go` provider literals that decide what gets recorded and where a footer row's numbers come from with one table of metered plans, and tag each ledger row with the plan it belongs to.

**Goal**: `METERED_PLANS` in `extensions/lib/spend-pace/config.ts` is the one home of a plan's providers, its windows, its allowance and where its footer row's percents come from. The recorder, `planDollarsPerPercent`, the ledger row and the footer's row builder read it. Behaviour is unchanged: the same rows are recorded, in the same shape plus one field, and the Go footer row renders the same string.

### Premise

The three `opencode-go` checks are the only places a provider id decides what is recorded or shown: `spend-recorder.ts`'s `message_end`, `scanWarm` and `session_tree` filters, and `footer-session-id.ts`'s `descriptor.provider === GO_PROVIDER` branch in `refreshQuotaNow`. Probe: `rg -n 'GO_PROVIDER|"opencode-go"' extensions/lib/spend-recorder.ts extensions/lib/spend-pace/source.ts extensions/footer-session-id.ts`. If a fourth site decides the same question, stop with `PLAN MISMATCH` and name it; it belongs in this table too.

### Preparatory refactor

None — this order *is* the refactor. It lands behind the existing spend-pace, ledger-variant, record, report, CLI and footer suites, which pass unchanged.

### Rulings

- Owner 2026-12-14, `$bIgXmKfF_SL_EzSITO31UgcZ0uHjnKreJrW8F8238vs`: "yeah lets go with the recommendation, we'll have to go with the calibrated token measuring approach I rejected earlier for usage tracking - can we add a tracker to the footer in pi for that". The route is a calibrated token estimate shown in the footer.
- Owner 2026-12-14, `$sTOm4wzJwmK3qqxM1MEBEQ_NZkIzQOEA0-Dc0CaLC0Y`: "we do need spend monitoring though".
- Order `work-orders/WO-jerry-spend.md` Mechanism §1: "Replace the literal with a table of metered plans, `opencode-go` and `openai`. Each row carries its own ledger class, its windows and its allowance. One recorder serves both rows."
- Author's choice (orchestrator, this dispatch), from the order's Prohibitions and `docs/design/spend-pace.md` § Cost: the table holds one row in this landing; the `openai` row is WO-jerry-spend-calibrate's, because its allowance has no configured value until the owner's first calibration.

**Rejected alternatives**: none the owner rejected for this refactor.

### Scope

**Invariants** (must not change):
- What is recorded: the same rows for the same events, same `kind`, same `cost`, same attribution, same segment file. One added field, `plan`.
- The Go footer row: `goFooterSnapshot`'s anchor-first logic, its no-fetch-within-60-s rule and its "keep the last row on a failed fetch" rule are unchanged, and the rendered string for a given anchor is byte-identical.
- The gate: `extensions/spend-pace.ts` holds `opencode-go` requests only (order Prohibitions: "No hold on `openai` requests"). Its `GO_PROVIDER` checks and the whole hold/notice path are out of scope.
- `PLAN_DOLLARS` values: rolling 40, weekly 100, monthly 200.
- Ledger file format: one `O_APPEND` write of `\n<json>\n` per row, under 4 KB.

**Files expected to change**:
- `extensions/lib/spend-pace/config.ts` — `WindowName` declared explicitly; `PLAN_DOLLARS` replaced by `METERED_PLANS`; `planForProvider`; `PlanRowSource`.
- `extensions/lib/quota.ts` — `GO_PROVIDER` derives from the table (§ Implementation step 2).
- `extensions/lib/spend-pace/ledger.ts` — `SpendRow.plan`; `parseRow` normalizes it; `planOf(parsed)`.
- `extensions/lib/spend-recorder.ts` — the three filters ask `planForProvider`.
- `extensions/lib/spend-pace/calibrate.ts` — `planDollarsPerPercent` reads the table.
- `extensions/lib/spend-pace/source.ts` — `METERED_FOOTER_ROWS`, the plan's row reader table.
- `extensions/footer-session-id.ts` — `refreshQuotaNow`'s provider branch asks the plan table.
- `docs/design/spend-pace.md` — a § Metered plans; § Cost and § Calibration rewritten to the table; § Ledger gains `plan`.
- `tests/spend-pace-plans.test.ts` (new) — the table's rows.

**Files to read (reference only)**:
- `extensions/lib/spend-pace/index.ts` — what the extension imports from the lib.
- `extensions/lib/spend-pace/anchor.ts` — `readAnchor`, `anchorIsStale`, `latestReading` as `goFooterSnapshot` uses them.
- `tests/spend-pace-ledger-variants.test.ts`, `tests/spend-recorder.test.ts`, `tests/spend-pace-measure.test.ts`, `tests/spend-pace-footer.test.ts` — the suites that pin this landing.
- `tests/helpers/spend-pace-session.ts` — `startSession`, `readRows`, the faux-provider session harness.

**Files NOT to modify**:
- `extensions/spend-pace.ts` — the gate is `opencode-go`'s alone. One prohibition below checks it did not move.
- `extensions/lib/spend-pace/cli.ts`, `state.ts`, `compose.ts`, `pace.ts`, `hold.ts`, `notice.ts`, `report.ts` — later orders.

**Test fixtures this order corrects, and no others** (a mandated fixture correction: production's rows gain a field, so the fixtures that encode the row's shape move with it — `work-order-template` § Notes for the Orchestrator). Exactly these edits are in scope, and every other test row passes unchanged:
1. Each `recordSpend({ … })` call in `tests/` gains `plan: "opencode-go"`, the plan production records those fixtures under. `recordSpend` throws when the row's plan names no plan in the table, so a fixture that omits it cannot pass.
2. `tests/spend-pace-core.test.ts`'s row "every kind the recorder writes has exactly the nine fields" lists ten, `plan` among them, and its title says ten.
3. A row that compares a whole written row with a literal (`toEqual`) gains `plan` in the literal. Name each such row in the report.
No other assertion may change: a row's `cost`, `kind`, `cls`, `model`, `sid`, `seat`, `role` and `wo` keep their expectations. A row that needs more than the three edits above is a `PLAN MISMATCH` stop.

**Out of scope**: the `openai` plan row, calibration, the footer's `openai` row, cap recording, trailing window spans, `status` output.

### Prohibitions

- No hold on any provider but `opencode-go`: `git diff --stat extensions/spend-pace.ts` is empty, and `rg -n 'GO_PROVIDER' extensions/spend-pace.ts` counts what it counted at the base commit.
- No second home for a plan's numbers: `rg -n '40|100|200' extensions/lib/spend-pace/config.ts` finds the Go allowance once (in the table), and `rg -n 'PLAN_DOLLARS' extensions/ tests/` → 0.
- No provider id literal deciding recording or a footer row outside the table: `rg -n '"opencode-go"|GO_PROVIDER' extensions/lib/spend-pace/source.ts extensions/lib/spend-recorder.ts extensions/footer-session-id.ts` → only the `GO_PROVIDER` re-export/definition site in `quota.ts` and the table's own row.
- No new subcommand and no CLI output change: `bin/spend-pace status` output for a fixture directory is identical before and after (show both runs).

### Implementation Specification

**1. `config.ts` — the table.**

```ts
export type WindowName = "rolling" | "weekly" | "monthly";

/** Where a metered plan's footer row gets its percents. */
export type PlanRowSource = "anchor";

/** A window a plan's spend is summed over, and the footer's label for it. */
export interface PlanWindow { name: WindowName; label: string; spanMs: number }

export interface MeteredPlan {
  /** The pi model providers whose spend this plan's row records. */
  providers: readonly string[];
  /** Dollars per 100% of each window. A window absent here has no stated allowance. */
  allowance: Partial<Record<WindowName, number>>;
  /** Where the footer's row for this plan gets its percents (source.ts, METERED_FOOTER_ROWS). */
  rowSource: PlanRowSource;
  /** Windows the plan's spend is estimated over. Empty: its percents are its endpoint's reading. */
  estimateWindows: readonly PlanWindow[];
}

export const METERED_PLANS = {
  "opencode-go": {
    providers: ["opencode-go"],
    allowance: { rolling: 40, weekly: 100, monthly: 200 },
    rowSource: "anchor",
    estimateWindows: [],
  },
} as const satisfies Record<string, MeteredPlan>;

export type PlanName = keyof typeof METERED_PLANS;
export interface Plan extends MeteredPlan { name: PlanName }
/** The metered plan a provider's spend belongs to, or undefined: the provider is not metered, and nothing is recorded. */
export function planForProvider(provider: string | undefined): Plan | undefined;
```

`planForProvider` is the one lookup: it matches a row's `providers` and returns `{ name, ...row }`. No other module may compare a provider id to decide metering.

**2. `GO_PROVIDER` — one copy.** `config.ts` must not import `quota.ts` (quota will import config in the next order), so the literal lives in the table. In `quota.ts`: `export const GO_PROVIDER: string = METERED_PLANS["opencode-go"].providers[0];` — `providers` is a tuple so the type is `"opencode-go"`. The eight importing sites are unchanged (`rg -n 'GO_PROVIDER' extensions/ | wc -l` before and after).

**3. `calibrate.ts`.** `planDollarsPerPercent(window)` reads `planForProvider("opencode-go")`'s allowance and throws when the row names no such window: `spend pace: the opencode-go plan states no <window> allowance`. Nothing else in `calibrate.ts` reads the table, and the values are unchanged.

**4. `ledger.ts` — the row's plan.**

- `SpendRow` gains `plan: PlanName`. `LegacyRow` keeps its meaning (no `seat` key) and gains nothing: a row with no `plan` is an `opencode-go` row, which `docs/design/spend-pace.md` § Ledger states: rows written before the table names no plan, and `opencode-go` is the only plan they could be.
- `parseRow` normalizes: a row with no `plan` key parses with `plan: "opencode-go"`; a row whose `plan` is not a `PlanName` fails the attributed variant's shape and lands in `malformed` (the existing bucket — the reader has no new variant, no new bucket).
- Export `planOf(p: Parsed["row"]): PlanName | undefined`: the row's normalized plan, or `undefined` for a row that is `malformed` for its plan (its plan names no plan in the table).
- `MAX_ROW_BYTES` is unchanged; a row's JSON grows by at most one field.

**4a. `recordSpend` rejects a row that names no plan.** A plan the table does not name is an error at the write, beside the existing non-finite-cost, no-seat and no-role rejections: `spend pace: ledger row names no plan (<value>)`. The row's `plan` is required in `SpendRow`; an in-memory `LegacyRow` never reaches the writer.

**5. `spend-recorder.ts`.** `spend(kind, t, model, cost, planName)`. Each filter asks the table: `message_end` (`planForProvider(m.provider)`), `scanWarm` (per usage entry's `provider`), `session_tree` (`ctx.model?.provider`). A provider no plan names records nothing — that is the table's answer, not a default. The fleet compaction path records under the plan its `FLEET_PROVIDER` names, and throws with that provider named if the table names none.

**6. `source.ts` — the footer's row readers.**

```ts
export const METERED_FOOTER_ROWS: Record<PlanRowSource, (dir: string, now: number, key: string | undefined) => Promise<QuotaSnapshot | undefined>> = {
  anchor: goFooterSnapshot,
};
```
`goFooterSnapshot` keeps its module and body. The `Record` is exhaustive over `PlanRowSource`: a new source with no reader does not compile.

**7. `footer-session-id.ts` — `refreshQuotaNow`.** Keep the descriptor lookup and the "no descriptor → clear" path for unmetered providers. For a metered plan, take the reader from `METERED_FOOTER_ROWS[plan.rowSource]` and call it with `spendPaceDir()`, `Date.now()` and the resolved key. The `!key` → `cachedQuota = undefined` rule and the `if (snapshot) { cachedQuota = snapshot; requestRender?.(); }` rule are unchanged for both paths. The render call site (`quotaDescriptorFor(model?.provider)?.render(...)`) is untouched in this order.

**Required test boundary**: real in-process pi sessions on the faux provider (`tests/helpers/spend-pace-session.ts`) for the recorder rows; the library entry points (`interventions`/`ledger.ts`, `config.ts`, `source.ts`, `refreshQuotaNow`) directly for the table, the parse and the footer rows; `bin/spend-pace` for the "no CLI change" check.

**Behavior and failure matrix** (each row is a test, and each is red under the mutation named beside it):

| case | expectation | mutation that reddens it |
|---|---|---|
| the table's Go row | `planForProvider("opencode-go")` is `{ name: "opencode-go" }` with providers `["opencode-go"]`, allowance 40/100/200, `rowSource: "anchor"`, `estimateWindows: []` | change `weekly: 100` to `101` |
| an unmetered provider | `planForProvider("faux-other")` and `planForProvider(undefined)` are `undefined` | make `planForProvider` fall back to the first row |
| every provider maps back to its own plan | for each `[name, row]` of `Object.entries(METERED_PLANS)`, every `p` of `row.providers` gives `planForProvider(p)?.name === name` | list `"opencode-go"` under a second row |
| a Go turn writes a plan | one faux `opencode-go` turn appends a row with `plan: "opencode-go"` and the same `cost`/`kind`/`cls` as before | write `plan: "openai"` |
| a non-metered turn writes nothing | a faux `faux-other` turn appends no ledger row | drop the `planForProvider` guard in `message_end` |
| a pre-table line still reads | a hand-written attributed line with no `plan` key parses as attributed, `planOf` is `opencode-go`, and the report shows it as a leaf (not `malformed`) | parse it as `malformed` |
| an unknown plan is malformed | a line with `plan: "nope"` lands in the report's `malformed` bucket, its `cost` still summed by `sumBetween` | accept any `plan` string |
| the Go footer row is unchanged | `goFooterSnapshot`'s five existing rows in `tests/spend-pace-footer.test.ts` pass unedited, and `refreshQuotaNow` on `opencode-go` renders a row whose parts equal the anchor's | route `rowSource: "anchor"` to `fetchQuotaSnapshot` (the row then differs, or fetches) |
| `PLAN_DOLLARS` is gone | `rg -n 'PLAN_DOLLARS' extensions/ tests/` → 0, and `planDollarsPerPercent` returns 0.40/1.00/2.00 | leave a copy of 40/100/200 in `calibrate.ts` |
| the CLI is unchanged | `bin/spend-pace status` on a fixture directory prints the same text before and after (paste both runs in the report) | add a plan line to `status` |

**Integration contract**: `extensions/lib/spend-pace/index.ts` already re-exports `config.ts`; the recorder and the extension import through it. `quota.ts` may import `spend-pace/config.ts` and nothing else from that directory. `source.ts` keeps importing `quota.ts` (no cycle: `config.ts` imports nothing).

### Invariants

**Cross-file conventions**:
- Only `extensions/lib/spend-pace/index.ts` reads the environment or the home directory.
- Ledger rows are written only by `recordSpend`, one `O_APPEND` write per row.
- A reader consumes through the last newline of a segment.

**Default values to preserve**: the Go allowance 40/100/200; `WINDOW_PERCENT` 100; every `config.ts` constant this order does not name.

**Ordering assumptions**: `planForProvider` is pure and reads no file; `METERED_PLANS` is built at module load.

**Error handling conventions**: a state the table does not name is an error at the first point it is visible (`planDollarsPerPercent` throws), never a fallback value. A row whose `plan` names nothing is the reader's existing `malformed` bucket, not a drop.

### Verification Criteria

- `bin/test tests/spend-pace-plans.test.ts tests/spend-pace-ledger-variants.test.ts tests/spend-pace-footer.test.ts tests/spend-recorder.test.ts tests/spend-recorder-attribution.test.ts tests/spend-pace-measure.test.ts tests/spend-pace-report.test.ts tests/spend-pace-cli.test.ts tests/footer-quota-characterisation.test.ts tests/footer-opencode-usage.test.ts tests/footer-kimi-usage.test.ts tests/footer-quota-key.test.ts tests/spend-attribution.test.ts tests/spend-pace-core.test.ts` — green.
- `bin/typecheck` (or the repo's `bun run typecheck`, whichever `package.json` names) — green.
- Every row in the matrix above red under its named mutation, run alone.

### Structural Risks

- [ ] **Test surface**: the recorder rows drive a real session through `startSession`, not the recorder's internals.
- [ ] **Recovery logic**: a failed fetch still keeps the footer's last row.
- [ ] **No unrequested changes**: no `openai` row, no calibration, no `status` change.
- [ ] **No parallel path**: one lookup (`planForProvider`), one reader table (`METERED_FOOTER_ROWS`). Do not add a second provider→plan map.

### Context

**Prior work orders completed in this plan**: none — this is the first of three.

**Upcoming work orders**:
1. `WO-jerry-spend-calibrate` — adds the `openai` row (providers, `estimateWindows` rolling 5 h and weekly 7 d, `rowSource: "estimate"`, no configured allowance), the calibration state and `bin/spend-pace calibrate`, the estimate module, and `status` lines. It widens `PlanRowSource` to `"anchor" | "estimate"` and must keep `METERED_FOOTER_ROWS` exhaustive.
2. `WO-jerry-spend-cap` — the footer's `openai` row and the cap reading.

Keep `PlanRowSource` a closed union and `METERED_FOOTER_ROWS` a `Record` over it, so the second order's row cannot land without a reader.

### Completion Report Format

status / invariant_exhaustiveness / files_modified / tests (each new row with its red-turning mutation) / structural_checks (each prohibition with its output, then the four shared risks) / deviations_from_spec (`none` alone or a list) / assumptions_made / unexpected_changes / issues_encountered / test_coverage / adversarial_reviews / review_cap_reached.
