# WO-2026-114-guidance-example-freeze — freeze test semantics, keep failing examples, state rules in one sentence

> **Lane**: pi-config, agent instructions + work-order template + decision record. Documentation only; no production code.

### Metadata

- **work_order_id**: WO-2026-114
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: small
- **review_policy**: skip — agent instructions, template and decision records only; no production or executable behavior changes.
- **order_source**: owner 2026-12-17 UTC, chat `$Qx7P9iZJKtIY4vcEjOyTmYVUNTekqwmziBe4i901ceo`: "This is good general guidance - put it in pi-config when it's final rather than just the memory repo", approving `$GC6VyMSJN-dNgy-SjcLGjlEysA1-rLeYk7MvjD_EUg8`.

### Task Summary

**One-sentence description**: Land the owner-approved implementation and review guidance from WO-2026-009's overfitting loop in pi-config's implement/reviewer instructions and work-order template, with a decision record.

**Goal**: Implementers keep the failing example and fixture builders intact, pin it red, add a one-fact contrast, and state the rule in one sentence; reviewers check frozen test semantics and probe neighboring/held-out cases; work orders fold failing rows and changed-existing-case reporting into the existing matrix.

### Change

1. **`agents/implement.md`**
   - In step 1 (invariant enumeration), require a one-sentence rule before coding, keeping a motivating failing example and shared fixture builders/setup intact: pin it red at base, add a contrasting case changing one relevant fact, name the invariant and the evidence the code uses to distinguish the cases, and fix the rule at its source. If two inputs are indistinguishable to the code but need different outputs, stop with `PREMISE FALSIFIED` and both examples.
   - In step 2, freeze test semantics, not lines: never change an existing test case's inputs, fixture text or setup to make a fix pass; any change to an existing case or fixture is a departure unless the work order, contract or a ruling authorizes it; preserve the original stimulus as a regression where it remains valid; report every modified/deleted existing case old→new with its authority in `test_coverage` (no second matrix).
   - In the completion report `test_coverage` description and format line, put the failing-example row first and list changed/deleted existing cases old→new with authority.
   - In the review loop cap section, say a non-converged loop is a partial result and the rule is replanned, not patched a fourth time (cap already 3 rounds).
2. **`agents/review-tests.md`**
   - Require a base→tip diff over tests/fixtures and listing of every modified/deleted existing case or fixture. Any change to an existing case or fixture is a departure/HIGH unless the work order, contract or a ruling authorizes it; preserve the original stimulus as a regression where valid.
   - Add a rule-not-example lens: a branch keyed to a listed example's literal value, or not derivable from the work order's one-sentence rule, is HIGH; probe neighboring and held-out cases outside the matrix and report any missing row.
   - Add an `Existing cases changed (base→tip)` output field (none when untouched), keeping the existing coverage matrix as the only matrix.
3. **`agents/review-code.md`**
   - In Pass 3, add a rule-not-example item: a branch keyed to a listed example's literal value, or a rule not derivable from the work order's one-sentence rule, is HIGH; probe neighboring/held-out cases outside the matrix and report a case no row covers as a missing row.
4. **`skills/work-order-template/SKILL.md`**
   - Under Required test boundary / Behavior and failure matrix, fold in: freeze test semantics not lines; keep each reported failing example intact with fixture builders/setup; pin it red and add a one-fact contrast row; state the rule in one sentence plus the evidence the code uses; indistinguishable inputs needing different outputs stop `PREMISE FALSIFIED`; branches keyed to an example's literal value are HIGH. Keep one matrix (failing rows first; no second matrix).
   - Update the completion-report `test_coverage` summary to put the failing row first and list changed/deleted existing cases old→new with authority.
5. **Decision record** `decisions/subagents/061-example-freeze-and-rule-first.md` (owner-approved guidance, cites `$Qx7P9iZJKtIY4vcEjOyTmYVUNTekqwmziBe4i901ceo` and proposal `$GC6VyMSJN-dNgy-SjcLGjlEysA1-rLeYk7MvjD_EUg8`, WO-2026-009 evidence, rejected alternatives if any), plus a `decisions/subagents/README.md` active row 061.
6. Commit the work order file itself with the docs changes.

### Scope / Prohibitions

- Documentation only: `agents/implement.md`, `agents/review-tests.md`, `agents/review-code.md`, `skills/work-order-template/SKILL.md`, `decisions/subagents/061-example-freeze-and-rule-first.md`, `decisions/subagents/README.md`, `work-orders/WO-2026-114-guidance-example-freeze.md`.
- No production code, tests, harness, model, or unrelated guidance changes. No new review form/field beyond the one output line named above; no second coverage matrix.
- Do not rewrite existing guidance unrelated to these rules.

### Verification

- `bun test tests/discover-agents-cache.test.ts tests/agents-reviewer-kind.test.ts tests/work-order-policy.test.ts tests/work-order-policy-wiring.test.ts` — pass.
- `git diff --check` — clean.
- `rg -n 'Freeze test semantics|failing example|one-sentence|indistinguishable|held-out|Existing cases changed|PREMISE FALSIFIED' agents skills/work-order-template/SKILL.md decisions/subagents/061-example-freeze-and-rule-first.md` — every rule landed in its named files.
- Do not run the full suite; the pusher runs it.

### Completion Report Format

Standard: status / invariant_exhaustiveness / files_modified / tests / structural_checks / deviations_from_spec / notes_for_orchestrator. State `review_policy: skip` in notes.
