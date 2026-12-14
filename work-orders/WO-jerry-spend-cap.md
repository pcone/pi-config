# WO-jerry-spend-cap: the plan's cap outranks the estimate

Status: **landed**, 2026-12-14 (`ad6c8f9`). Sequence 3 of 3 of `work-orders/WO-jerry-spend.md`: Mechanism §4, with §3's row already landed by `WO-jerry-spend-calibrate`.

### Metadata

- **work_order_id**: WO-jerry-spend-cap
- **parent_plan_id**: WO-jerry-spend
- **sequence_position**: 3 of 3
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: When the provider refuses a call at the plan's cap, record the refusal with its time; the footer then shows `cap` for each window until that window passes, and a cap seen while the estimate was under 90% records a calibration miss with the gap.

**Goal**: the `openai` row and `status` never show an estimate while the provider is refusing: a recorded cap wins. A cap that arrived while the highest window estimate was under 90 leaves a miss record naming the gap.

### Premise

A refused request reaches an extension as an assistant message at `message_end` with `stopReason: "error"` and `errorMessage` carrying the provider's text, so the cap can be read with no new hook and no extra call. Probe: `rg -n 'stopReason' /home/agent/.local/lib/node_modules/@earendil-works/pi-coding-agent/docs/message-types.md` (the `AssistantMessage` shape) and `pi.on("message_end")` in `extensions/lib/spend-recorder.ts`. If a refused request does not reach `message_end` with `errorMessage` set, stop with `PREMISE FALSIFIED` and show what a refused request does emit. `subscription_sharing_usage_unavailable` counts with `subscription_sharing_usage_limit_exceeded`: `work-orders/WO-jerry-spend.md` § What the provider exposes lists both as the cap.

### Preparatory refactor

**`none`.** `planMeter` (`extensions/lib/spend-pace/estimate.ts`) already has one home per fact this order reads; the cap is one more state file read in it and one more field on `WindowMeter`. Producers counted: one meter (`planMeter`), one row reader (`openaiFooterSnapshot`), one renderer (`renderQuotaSnapshot`), one recorder hook (`message_end`). No second path.

### Rulings

- Owner 2026-12-14, `$bIgXmKfF_SL_EzSITO31UgcZ0uHjnKreJrW8F8238vs`: the calibrated token estimate, shown in the footer.
- Owner 2026-12-14, question SL14 (`docs/reviews/spend-and-lanes.md#SL14`) — Jerry stops at the cap; `work-orders/WO-jerry-seat.md` step 5 is the seat's behaviour. This order only measures and shows the cap.
- Order `work-orders/WO-jerry-spend.md` § Mechanism 4: "The cap error records a cap reading with the time. The row then shows `cap` until the window's reset, whatever the estimate says. A cap seen while the estimate is under 90% logs a calibration miss and shows the gap."
- Order § What the provider exposes: "At the cap: a `response.failed` with `subscription_sharing_usage_limit_exceeded`, or `subscription_sharing_usage_unavailable`". "Not in code: the percentage used."
- **Author's choices** (orchestrator, this dispatch; record them in the design doc as choices, not rulings):
  - "Until the window's reset" is read per window: a cap marks every window of the plan, and each window's mark clears one span after the cap was seen — the same trailing span § Estimate defines, because the plan publishes no reset instants (§ Estimate).
  - The miss compares the **highest** window estimate at cap time with 90, and names that window: a 5-hour cap says nothing about the week, so a low weekly estimate beside a near-full 5-hour one is not a miss. No window carrying an estimate is no miss: there is nothing to compare, and § Estimate already names that state.

**Rejected alternatives**: none the owner rejected for this order.

### Scope

**Invariants**:
- No change to how a request is admitted: `extensions/spend-pace.ts` is untouched and `openai` is never held (order Prohibitions).
- The recorded turn row for the refused message is unchanged: `message_end` still records it, exactly as it does for any metered plan.
- No network call.
- The Go plan's row, its cap patterns (none) and its estimate windows (none) are unchanged.
- The estimate itself: a cap does not rewrite the meter's `percent`, `dollars` or `calibratedAtMs`.

**Files expected to change**:
- `extensions/lib/spend-pace/config.ts` — `MeteredPlan.capErrors`; the openai row's two patterns, the Go row's empty list.
- `extensions/lib/spend-pace/state.ts` — `Cap`, `CapMiss`, `readCap`, `writeCap` (`<dir>/cap/<plan>.json`).
- `extensions/lib/spend-pace/estimate.ts` — `WindowMeter.capped`, `PlanMeter.miss`; the cap read and the miss computation at cap time; `recordCap`.
- `extensions/lib/spend-recorder.ts` — the cap check in the `message_end` hook.
- `extensions/lib/quota.ts` — `capped` on a window part; `cap` in place of the percent.
- `extensions/lib/spend-pace/source.ts` — the capped part's shape.
- `extensions/lib/spend-pace/cli.ts` — `status`'s cap line and miss.
- `docs/design/spend-pace.md` — § Estimate gains the cap and the miss.
- `tests/spend-pace-cap.test.ts` (new), plus rows in `tests/spend-pace-cli.test.ts` and `tests/spend-pace-footer.test.ts` if the existing shapes need a capped case (add, never edit).

