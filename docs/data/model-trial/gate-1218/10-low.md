**Code Review Report**

**Work Order:** WO-2026-518 (stage 4)
**Round:** — (blind landing review at `85f096c22`)
**Implementer:** subagent-bf0de8c5-67b0-4db5-997a-da1ceedef93d
**Verdict:** **REJECT_AND_REWORK**

### Order items

| item | status | evidence |
|---|---|---|
| Stage 4 mechanism 1 — keep predicate reaches the call site | departed (no departure id; only a `## debt` entry) | `rg -n 'keep_set' codegen/src/codegen -g '!*tests*'` shows no call-site consumer; the copy lane remains clobber-driven. |
| Stage 4 mechanism 2 — MM87 lifetime comparison | departed (no departure id) | No comparison added at the copy lane. |
| Stage 4 mechanism 3 — fresh-fill node / `slice_fill` | met, except W518-Q7 | Node emitted at `annotator/functions.rs:9096`; dispatch arm removed; lowering allocates from node operands at `arrays.rs:1824`. |
| W518-Q6 — four keep rows red on the node commit | departed | No keep rows added; only `slice_fill_zero_length` at `tests/fixtures/slices.cases:1359`. |
| W518-Q7 — registry `#keeps value`, read by node | departed | Registry entry still markless at `builtin_registry.rs:215`. |
| Prohibition — no new user surface / no second path | met | No new `@builtin`; `"slice_fill"` builtin dispatch arm removed. |
| Prohibition — do not migrate buffer trio / other rows | met | Untouched. |
| Acceptance E/F/G | departed | Steps 1–2 and their rows are absent. |

### Pass 1–2 (brief)

- Spec compliance: **FAIL** — steps 1–2, the four keep rows, and W518-Q7 are not implemented. The node itself is exhaustive against the per-kind classifications, and the `"slice_fill"` builtin path is gone.
- Files/invariants: node facts are threaded consistently; `for_each_child` and child walkers cover `count` and `value`.
- Build verification: `trusted-output` — per trial instructions I did not build or run tests; the record's gate reports the suite green at base apart from the two named mainline reds.
- Probes: none run (trial adaptation forbids building/running). The code reasoning below identifies a regression without executing it.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | **HIGH** | **Landing the fresh-fill node without the keep mechanism ships the silent dangling-read regression W518-Q3 described.** `SliceFill` is classified `Allocation::FreshClaim` / `Arena::Allocation` (`escape_analysis.rs:2864`), so `scope_expr_needs_arena` now returns `!escapes_scope` for a fill (`escape_analysis.rs:2155-2164`) and gives an inner block its own `scope_arena`. A non-escaping inner fill allocates its pattern claim there; an outer escaping fill allocates its result from `arena_caller` via `scope.alloc_arena(escapes_scope)` (`arrays.rs:1824-1826`) and stores slice pointers to the inner claim. `facts.rs:373-375` states the keep only as metadata, and `keep_set` has no call-site consumer (`rg` shows only derivation/tests), so nothing copies or relocates the kept claim. On the W518-Q3 program (`docs/reviews/owner-review-wo-2026-518.md:54-58`), the inner block's arena is freed while the result points into it; the recorded measurement is base `[[5,5],[5,5],[5,5]]` twice vs tip `[[9,9],[9,9],[9,9]]` the second time. W518-Q3 explicitly rejected option (b) — "Land the node with the keep stated and unenforced … it ships a silent dangling read". A debt entry does not mitigate a live miscompile. | `codegen/src/codegen/expression/arrays.rs:1824-1847`; `codegen/src/typed_ast/escape_analysis.rs:2155-2164`; `codegen/src/codegen/direct_fn_metadata/facts.rs:373-375` |
| 2 | **HIGH** | **W518-Q7's ruled registry mark is missing, and the code comment claims it exists.** W518-Q7 was ruled "(a) Registry mark, read by the node": "the slice-fill registry entry gains the `#keeps` mark on its fill value, and the fresh-fill node reads its keep from that entry; the annotator states no second copy" (`docs/reviews/owner-review-wo-2026-518.md:206-209`). The registry entry is still `"slice_fill", source: r#"{T: type} => (n: u32, value: T) -> [T] => @builtin("slice_fill")"# }` — no `#keeps value` — while `facts.rs` adds a separate node-side statement and comments "the registry's `#keeps value` on `slice_fill`, read here as the node's own fact (W518-Q7)". The cited mark does not exist and the node does not read the registry. | `codegen/src/codegen/builtin_registry.rs:215`; `codegen/src/codegen/direct_fn_metadata/facts.rs:370-375` |
| 3 | **MEDIUM** | **`ir/ref_form.cases` pins were weakened from full instructions to independent substrings.** The test runner matches `ir_contains` by substring over the whole IR (`tests/run_tests.py:2877`). Changing `%off_stripped = and i32 %slice_base, 2147483647` / `%off_tag = and i32 %slice_base, -2147483648` into four lines `%off_stripped = and i32`, `%off_tag = and i32`, `2147483647`, `-2147483648` no longer pins that the mask constants are operands of those two instructions (either constant may appear anywhere else in the IR). The commit message's reason ("without its SSA number") is also not what the old pattern contained: `%slice_base` was a named value, not an SSA-numbered register. Pin the new full instruction lines instead of splitting tokens. | `tests/fixtures/ir/ref_form.cases:261-265` and `:283-287` |
| 4 | **LOW** | **Formatting damage across the inserted match arms.** Multiple files have two arms collapsed onto one line, e.g. `| TypedExpressionKind::SliceToString { .. }            | TypedExpressionKind::SliceFill { .. }`, which is not rustfmt output (`cargo fmt` was not run). Same pattern in several other files. | `codegen/src/typed_ast/annotator/expressions/assign.rs:122` (also `alias_collapse.rs:339`, `grants.rs:569`, `overload.rs:885`, `scope.rs:2377`, `tco.rs:481`, `handler_state_thread.rs:1028`, `return_slot_placement.rs:122`, `return_slot.rs:1425`) |
| 5 | **LOW** | **Record and snapshot claim the name-list entry was deleted; it is still present.** The gate says "the builtin dispatch arm and name-list entry deleted", and the structure-trend snapshot says "the builtin dispatch arm and the name-list entry go". `name_resolution.rs:636` still lists `"slice_fill"`. The work order says the name-list entry stays because the name still resolves, so the code is right and the records are wrong. | `work-orders/records/WO-2026-518.md:1984-1985`, `docs/investigations/structure-trend.md:607-609` vs `codegen/src/typed_ast/annotator/expressions/name_resolution.rs:636` |

