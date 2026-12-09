# One home for the env-override rule: `envOverride` in `extensions/lib/env-path.ts`

**order**: WO-triage-43a
**carrier for**: the MEDIUM in WO-triage-43's review (`spendPaceDir()` vs `absoluteEnvPath()`), and the LOW that `bin/heavy_slot.py`'s `scratch_path()` still answers a blank `HEAVY_SCRATCH` with a default
**status**: open, not yet dispatched
**depends on**: WO-triage-43 (landed) — this order must not re-open its rows

## What this order is for

Two places answer "an env var names a directory": `absoluteEnvPath()` (`extensions/lib/env-path.ts:9-14`, which throws `UnusableEnvPathError` for unset, blank, relative and NUL-containing values) and `spendPaceDir()` (`extensions/lib/spend-pace/index.ts:31-35`, added by #43, which throws only for blank and keeps a default). A third, `requestLogDir()`, gained the blank rule in #43 too. Each new caller writes the rule again.

`abSOLUTE`-style strictness is right where a caller needs an absolute path; spend-pace and the request log accept relative values, and their default is a real answer. So the shared part is "blank is an error, unset is the default, no trimming", with `absoluteEnvPath` layering its extra checks on top.

## Change

1. `extensions/lib/env-path.ts`: add `envOverride(name, fallback)` — unset → `fallback`; blank or whitespace-only → throw `UnusableEnvPathError` naming the variable; otherwise the value unchanged. One message shape for every caller.
2. `spendPaceDir()` and `requestLogDir()` call it, keeping their defaults and their messages' meaning.
3. `absoluteEnvPath(name)` becomes: `envOverride(name, undefined)` for the blank rule (no default) plus its existing relative/NUL checks.
4. `bin/heavy_slot.py`'s `scratch_path()`: a blank `HEAVY_SCRATCH` exits naming the variable, matching `bin/scratch-sweep`'s `env_path` (#43). The python side keeps its own helper — the two scripts cannot share a module cheaply — but the rule and the message wording match.
5. `bin/heavy_slot.py`: resolve every `Target`'s path before the loop that acts on them, so a blank or unusable override refuses before any work is done. WO-triage-43 could not: its throw lives inside `env_path`, which each target calls in turn, so earlier targets were already swept when a later one refused (its review-code finding 12, carried here rather than dropped).

## Rows

- The existing pinned rows for `absoluteEnvPath` (`tests/subagent-recovery-ownership.test.ts:838` and its siblings) pass unchanged: unification preserves its behaviour, including which message each failure names.
- A new row per caller (`spendPaceDir`, `requestLogDir`, `absoluteEnvPath`) that the blank case names its own variable through the shared helper — this is the one-home claim, so it is checked through all three, not just the new one.
- `bin/heavy_slot.py`: `HEAVY_SCRATCH=""` exits non-zero naming it. Red today.

## Prohibitions

- Do not change `absoluteEnvPath`'s relative/NUL behaviour or its messages: that is pinned.
- Do not introduce a second default for any variable, and do not trim a real value.
- Do not fold the python helpers into one: python callers keep their own `env_path` with the same rule.

## Tests

`bun test tests/subagent-recovery-ownership.test.ts tests/spend-pace-dir.test.ts tests/request-log.test.ts`, `bun test tests/scratch-sweep.test.ts tests/heavy-slot.test.ts`, then `bin/test`.
