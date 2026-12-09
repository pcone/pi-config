# Two hermeticity-helper defects that red a correct tree

**order**: WO-triage-44
**issues**: pcone/pi-config#44 (trailing comma), pcone/pi-config#45 (depth literal)
**status**: open

## Task summary

`tests/helpers/hermeticity.ts` reports two false failures on a correct tree:

1. `callSites` (`:249-265`) pushes the text after the last depth-0 comma unconditionally (`:263`), so `spawnSync("bun", [args], { …, env: childEnv() },)` yields an empty final argument, `hasExplicitEnv("")` is false, and the spawn is reported as missing `env`.
2. `:48` asserts `PI_SUBAGENT_DEPTH: "1"` as a literal. `childEnv` (`tests/helpers/subagent-env.ts:75-87`) only deletes `NODE_ENV`, so a depth-2 subagent inherits `"2"` and the row reds.

Both were found by vps-setup while landing agent-chat#22; a local comment at one spawn is carrying defect 1 today.

## Change

1. A final depth-0 argument that is empty after trimming is not an argument: drop it before `hasExplicitEnv` sees it. No other argument is dropped (`f(,b)` keeps its empty first argument, which is a syntax error anyway — do not silently repair it).
2. `:48` asserts the depth is carried through: `process.env.PI_SUBAGENT_DEPTH ?? "1"`.

## Rows

- `tests/hermeticity.test.ts`: the parser accepts `f(a,)` and `f(a, b,)` and still reports a two-argument call with an options object that has no `env`. Red today for the trailing-comma arm.
- The childEnv row passes under `PI_SUBAGENT_DEPTH=2` and under depth 1. Red today at depth 2.
- Keep a row that the `env`-less options object is still reported (the rule must not become toothless).

## Prohibitions

- Do not weaken the explicit-env rule: a spawn with no options object, or options without `env`, still fails.
- Do not change `childEnv` itself.
- No new file; the parser changes in place.

## Tests

`bun test tests/hermeticity.test.ts`, and `PI_SUBAGENT_DEPTH=2 bun test tests/hermeticity.test.ts`, then `bin/test`.