### Verdict rationale

The fresh-fill node and its exhaustive per-kind wiring are present, but the landing ships the exact dangling-read state W518-Q3 rejected: an inner block's fill claim is now allocated in that block's `scope_arena` while an escaping outer fill's result points into it, and the keep is metadata only with no call-site consumer. W518-Q7's registry `#keeps` mark is also absent, with a comment claiming a mark that does not exist. These are not disclosed-gap issues that debt can carry — they are a silent miscompile and a violated owner ruling.

### Re-review required

**yes** — the fix requires implementing the keep predicate and MM87 lifetime comparison/copy across the call site and callee shapes, plus the registry mark; this is interacting logic, not mechanical.

### Rework instructions

1. Do not land the node without its keep enforcement. Either land steps 1–2 (the keep predicate reaching `maybe_runtime_copy_for_claim_arg` in place of the clobber predicate for kept claim-typed arguments, plus MM87's lifetime comparison using `call_copy_arena`) in the same landing, or revert the annotator emit so `@builtin("slice_fill")` continues producing the previous lowering until steps 1–2 land.
2. Add the four keep rows from W518-Q6 (and the no-redundant-copy / no-always-copy IR rows and W518-Q2 size row), including the W518-Q3 nested-fill shape, so the dangling-read case is pinned against the fixed behaviour.
3. Add `#keeps value` to the `slice_fill` registry entry at `codegen/src/codegen/builtin_registry.rs:215` and have the node read its keep fact from that registry entry rather than restating it in `facts.rs:370-375`; remove the false comment.
4. Restore exact `ir/ref_form.cases` instruction pins (update the operand name if it changed, rather than splitting the constants onto separate substring lines).
5. Run `cargo fmt` so the inserted arms are formatted; correct the record/structure-trend claims about the name-list entry.

### Notes for orchestrator

- The `## debt` entry records missing steps 1–2 as mere remaining work, but omits that the node commit itself activates the W518-Q3 use-after-free. Treat this as a correctness regression, not deferred scope.
- The landing also carries unrelated warning-baseline paydown edits in `expression.rs` (the `overrides` loop) required by the touched-file ratchet; harmless, but worth noting in the record.