**Files to read (reference only)**:
- `extensions/lib/spend-pace/estimate.ts`, `state.ts`, `source.ts` — the shapes this order extends.
- `extensions/lib/spend-recorder.ts` — the `message_end` hook and the `spend` call beside it.
- `tests/spend-recorder.test.ts` — the fake-`pi` harness the cap row can drive; `tests/spend-pace-core.test.ts`'s row 6 for calling a registered hook directly.

**Files NOT to modify**:
- `extensions/spend-pace.ts` — the gate.
- `tests/spend-pace-estimate.test.ts`'s existing rows — add rows, change none.
- Any existing test row: if one must change, stop with `PLAN MISMATCH` and name it.
  - **Four named exceptions (owner, 2026-12-14, `$ZGKK7jw36OmPZ0Yf0tFsSGVpkJCqt3smD3pKGvU6QKw`).** The rows that pin a whole shape take this order's new fields: the two plan rows in `tests/spend-pace-plans.test.ts` take `capErrors`, and the two meter rows in `tests/spend-pace-estimate.test.ts` take `capped: false`. Every other expectation in each row stands (question SL17, `docs/reviews/spend-and-lanes.md`).

**Out of scope**: any hold on `openai`; anything Jerry does at the cap; a cap's effect on the Go plan.

### Prohibitions

- No hold on `openai`: `git diff --stat <base> HEAD -- extensions/spend-pace.ts` is empty.
- No network: `rg -n 'fetch' extensions/lib/spend-pace/estimate.ts extensions/lib/spend-pace/state.ts` → 0.
- No hard-coded error text outside the table: `rg -n 'subscription_sharing' extensions/` finds both patterns only in `METERED_PLANS`.
- No second miss rule: `rg -n '90' extensions/lib/spend-pace/estimate.ts` shows the one comparison, as a named constant.

### Implementation Specification

**1. The table.** `MeteredPlan` gains `capErrors: readonly RegExp[]`. The openai row: `[/subscription_sharing_usage_limit_exceeded/, /subscription_sharing_usage_unavailable/]`. The Go row: `[]` — Go reports no cap to pi, and the empty list is the table's answer, not a default.

**2. Cap state.** `<dir>/cap/<plan>.json`, written whole (`replaceFile`), read by `readCap`:

```ts
export interface CapMiss { window: WindowName; estimate: number; gap: number }
export interface Cap { at: number; estimates: Partial<Record<WindowName, number>>; miss: CapMiss | null }
export function readCap(dir: string, plan: PlanName): Cap | undefined;   // no file: undefined
export function writeCap(dir: string, plan: PlanName, cap: Cap): void;
```
`estimates` holds each window's percent at the cap instant, for the windows that had one. The file is the latest cap only; an earlier cap is replaced.

**3. Recording.** `recordCap(dir, plan, now)` computes the meter, writes the cap, and returns it. The recorder's `message_end` hook calls it **before** recording the turn, when the message is an assistant message whose provider's plan lists a pattern matching `errorMessage` and `stopReason === "error"`. The turn row is still recorded, unchanged. A cap does not throw into the turn's path: a failure to write the cap is warned once (`warn(…, "error")`), like the fleet compaction path, because the provider's refusal is the caller's real error.

**4. The miss.** At cap time: the highest `percent` among the plan's non-null window estimates. At or above `CAP_MISS_UNDER` (90, a named constant in `config.ts`) → `miss: null`. Under it → `miss: { window: <that window's name>, estimate, gap: WINDOW_PERCENT - estimate }`. No window with an estimate → `miss: null` (nothing to compare).

**5. The meter and the row.** `planMeter` reads the cap and sets, per window, `capped: now - cap.at < <that window's spanMs>`. `planMeter` also carries `miss: CapMiss | null` (the cap's, while any window is still capped). `openaiFooterSnapshot` emits a capped window as `{ kind: "window", label, capped: true, dropOrder }` — no `usedPct`, no `estimated`, so the row shows `5h:cap` in the error colour and no `~`, whatever the estimate says. A window whose cap has passed shows its estimate or its dollars again.

**6. `status`.** A capped window's line replaces the estimate's:

