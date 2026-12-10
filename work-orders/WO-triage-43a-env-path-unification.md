# One home for the env-override rule: `envOverride` in `extensions/lib/env-path.ts`

**order**: WO-triage-43a
**carrier for**: the MEDIUM in WO-triage-43's review (`spendPaceDir()` vs `absoluteEnvPath()`), and the LOW that `bin/heavy_slot.py`'s `scratch_path()` still answers a blank `HEAVY_SCRATCH` with a default
**status**: open, not yet dispatched
**depends on**: WO-triage-43 (landed at `ad0a8c7`) — this order must not re-open its rows
**amended 2026-12-10**: WO-triage-43 performed this order's Changes 1 and 2, and landed a three-argument helper, so both are struck below and Change 3 is re-specified against the signature that exists.

## What this order is for

Two places answer "an env var names a directory": `absoluteEnvPath()` (`extensions/lib/env-path.ts:9-14`, which throws `UnusableEnvPathError` for unset, blank, relative and NUL-containing values) and `spendPaceDir()` (`extensions/lib/spend-pace/index.ts:31-35`, added by #43, which throws only for blank and keeps a default). A third, `requestLogDir()`, gained the blank rule in #43 too. Each new caller writes the rule again.

`absoluteEnvPath`-style strictness is right where a caller needs an absolute path; spend-pace and the request log accept relative values, and their default is a real answer. So the shared part is "blank is an error, unset is the default, no trimming", with `absoluteEnvPath` layering its extra checks on top.

## Change

1. ~~Add `envOverride(name, fallback)`.~~ Landed by WO-triage-43 as `envOverride(name, fallback, label?)` (`extensions/lib/env-path.ts:52`): unset takes the fallback, empty or whitespace-only throws `UnusableEnvPathError`, any other value is returned unchanged. `label` prefixes the message (`spend-pace: …`); without it the message is bare.
2. ~~`spendPaceDir()` and `requestLogDir()` call it.~~ Landed by WO-triage-43 (`extensions/lib/spend-pace/index.ts:38`, `extensions/lib/request-log/events.ts:28`).
3. `absoluteEnvPath()` must stop carrying its own copy of the blank rule. The landed helper's fallback is a `string`, so it cannot express `absoluteEnvPath`'s unset case, and widening it is not wanted: extract the blank rule into a private `blankOverride(name)` in `extensions/lib/env-path.ts` that throws the landed message, call it from `envOverride`'s blank arm and from `absoluteEnvPath` before its own unset/relative/NUL checks. One rule, one home; `absoluteEnvPath`'s unset and relative messages stay byte-identical.
4. `bin/heavy_slot.py`'s `scratch_path()`: a blank `HEAVY_SCRATCH` exits naming the variable, matching `bin/scratch-sweep`'s `env_path` (#43). The python side keeps its own helper — the two scripts cannot share a module cheaply — but the rule and the message wording match.
5. `bin/heavy_slot.py`: resolve every `Target`'s path before the loop that acts on them, so a blank or unusable override refuses before any work is done. WO-triage-43 could not: its throw lives inside `env_path`, which each target calls in turn, so earlier targets were already swept when a later one refused (its review-code finding 12, carried here rather than dropped).
6. Still open from WO-triage-43's review, if it fits inside this order rather than a new one: `bin/request-log` and `bin/spend-pace` resolve their directory in the argument expression, outside `runCli`'s own catch, so a blank override prints Bun's uncaught dump instead of the one-line message. Moving each inside a `main()` with its own catch is the shape; both need a stderr row. Drop this item if it makes the order two orders — it is cosmetic and the variable is still named.

## Rows

- The existing pinned rows for `absoluteEnvPath` (`tests/subagent-recovery-ownership.test.ts:838` and its siblings) pass unchanged: unification preserves its behaviour, including which message each failure names.
- A row per caller the blank case reaches (`absoluteEnvPath`, and the existing `spendPaceDir`/`requestLogDir` rows) that names its own variable through the shared helper — this is the one-home claim, so it is checked through all three, not just the new one.
- `bin/heavy_slot.py`: `HEAVY_SCRATCH=""` exits non-zero naming it. Red today.

## Prohibitions

- Do not change `absoluteEnvPath`'s relative/NUL behaviour or its messages: that is pinned.
- Do not introduce a second default for any variable, and do not trim a real value.
- Do not fold the python helpers into one: python callers keep their own `env_path` with the same rule.

## Tests

`bun test tests/subagent-recovery-ownership.test.ts tests/spend-pace-dir.test.ts tests/request-log.test.ts`, `bun test tests/scratch-sweep.test.ts tests/heavy-slot.test.ts`, then `bin/test`.
