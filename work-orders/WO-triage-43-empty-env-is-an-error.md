# An env var set to empty is an error, not a default

**order**: WO-triage-43
**issue**: pcone/pi-config#43
**status**: open

## Task summary

Two producers answer "the variable is set but empty" with a silent default. `spendPaceDir()` (`extensions/lib/spend-pace/index.ts:25`, `??`) answers `""` — a directory relative to cwd, so the ledger, its reader and `bin/spend-pace status` can look somewhere nobody chose. `env_path` (`bin/scratch-sweep:25-26`, `or`) answers `~/.cache/pi-requests` for an empty `PI_REQUEST_LOG_DIR`. Neither has a caller that means "empty".

The report's cross-module half is not on main yet: `bin/scratch-sweep` has no spend-pace target today (`rg -n SPEND_PACE_DIR bin/scratch-sweep` → no hits). It is planned retention — WO-spend-why § Stage 4 adds `$SPEND_PACE_DIR/ledger` as a `Target`, with the owner's retention cutoff of 2026-12-09 — and that link is correct and wanted. So this order must make the shared `env_path` apply the rule to every variable it serves, `SPEND_PACE_DIR` included once stage 4 adds it; whichever of the two lands second rebases onto the other.

## Change

- `extensions/lib/spend-pace/index.ts:25` — `SPEND_PACE_DIR` set to empty or whitespace throws `spend-pace: SPEND_PACE_DIR is set but empty`; unset returns `join(homedir(), ".cache", "spend-pace")`; any other value is returned unchanged (no trimming away of real paths).
- `bin/scratch-sweep:25` — `env_path` throws for a set-but-empty variable, naming it, and the script exits non-zero. Both its variables (`SWEEP_CARGO_TARGET`, `PI_REQUEST_LOG_DIR`) get the rule from that one helper; do not add a second check per call site.

## Rows

`tests/spend-pace-dir.test.ts` (new):
- `SPEND_PACE_DIR=""` throws naming the variable. **Red today** (returns `""`).
- `SPEND_PACE_DIR="   "` throws too.
- unset returns `~/.cache/spend-pace`. Green today; pins the surviving default.
- `SPEND_PACE_DIR="/tmp/x"` returns it unchanged. Green today.

`tests/scratch-sweep.test.ts`:
- with `PI_REQUEST_LOG_DIR=""`, the script exits non-zero and stderr names `PI_REQUEST_LOG_DIR`. **Red today** (sweeps the default and exits 0).

## Prohibitions

- No new fallback: do not answer empty with a default anywhere, and do not add a try/catch that re-defaults.
- Do not touch `scratch_path()`, the sweep's `TARGETS` table, or the spend-pace ledger format.
- Do not add or remove a `TARGETS` entry; the sweep's target list belongs to WO-spend-why § Stage 4, which is landing separately.
- Do not special-case `SPEND_PACE_DIR` in `env_path`: the rule is per helper, not per variable.

## Tests

`bun test tests/spend-pace-dir.test.ts tests/scratch-sweep.test.ts tests/spend-pace-cli.test.ts tests/spend-pace-hermeticity.test.ts`, then `bin/test` on the landing tip.
