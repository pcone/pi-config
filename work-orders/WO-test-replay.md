# WO: live-model test rows replay recorded responses

Slug-only draft. Status: **planned after the owner-asks work, beside WO-rate-gate** (owner 2026-12-02: "Agree"). Rule: `APPEND_SYSTEM.md` § Testing, no real model calls in a regular suite (owner 2026-12-02).

## Findings (investigation 2026-12-02)

- pi ships a faux provider (`@earendil-works/pi-ai` `providers/faux`), and `tests/helpers/faux-provider.ts` already drives real `pi` processes on it.
- Of 11 live rows, 7 pin our code given model output and can replay: turn-cap E1/E4, both e2e-idle-compaction rows, e2e-checkpoint "triggers checkpoint and compaction" (the compaction half) and "sibling tool in same turn", and agent-chat live.test.ts rows 1, 3, 4.
- 3 pin the model's compliance with our prompt and stay manual: e2e-checkpoint "answers from injected context", M10, and live.test.ts row 2's tool choice.
- "reads haystack files…" (pi-config#26) is deleted; M1–M9 and the S rows pin read tracking and injection.

## Shape to plan

- A cassette per row (`tests/cassettes/<row>.jsonl`): request hash of the system prompt and tool schemas, and the recorded response. Replay fails with "prompt changed, re-record" on a hash mismatch. Recording runs only under `LIVE_MODEL_TESTS=1`.
- Until this lands, the live rows are manual-only (`LIVE_MODEL_TESTS=1`).
