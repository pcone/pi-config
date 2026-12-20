# Can we trace a dispatch to its recorded spend?

### Metadata

- **work_order_id**: WO-2026-115
- **parent_plan_id**: WO-dynamic-lanes, point 3
- **sequence_position**: 1 (evidence before any replay)
- **routed_to**: implement
- **invariant_exhaustiveness**: implicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

### Task and premise

Check whether tfd’s committed dispatches identify their implementers’ ledger rows. The result gates a study of moving starts, not a lane limit. A dispatch is one attempt, not a whole order. A resume can add a completion without adding a dispatch.

Trace the keys from `extensions/subagent-async/{index,spawn,records}.ts` to `extensions/lib/{spend-recorder,spend-attribution}.ts`. Pin the pi-config revision at the start of the UTC window and inspect changes to these producers, `rpc.ts` and `recovery.ts` through the end. Report which keys the tracked versions can produce, not which version ran unless the record shows that. Check the actual id passed on a fresh spawn, the session a resume opens and the order stamp each inherits. If the normal pi spawn and ledger deliberately generate unrelated identifiers, stop `PREMISE FALSIFIED`. The `implementer` key also accepts free text (see WO-2026-609). Non-session labels cannot count as a pi id. Incomplete or conflicting observations are results, not a reason to guess.

### Preparatory refactor

None. Use the [ledger reader](../docs/design/spend-pace.md#ledger) and tfd’s record reader unchanged. The new operation compares their outputs. Neither needs a new writer or a hook. The [register](../docs/investigations/structure-trend.md#refactor-needed-register) closes neither reader.

### Rulings and scope

- [Experiments](../docs/design/experiments.md), owner 2026-12-15, “Yeah agree with all”: record the deciding result before measuring. Owner 2026-12-18: “make sure to vary one variable at a time so the causes are clear”.
- [Attribution](../decisions/external-tools/018-spend-attribution.md), owner 2026-12-09: “(A) Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended).” Use the stamps as written, not names guessed from a prompt.
- Mira’s study design: one project, one fixed window, no policy simulation. No comparison between model families. Do not read or replay the [OpenAI gap](../docs/investigations/openai-ledger-gap-2026-12.md).

### Method