```
openai 5h: cap since 2026-12-14T10:00:00.000Z, 20m ago
openai 7d: ~41%, calibrated 3h ago (owner event $…), $12.30 over the window
miss: openai weekly at 88%, 12 points under 100 (calibration miss)
```
The `miss:` line prints only while a window is still capped and the cap carries a miss. An uncalibrated capped window keeps § Estimate's uncalibrated wording with `cap` added: `openai 5h: cap since <iso>, 20m ago; uncalibrated, $6.40 spent`.

**Required test boundary**: the recorder's registered `message_end` hook, driven directly with a synthetic `AssistantMessage` (the boundary `tests/spend-pace-core.test.ts` row 6 uses), for the recording; `planMeter` and `refreshQuotaNow` + the rendered string for the row; `runCli` for `status`.

**Behavior and failure matrix** (each row is a test; each is red under its named mutation):

| case | expectation | mutation |
|---|---|---|
| the table's patterns | the openai row lists both patterns and the Go row lists none; both are matched by `errorMessage` text, not by model | put the patterns on the Go row |
| a cap is recorded | a synthetic error message naming `subscription_sharing_usage_limit_exceeded` on `openai` writes `cap/openai.json` with `at`, the windows' estimates, and records the turn row too | drop the cap write |
| a non-cap error is not | an assistant error with any other `errorMessage` writes no cap file | match any `errorMessage` |
| cap outranks the estimate | a calibration giving a 96% 5-hour estimate plus a cap 10 min old renders `5h:cap`, and the estimate is still 96 in the meter | render `~96%` |
| the cap passes with its window | at `now = cap.at + 5 h` the row shows the 5-hour estimate again while the 7-day cap still holds | clear all caps at once |
| the miss records the gap | estimates 60 (5 h) and 88 (7 d) at cap time give `miss: {window: "weekly", estimate: 88, gap: 12}` | compare the average, or name the 5-hour window |
| no miss at or above 90 | a 92% 5-hour estimate at cap time gives `miss: null` | compare with `>` on 90 instead of `>=` |
| uncalibrated caps | no calibration at cap time gives `miss: null` and the row shows `5h:cap` | throw, or record a miss of 100 |
| `status`'s cap line and miss | the lines above, and no `miss:` line once the window's cap has passed | print the miss unconditionally |
| the Go row is untouched | `tests/spend-pace-footer.test.ts` and the Go rows in `tests/spend-pace-estimate.test.ts` pass unedited, and a cap file for `openai` changes nothing for `opencode-go` | read the cap for every plan |

**Integration contract**: `estimate.ts` imports `state.ts` (new), `config.ts`, `ledger.ts`; `source.ts` and `cli.ts` read `planMeter` only. `quota.ts` gains one optional field on the window part; the renderer's ladder is unchanged.

### Invariants

**Cross-file conventions**: state files are written whole and published; a malformed one throws naming it; a named constant for 90 sits in `config.ts` beside the other numbers.

**Default values to preserve**: `WINDOW_PERCENT` 100; the Go ladder; every existing `status` line and the row's parts for uncapped windows.

**Ordering assumptions**: the cap's estimates are taken at the cap instant, before the window moves; a later calibration does not rewrite a recorded miss.

**Error handling**: a missing cap file is the state § Estimate names (`capped: false` throughout), not a default; a malformed one throws; a cap write failure is warned once and does not fail the caller's turn.

### Verification Criteria

- `bin/test tests/spend-pace-cap.test.ts tests/spend-pace-estimate.test.ts tests/spend-pace-cli.test.ts tests/spend-pace-footer.test.ts tests/spend-pace-plans.test.ts tests/spend-recorder.test.ts tests/spend-pace-core.test.ts tests/footer-quota-characterisation.test.ts` — green.
- The two import smokes of the previous order exit 0.
- Every matrix row red under its named mutation, run alone.

### Structural Risks

- [ ] **Test surface**: the cap comes through the registered hook, not by calling `recordCap` in the test.
- [ ] **Recovery logic**: a failed cap write leaves the turn recorded and reports once.
- [ ] **No unrequested changes**: no hold, no Go change, no rewrite of the estimate.
- [ ] **No parallel path**: one cap read in `planMeter`, one miss computation, one renderer.

### Context

**Prior work orders completed in this plan**: `WO-jerry-spend-plan-table` (the table, the plan-tagged row) and `WO-jerry-spend-calibrate` (`planMeter`, the calibration state, `calibrate`, the `openai` row, `status`'s estimate lines).

**Upcoming work orders**: none in this plan.

### Completion Report Format

status / invariant_exhaustiveness / files_modified / tests (each new row with its red-turning mutation) / structural_checks (each prohibition with its output, then the four shared risks) / deviations_from_spec (`none` alone or a list) / assumptions_made / unexpected_changes / issues_encountered / test_coverage / adversarial_reviews / review_cap_reached.
