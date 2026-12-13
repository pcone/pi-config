---
title: "The suite's row timeout is set by the shared bun test preload"
type: decision
status: accepted
date: 2026-12-14
---

# Suite timeout in the preload

**What:** `bunfig.toml` `[test] preload` loads `tests/preload-subagent-roots.ts`, which calls `setDefaultTimeout(timeoutFromEnv(process.env.PI_TEST_TIMEOUT_MS))`. Unset, the lever resolves to `DEFAULT_TEST_TIMEOUT_MS` (15_000); a positive finite string sets that deadline. `abc`, empty, `0` and `Infinity` throw in the preload. A row's own `{ timeout: … }` wins over either.

**Why:** bun 1.4.5 ignores `bunfig.toml` `[test] timeout` while honouring `[test] preload`. Probe on 1.4.5: with a child fixture whose row sleeps 400 ms, `[test] timeout = 200` passed in 406 ms; a preload calling `setDefaultTimeout(200)` failed at 202 ms with `this test timed out after 200ms`; a throwing preload printed the error under `Unhandled error between tests` and exited 1.

The preload is the only home that also reaches a nested `bun test`: every process reads `bunfig.toml` from its cwd, so a child started from this repo loads the same file. A `setDefaultTimeout` in one test file reaches only that file's process. The deadlined run failed when a registry python row was killed at 5014 ms in a loaded full run (pi-config#3); the rows that pin this file's deadline inherit it rather than setting their own.

**Derivation:** default-governed registry python rows measured 198 ms on a quiet box and 422 ms at loadavg ~52. The 5014 ms kill at loadavg 15/26/33 is where bun ended the row, not what the row needed. 15 s bounds a hung default-governed row at ~35x the loaded observation.

**Rejected:** `--timeout` as a bun CLI mechanism: the preload's `setDefaultTimeout` overrides it in every `bun test` process, including a bare run. `bin/test` translates `--timeout=N` and `--timeout N` into `PI_TEST_TIMEOUT_MS=N`, which the preload reads in the outer run and nested runs; the old premise that it forwarded the flag only to the outer invocation no longer holds. To tighten a bare `bun test`, set the env. Per-row bumps are instance repairs: they leave the next default-governed row exposed and put the suite's deadline in many files.

**Tests:** `tests/test-timeout-default.test.ts` pins the 15_000 constant, the lever's accepted and rejected shapes, the lever setting a nested run's deadline, the preload's default (not bun's 5 s) when a nested run's lever is unset, a bad lever failing in the preload before any row runs, a row's own timeout winning over the child default, both `bin/test --timeout` argv forms setting the lever, `bin/test` refusing a bare `--timeout`, and a one-file `--parallel` child carrying the child default (bun-upgrade guard).
