# Bug-triage queue — agent-chat and pi-config

Seat `bug-triage-tools` (`docs/seats/bug-triage-tools.md`), room `#bug-triage-tools`.
One row per bug; status is intake / repro / root-caused / filed / fixed.

## Open

| Issue | Status | Pin | Order | Caller | Notes |
|---|---|---|---|---|---|
| agent-chat #4 — the DM scan's first reply | root-caused, ordered | `tests/chatd/waits-scan-selection.test.ts` (to be written, red at the base) | WO-2026-109 | vps-setup | `after` is newest-first; the stable timestamp sort keeps a millisecond tie newest-first and `ends`'s `>` floor drops a same-ms `dm0`, so `[0]` is `dm1`. Fix: positional selection, pure function, unit rows on ties. |
| pi-config #29 — the shared checkout fetch | repro, ordered | `tests/git-fetch-module-identity.test.ts`, red at `c8f43f8` (branch `bug-triage/29-git-fetch-module-pin`, `f043c1a`) | WO-2026-111 | vps-setup | `inFlight` is module scope; pi evaluates each extension in its own jiti graph, so the map exists twice. Fix: process-global map by `Symbol.for`, plus the decision 002 restatement. |
| pi-config #26 — e2e-checkpoint live rows | filed, no fix scheduled | — (live model-compliance flake; the failing shape is annotated on the issue) | — | vps-setup | Test design: assert the injection in the row that causes it, and name the model-side preconditions. Cheap reproducer: `bun test tests/e2e-checkpoint.test.ts -t M10`, 1 in 7, ~20 s. Not a product defect. |

## Closed

| Issue | Landing | Notes |
|---|---|---|
| pi-config #32 — a child env that unsets `CHATD_SOCKET` resolves the live socket | `1bd0aeb` (pi-config main) | The preload redirects `XDG_RUNTIME_DIR` into the meta root; pin `tests/chatd-socket-hermeticity.test.ts`. Residual named on the issue: a nested `bun test` run from a checkout that does not preload the file stays unguarded. |
| agent-chat #1 — encrypted-DM plaintext | stays with `bug-triage-tfd` (owner Q2(b), 2026-12-01) | Fix `5c66f3d`; landing and chatd restart are vps-setup's. |
