# Bug-triage queue — agent-chat and pi-config

Seat `bug-triage-tools` (`docs/seats/bug-triage-tools.md`), room `#bug-triage-tools`.
One row per bug; status is intake / repro / root-caused / filed / fixed.

## Rulings

- **A blocking bug is the blocked session's to fix** (owner 2026-12-02). A non-trivial bug that blocks a session's work is that session's or its orchestrator's to fix: label the issue `blocks:<session>` and tell the session in the report's thread. Applies to existing open issues too, not only new ones. Recorded in `APPEND_SYSTEM.md` and `agents/bug-triage.md` at `3589283`.

## Open

| Issue | Status | Pin | Order | Caller | Notes |
|---|---|---|---|---|---|
| agent-chat #6 — a live event during the wait's registration scan wins | filed; pin red | `bug-triage/6-wait-scan-live-race` (`45c1c16`) | — | vps-setup (flake report) | `Waits.wait` adds the wait to the set before its `relations`/`history` awaits, so a pushed event ends it first and the scan's earlier find is discarded (`dm95` for `dm0`, the 120-DM row). The scan's find is always the earliest after the ask, so a scanning wait must not be ended live; buffer and pick the earliest. Fix layout on the issue. |
| agent-chat #7 — two rows' wall-clock bounds under the 4-way runner | filed; pin red for `schedules` | `bug-triage/7-wall-clock-bounds` (`d637825`) | — | vps-setup | `schedules.test.ts` gives every CLI a 1.5 s reconnect window, so a restart slower than it exits the waiter (pinned with a `TEST_START_DELAY_MS` seam: 2.5 s start is red, green at an 8 s window). `context-status.test.ts`'s 5 s bound covers two spawns plus a git call; not reproduced here, the issue says so. |
| pi-config #33 — the marker-with-no-pending panic is swallowed | filed; pin red; owner question on the mechanism | `bug-triage/checkpoint-panic-swallowed` (`2a2d909`) | — | vps-setup (code read) | `session_before_compact` throws are caught by pi's runner (`runner.js:840-849`), so no result is returned and the default model summary is stored — 005's fallback. `cancel` is the only failure arm. Fix cancels with an error notice; needs 005's amendment from "panics" (question to the owner, recommendation: cancel). State unreachable by construction, severity low. Row I4 rewrites into the pin's shape. |
| pi-config #26 — e2e-checkpoint live rows | filed, no fix scheduled | — (live model-compliance flake; the failing shape is annotated on the issue) | — | vps-setup | Test design: assert the injection in the row that causes it, and name the model-side preconditions. Cheap reproducer under the gate: `LIVE_MODEL_TESTS=1 bun test tests/e2e-checkpoint.test.ts -t M10`, 1 in 7, ~20 s. Not a product defect. The rows are manual-only since the owner ruling of 2026-12-02, so the flake is off the default suite; the design fix stands for the rows' manual runs. |

## Intake, no issue

| Report | Disposition | Notes |
|---|---|---|
| delta — tfd's docs gate red tree-wide on the registry's 8th column | fixed by vps-setup, no agent-chat defect | agent-chat `c66fc26` (WO-owner-asks-routing Stage 2) made `asked-by` the 8th table column; tfd's registries had 7 and tfd reads agent-chat's live checkout. vps-setup's backfill landed on tfd `41f8d5cb3` minutes later — the red window was push order (grammar first, tables second), not a mechanism gap. Pinning tfd to an agent-chat revision was proposed and declined: the cross-repo rule already runs tfd's suite against a change that touches files it imports; the gap was ordering. |
| delta — a ruling citation in tfd's template | tfd doc fix handed off | `docs/reviews/README.md:243` templates `!<room>:chat.sjmcd.me`, which names no room on this homeserver (ids are bare, federation off); rulings at `concurrency.md:4862`, `:4968` use the bare form. `WO-chat-sourced-rulings`' `!…:chat.sjmcd.me` shape is the same error. Both tfd files. |

## Closed

| Issue | Landing | Notes |
|---|---|---|
| agent-chat #4 — a reply-wait's first DM after the ask | `1523580` (agent-chat main) | WO-2026-112. The scan took a stable timestamp sort over a newest-first walk, so a millisecond tie kept the later DM; `ends`'s floor dropped a same-millisecond `dm0`. Now `firstAfterAsk`/`endsNow` pick the earliest ending event after the ask positionally, the floor stays on the live arm only. Pin `tests/chatd/waits-scan-selection.test.ts` (15 rows, red at base, each named guard reddens on its own removal). Gate: review-code APPROVED_WITH_NOTES (notes resolved), review-tests' page-bound HIGH closed by the added row. |
| agent-chat #2 — directRoom's skip-past row | `cf16233` (agent-chat main) | WO-2026-113. Row, design sentence and the carrier comment; two gate LOWs resolved. |
| pi-config #29 — the shared checkout fetch | `8063560`, follow-up `fc4d1e3` (pi-config main) | WO-2026-111. `inFlight` was module scope; pi evaluates each extension in its own jiti graph, so the map existed twice. One map per process under `Symbol.for("pi-config.git-fetch.inflight")`; decision 002 restated; pin plus lifecycle rows. The follow-up passes an explicit `env` on the pin's REAL_GIT spawn (boundary-hermeticity row). Debt kept: the pin's git-shim copy stays as the frozen reproduction artifact; five process-global stores now use distinct `Symbol.for` keys — a convention candidate, not a fix. |
| pi-config #32 — a child env that unsets `CHATD_SOCKET` resolves the live socket | `1bd0aeb` (pi-config main) | The preload redirects `XDG_RUNTIME_DIR` into the meta root; pin `tests/chatd-socket-hermeticity.test.ts`. Residual named on the issue: a nested `bun test` run from a checkout that does not preload the file stays unguarded. |
| pi-config #1, #4, #10, #11, #14, #17, #20, #22, #25 | already fixed at main | Verified each at the then-current tip and closed via the REST API with the evidence (owner instruction: close through the API, not GitHub's UI). |
| agent-chat #8 — `no-reader` names a membership fact the 403 does not establish | `7f09855` (agent-chat main) | The 403 covers "no appservice user is in it" and "no room by that id" alike, but the text asserted the first — and `@pi-system` is in rooms it may not read for a quote (`@pi-system`'s owner DM reaches the same throw on a 200). Now claims eligibility: "no account that may read it is in it and none has left it, or the homeserver has no room by that id". Pins: `tests/chatd/quote.test.ts` (403 path, suffixed id) and R20's `@pi-system` DM row (200 path), sharing `tests/helpers/refusal.ts`. Gate: review-code MEDIUM (the 200 path) fixed then APPROVED_WITH_NOTES; review-tests three rounds of assertion-shape LOWs, closed by the shared matcher. Root cause of the report itself was a citation with `:chat.sjmcd.me` appended to a bare homeserver id — no sourcing defect; declined the appservice read access. |
| agent-chat #1 — encrypted-DM plaintext | stays with `bug-triage-tfd` (owner Q2(b), 2026-12-01) | Fix `5c66f3d`; landing and chatd restart are vps-setup's. |
