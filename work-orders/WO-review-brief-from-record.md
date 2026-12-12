# WO-review-brief-from-record — the harness writes the reviewer's brief from the record

Status: **draft**, 2026-12-12. Integrator: vps-setup.

## Ruling

[060](../decisions/subagents/060-review-briefs-carry-the-record-only.md) (owner 2026-12-12). A review brief carries the order at the tip, the owner rulings dated after dispatch that name the order, and the whole diff. It carries nobody's account of the work. The harness, not the dispatcher, writes it. Each round is a fresh blind review.

## Mechanism

1. **The spawn refuses free text for a reviewer.** In `extensions/subagent-async/index.ts`, a spawn whose agent has a `reviewerKind` takes `workOrder` (an existing param) and no `task`. A spawn with task text fails loudly, naming this order. Make `task` optional in `SubagentParams`, required for every non-reviewer agent. Keep that rule in one place, the spawn's param check.
2. **The harness renders the brief from one template.** It renders from these inputs and no others:
   - the order's path, read at the tip;
   - the base: the commit the implementer was dispatched from. Read it from the implementer's own spawn record, never from the dispatcher's words. If no record holds it, the spawn fails;
   - the tip: the worktree's HEAD plus its uncommitted state, which reviewers already share (`isolate: false`);
   - rulings after dispatch: registry rows and decisions dated after the base that cite the order's path or id. Use the repo's ruling-trace tool where it has one (tfd: `scripts/ruling_trace.py`). The template lists them by pointer;
   - the role checklist path (`agents/review-code.md`, `agents/review-tests.md`).
3. **The reviewer reads no records.** `agents/review-code.md` and `agents/review-tests.md` forbid reading the implementer's records (`work-orders/records/`) and session transcripts. Registry rows and decisions stay readable.
4. **Rounds are fresh.** Each round renders the same template at the new tip. No earlier round's findings go in. The loop controller ([006](../decisions/subagents/006-review-loop-control.md)) compares rounds.

## Preparatory refactor

Count the places that build a reviewer's task text today (`rg -n 'review-code|reviewerKind' extensions/ agents/`). If more than one, funnel them into the one renderer first, behind characterization tests.

## Acceptance

- A reviewer spawn with `task` text fails, and the message names this order.
- A reviewer spawn with `workOrder` gets a brief that equals the template rendered from the five inputs. The row pins the exact text for a fixture order with one later ruling, and it goes red if any input is dropped.
- Two rounds at different tips render briefs that differ only in the tip and the rulings.
- A non-reviewer spawn without `task` fails.
- The review checklists carry the no-records rule.

## Prohibitions

- No free-text field the dispatcher fills reaches the reviewer's prompt, whatever its name.
- No fallback base. A missing dispatch record fails the spawn.
