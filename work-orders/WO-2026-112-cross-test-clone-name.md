# WO-2026-112 — one cross-test clone per run

**Issue**: pi-config#36. **Pin**: `1452ac6`, `tests/test-with-agent-chat.test.ts` → "two runs at one sha do not delete each other's clone" (red at the pin commit).
**Branch**: cut off `1452ac6`; commit as `Fixes #36`.

## Order

`bin/test-with-agent-chat` gives each run a clone directory no other run names, and never deletes a directory it did not create in this run.

## Spec

1. `clone=$(mktemp -d "$cross_dir/pi-config-$sha.XXXXXX")` in place of the fixed name; delete the `rm -rf -- "$clone"` line.
2. Replace the two-line comment above it ("keyed by sha and only this script writes it …") with what now holds: the name is unique per run, so a concurrent run at the same sha cannot delete this one's tree; the clone is removed on success, kept with its path printed on failure.
3. Nothing else changes: same env vars, same links, same install step, same exit codes, same messages except that the kept-on-failure path is now unique.

## Acceptance rows

- The pin row is green with the change and red without it (rerun `-t "two runs at one sha"` after `git stash`ing the script change; report both outputs).
- New row: a failing run keeps its clone and a second failing run at the same sha leaves **two** directories (`TEST_WITH_CMD=false`, run twice, `crossClones(f).length === 2`). Show the mutation that turns it red: restoring `rm -rf` leaves one.
- `bun test tests/test-with-agent-chat.test.ts` green, 8 rows, the other 6 unchanged.
- The header comment's kept-on-failure sentence matches observed behaviour (state the run that shows it).

## Prohibitions

- No lock, `flock`, or wait-for-the-other-run path: the fix removes the shared name, not the concurrency.
- No second clone path and no new env var or CLI surface.
- Do not touch `bin/test-with-pi-config`, the fixture helpers, or the existing rows' assertions.
- Do not delete a failed run's leftover from a previous run.

## Preparatory refactor

None: one name expression at one site, and no second path to unify.