1. Before measuring, commit the Expect section in `docs/investigations/lane-attempts-2026-12.md`. **If an attempt and its ledger rows identify each other uniquely and its record bounds those rows, keep their association for a later replay. Otherwise count the gap and withhold that attempt. If there is no such association, reject this data source for that replay.** Account for excluded work before drawing any conclusion about capacity. Missing data never means free capacity.
2. Add a one-off analysis under `docs/data/`. Read tfd at `8ed596f086883273f236aa845bcaf1a6a4994a8e`. Use a clean local tfd checkout at that revision for its parser. Read the paths from `wo_record.records(ref)` in one `records_core.blobs` batch. Before comparing anything, call `wo_record.validate(content)` on each record. Fail the run on validation errors (path and parser location), missing source or a moved checkout. Pin the linked agent-chat registry revision used by validation. Use `wo_record.parse` and `landing_commits` (including repoints). Extract keys and stamps, never free-text blocks. Keep the checkout read-only (`python3 -B`).
3. For 2026-12-10 through 15 UTC (end excluded: 16 December 00:00), require all six `ledger/<UTC day>.jsonl` files under `spendPaceDir()` before calling `Ledger.parsed`. Its reader treats a missing file as empty. Report `stats` and check `bytesRead` against the complete input sizes so a trailing fragment cannot vanish. Count torn lines outside the parsed total.
   - Count every parsed row and sum its recorded dollars once. Separate `legacy` and `malformed` first. For `attributed`, separate `UNSTAMPED_SEAT` and `BAD_NAME_SEAT`, then select implementer rows by `cls === "subagent" && role === "implement"`. Count the rest as non-implementer.
   - Group each by `planOf(row)` per [Ledger](../docs/design/spend-pace.md#ledger), including malformed rows. An absent plan means `opencode-go`; an invalid name returns `undefined`. Keep those unknown-plan dollars separate. These are recorded events, not a bill or evidence of continuous work.
4. Keep every dispatch in the window and every out-of-window dispatch whose id appears in it. Preserve withdrawals (by dispatch stamp), repeated dispatches, and completion stamps per implementer within each order in record order. Withhold ambiguous withdrawals. Count orphan completions in the window separately, not as dispatches. Distinguish shortened handles from free text; neither can match a full pi id. Include an order’s landing commits separately; do not credit a particular attempt with the landing. A completion stamp records the append, not necessarily process exit. `WO-2026-614` at this tip has a dispatch and three completions for the same implementer. Do not infer work in the gaps.
5. Join on the full implementer session id and the full work-order filename stem from the record’s `work_order`. Check uniqueness against all records before restricting by date. Report disagreements between the keys separately. If a session also has a conflicting or missing order stamp, withhold its association rather than counting just its matching rows. Permit no tie-break by elapsed time or seat. For an eligible match require one consistent seat, at least one matching row, a non-withdrawn dispatch and a nondecreasing sequence in record order from dispatch through every completion, all inside the window. Do not sort away reversals. A whole-second stamp denotes that UTC second: test both edges. Flag spend before dispatch or beyond the final completion second. Keep multiple completions visible; the association does not tell which resume produced each row.
6. Print totals by disposition at both grains (attempts and rows). Show the order, dispatch stamp, seat, completion stamps, recorded spend by plan and order-level landing references for eligible attempts. For gaps, give counts, reasons and amounts where known. Separate unrelated spend from missing matches. Publish only aggregate results and public repo references, no session ids, ledger rows, messages, task text or credentials. Complete the investigation page with the command, pins, data limits and verdicts. Report which conclusions remain impossible, including unrecorded work on branches outside this snapshot.

### Verification

Boundary: run the analysis on synthetic record metadata and fixture day files through its normal comparison and reporting path. Use the production ledger reader. Exercise the pinned tfd reader in the manual run. Do not require another checkout or real usage in the regular suite. Show the mutation that turns each new row red in isolation.

| Case | Result |
|---|---|
| Same order, two distinct implementers, same time | Two attempts. Neither gets the other’s rows. Repeated timestamps do not deduplicate spend. |
| Same id and stem used twice, short handle, non-session label, orphan completion, wrong or absent stem on resume, matching stem only, inherited reviewer spend | No guessed association. Distinguish ambiguity, disagreement, unmatched and unrelated. |
| One dispatch with multiple completions; withdrawal then fresh attempt; withdrawal naming a repeated stamp | One association with all completion stamps. Retraction affects only its target. Withhold all possible targets of an ambiguous retraction. |
| Missing or reversed completion, seat change, no matching spend, crossing a day or the study boundary | Withhold incomplete attempts. Midnight inside the window is not a cut. Keep unmatched rows, including ones for earlier dispatches. |
| First and last millisecond of the stamped seconds; just outside either | Include the entire stamped seconds. Flag out-of-bounds matches, do not silently trim. |
| Empty data, missing day, torn line, trailing fragment, malformed rows with absent, valid and invalid plans, legacy row, zero dollars | Fail on missing days or unread bytes, not on an empty file. Reconcile counts and costs by normalized plan, including excluded rows. |
| Missing or invalid record source, inconsistent totals | Fail the run with the cause. Do not publish a partial result. |

### Prohibitions and report

- No edits to production, tfd, the ledger, existing tests, dependencies or deployment. `git diff --name-status` and a before/after clean status on the parser checkout. No new public interface.
- No session files, spawn metas, requests to a provider, external services or side effects in the study. Show its inputs and `rg -n 'session_log|\.meta\.json|recordSpend|fetch\(|writeFile'` over the analysis. Fixture setup stays separate.
- No independent record grammar or ledger decoder. Report the reader call sites. No time-based join, spend cap, seat count recommendation or attribution of a reviewer’s cost to its implementer. Show the collision rows and reconciliation totals.

Use `agents/implement.md` for the report, checks and reviews. Enumerate producers for both join keys, clock units, resume and recovery semantics, and any inherited attribution. The integrator runs the full gate. The next stage needs evidence linking starts to outcomes before it can estimate a limit’s effect.

### Restart brief, 2026-12-19 — blocked on GPT routing

**Gate: REJECT_AND_REWORK.** Keep `mira-lane-attempts` at `ded3ec6` as unlanded input. The three Go rounds fixed validation cwd, CLI path, completion collisions and a missing stamp-conflict test. Round 3 approved code and approved tests with notes. Integration still found HIGH errors in the association and population. The tracker reports two spawns, not the three rounds. No further Go round. Follow [review handoff](../docs/design/subagent-tools.md#review-completion-and-handoff) (059, owner 2026-12-18 and 19): DeepSeek V4.1 Flash implements and Astra reviews (model-tiers/010, owner 2026-12-20, supersedes Sol for implementation) on a fresh budget after [routing](WO-dynamic-lanes.md#audit-restart-point-3) is available.

**Mira’s replan.** Keep Method 1–6, the original expectation, input pins, verification and prohibitions. Replace the rejected comparison in its worktree. Do not publish interim results. All four synthetic probes of `analyze` returned `reconciliation.ok: true`. Pin them before measuring again:

| Probe at `ded3ec6` | Required contrast |
|---|---|
| One dispatch at second 0, completion at 10, matching spend at 2 and 12. The candidate filter keeps 2 and drops 12 from the attempt. | With just 2 the attempt qualifies. With both, withhold the whole attempt, flag the late row and account for both. Also vary the early edge and seat. |
| Repeat the same id and stem at 12, complete at 14, spend at 2 and 13. Time picks an attempt for each row. | Withhold both even if the intervals do not overlap. Vary which dispatch lacks a completion, falls outside the window or was withdrawn. No date, withdrawal or completion filter can make a repeated key unique. Use a distinct id for the fresh-attempt control. |
| Add an old unrelated dispatch and old orphan completion. Both enter the diagnostics. | Neither belongs in the study counts. Add a window row with the old id: keep its dispatch as outside. Count an in-window orphan against its own order. Separate corpus totals from study totals, including non-session labels. |
| Two orders dispatch at 0. The second withdraws at 1. The global stamp lookup marks both ambiguous. | Only the second loses its dispatch. Check earlier targets within that record before filtering labels. Contrast repeated stamps there, a later dispatch at the same stamp and a non-session target. |

The withdrawal rule is tfd `decisions/work-order-records/002-withdrawn-entry-kind.md` (owner 2026-10-21, amended 22), enforced by `scripts/wo_record.py` in `validate`. Trace: `python3 -B scripts/ruling_trace.py 'withdrawn entry|dispatch stamp|withdrawn dispatch'`.

Separate record-local events from global identity checks and study counts. Keep record order without a numeric stride. Decide identity before checking dates. Compute one disposition for the entire association, with row diagnostics that explain exclusions. Show counts and dollars by normalized plan within each row disposition. Count attempts without reporting a fictitious zero cost. Reconcile against independently counted inputs per plan. Break the totals in a test, not just the resulting Boolean.

Use the ledger’s exported seat constants. Test the CLI with mixed eligible and withheld attempts. Check the parser pin and cleanliness on both sides of the run; a failed git command is not a clean tree. Document how to prepare the pinned inputs without relying on a particular user's worktree paths. Include recovery and producer changes through the end pin. Use `bin/heavy -- bun test` for focused checks, never set `HEAVY_SLOT_HELD` by hand ([commands](../docs/design/commands.md)).
