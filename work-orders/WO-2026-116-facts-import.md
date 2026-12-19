# Keep one binding for the landing test’s failure diagnostics

### Metadata

- **work_order_id**: WO-2026-116
- **parent_plan_id**: agent-chat #45, sibling import census
- **sequence_position**: prerequisite, before checking the pi-config tree with the repaired census
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: trivial
- **review_policy**: required

### Task Summary and premise

Fix [pi-config #91](https://github.com/pcone/pi-config/issues/91) by removing one duplicate import in `tests/work-record-landing.test.ts`. At `712a473` the file imports `withFacts` twice from `./helpers/with-facts.ts`. Both `spawnAndClose` and R1 use the binding. Strict TS parsing rejects the second declaration, not the module it names.

Before editing, parse the file as data with `@babel/parser` 7.29.19, `parse(source, {sourceType: 'module', plugins: ['typescript']})`. Use the local Bun cache for the probe only. Expect `VarRedeclaration` naming `withFacts`. Remove one identical line in memory and parse again. Require success. If either result differs, stop `PREMISE FALSIFIED`.

### Preparatory refactor

None. `rg -n 'withFacts' tests/work-record-landing.test.ts` gives two imports and two uses. The change is the deletion itself. The structure register has no closure on this file.

### Rulings

- [Cross-repo landings](../README.md#agent-chat), [split Q2](WO-agent-chat-split.md#owner-questions), owner 2026-11-30: “Run the other repo's tests”. The import census determines which changes require this gate.
- [Dispatch-tree check](../decisions/subagents/058-refuse-a-dispatch-tree-without-the-order.md), owner 2026-12-12: “Agree”. Preserve its tests and the failure diagnostics.

### Scope and implementation

Mira’s choice: delete the second of the two byte-identical import lines. No other edit. The triage pin at `8e3548a` checks identical lines. Leave it on the triage branch: the permanent strict-parse regression belongs to agent-chat #45’s real `bin/sibling-imports` CLI boundary. Do not add a package, scanner, test, helper, assertion change or script to pi-config.

### Verification and prohibitions

| Case | Required result |
|---|---|
| Duplicate declaration | Base and in-memory reintroduction both fail strict parsing with the named diagnostic. |
| Corrected file | Strict parsing succeeds. One import, two original calls. `env -u LIVE_MODEL_TESTS CHATD_SOCKET=/nonexistent/x.sock bin/test tests/work-record-landing.test.ts` passes. |

Show the `rg` above, `git diff --check` and the one-file, one-deletion diff from the dispatch tip. This is a binding correction, not a recovery path. No parallel checker or source exception. Do not run a full suite or push. Report per `agents/implement.md`; both reviewers inherit the parent model on every round ([sessions/011](../decisions/sessions/011-tooling-operations.md#building-during-a-go-hold)).
