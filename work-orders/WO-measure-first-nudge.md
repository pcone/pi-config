# WO: a daily nudge for measure-first rows past due

Slug-only until dispatch. Status: **plan**, 2026-12-14.

## Ruling carried

- (owner 2026-12-14, at rokusho's terminal: "yeah please, lets do it"), to rokusho's proposal of a register of his data-before-action asks plus a mechanical nudge to each row's carrier when it falls past due. The register is `docs/investigations/measure-first.md`; the rule is APPEND_ORCHESTRATE § Who rules.

## Shape

1. Once a day, a timer on tfd-box reads the register's Open table. A row whose Due is a date before today sends its carrier one DM naming the row, the decision it gates and its `Where`; a carrier with several overdue rows gets one DM listing them.
2. A row whose Due is not a date ("set when stage 3 is dispatched", "two days after deploy") is skipped, and the DM to rokusho lists those rows once a week so they gain a date.
3. A table the reader cannot parse (a missing column, a malformed date) is an error the timer reports to rokusho, never a skipped row.
4. The DMs go through chatd's sessionless `alert` verb with a peer recipient, as `@pi-system` (`docs/reviews/tooling.md` TL1, owner 2026-12-14).

## Preparatory refactor

To be set at dispatch, after counting the register's readers (none today).
