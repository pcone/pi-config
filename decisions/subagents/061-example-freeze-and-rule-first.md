---
title: "Freeze test semantics, keep the failing example, and state the rule in one sentence"
type: decision
status: accepted
date: 2026-12-17
---

# Freeze test semantics, keep the failing example, and state the rule in one sentence

**Ruling (owner, 2026-12-17 UTC, chat `$Qx7P9iZJKtIY4vcEjOyTmYVUNTekqwmziBe4i901ceo`):** "This is good general guidance - put it in pi-config when it's final rather than just the memory repo", approving proposal `$GC6VyMSJN-dNgy-SjcLGjlEysA1-rLeYk7MvjD_EUg8`. Recorded in [WO-2026-114](../../work-orders/WO-2026-114-guidance-example-freeze.md).

**What.** Implementers state the new rule in one sentence before coding. They keep the motivating failing example and its shared fixture builders/setup intact, pin it red at the base, add a contrast changing one relevant fact, name the invariant and the evidence the code uses to distinguish the cases, and fix the rule at its source. Inputs indistinguishable to the code but needing different outputs stop `PREMISE FALSIFIED` with both examples.

Test semantics are frozen, not lines. An existing case or fixture changes only when the work order, its contract or a ruling authorizes it; the original stimulus stays as a regression where it remains valid. Changed or deleted cases are reported old→new with authority in the sole `test_coverage` matrix, failing row first. A non-converged 3-round review is partial: replan the rule, do not patch it a fourth time.

Reviewers read the base→tip diff over tests and fixtures and list every changed or deleted case. A branch keyed to a listed example's literal value, or a rule not derivable from the work order's one-sentence rule, is HIGH. Both reviewers probe neighboring and held-out cases outside the matrix and report uncovered cases as missing rows. The work-order template carries these rows in its one behavior matrix; it adds no second matrix.

**Why.** WO-2026-114 records this as the owner-approved guidance from WO-2026-009's overfitting loop. A changed fixture or a literal-keyed branch can turn a failing example green without making the rule true. Keeping the stimulus, adding a one-fact contrast and probing outside the matrix put the rule under test.

**Rejected.** Keeping the guidance in the memory repo only. The owner directed it into pi-config. No other rejected alternative is recorded in the exchange.
