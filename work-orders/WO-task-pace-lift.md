# WO-task-pace-lift — an owner lift scoped to one work order

Status: **ready**, 2026-12-18. Integrator: rokusho.

## Ruling

Owner 2026-12-18 (`$jlnb6DANSs0-RA3mgB1y5MShy5NbFqrHX8IoVWW2uC8`): "can we lift the spend pace just for this investigation". Told that a lift is global and releases every held session, the owner answered (`$E-KcUVUp1m2eyUsjTGT534wdyHxrP-Oqh-HG4l2z0sw`): "yeah we should add single task pace bypasses".

Recorder's reading (rokusho): the task is the work order a process spends for, the `wo` already on every ledger row (`docs/design/spend-pace.md` § Ledger), because that attribution already reaches seats and their subagents. The CLI shape below is the recorder's; the owner approved the feature, not the flag names.

## Change

1. **State.** A task lift is `{until, ownerEvent, at}` keyed by work order in `task-lifts.json` beside `override.json` (`extensions/lib/spend-pace/state.ts`): `readTaskLifts`, `writeTaskLift`, `clearTaskLift`. A malformed file throws, as `readLift` does. A key must pass the ledger's `isName` (`ledger.ts`).
2. **Gate.** `PaceState` gains `taskLifts: Record<string, number>` (work order → `until`), filled in `composePace` (`compose.ts`). `admit(state, cls, wo, now)` and `gateFor(pace, cls, wo, now)` take the request's work order (`string | null`). A request goes when the global lift is in force, or when `wo` is not null and `taskLifts[wo]` is later than `now`; otherwise the class limits apply as before.
3. **Callers.** `awaitAdmission` (`hold.ts`) takes `wo` and passes it. The extension (`extensions/spend-pace.ts`) passes the process's work order from `seatWoOf` (`extensions/lib/spend-attribution.ts`), the one home of that rule; a process whose attribution throws passes `null`. `status` (`cli.ts`) evaluates classes with `wo` `null`.
4. **CLI.** `lift <duration> --owner-event <event id> --wo <work order>` writes a task lift, with the same duration and event-id rules as the global lift. `restore --wo <work order>` removes one. `status` prints a `task lifts:` line: each lift as `<wo> until <iso>` (with `(expired)` when past) and its owner event, or `none`.
5. **Docs.** `docs/design/spend-pace.md`: the lift rule in § Classes and admission, and the `lift`, `restore` and `status` bullets in § Owner surface. State the rule and the reason (a global lift releases every held session).

Preparatory refactor: none. `admit` is the one gate and `gateFor` its one caller path (`rg -n 'gateFor\(|admit\(' extensions --glob '!*.test.ts'`: compose.ts, hold.ts, cli.ts at 2026-12-18); the change adds a parameter, not a second path.

## Acceptance rows (each shown red by reverting its part)

- `admit` with a task lift in force for `wo` lets that `wo` go past every class limit; another `wo` and `null` stay held; an expired task lift holds.
- `awaitAdmission` passes `wo` through: a held request with a matching task lift is admitted.
- CLI: `lift 2h --owner-event $x --wo trial-a` writes `task-lifts.json`; a missing event id, a bad duration, a duration over 7d and a bad name are refused and write nothing; `restore --wo trial-a` removes only that key; `status` prints the line.
- A malformed `task-lifts.json` throws, naming the file.

No real timers (inject `now`), no real model calls, `CHATD_SOCKET=/nonexistent/x.sock` for any test run.
