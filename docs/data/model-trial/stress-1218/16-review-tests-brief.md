Read the full work order at `work-orders/WO-2026-005-replan-daemon-tokenizer-txn.md` (never via workOrderPath) and review the test matrix at HEAD 778ac09 (clean tree, merge-base 94e0426). Work order invariant_exhaustiveness explicit, review_policy required. Test expectations: `bun test` hermetic with no real model/Python/uv/network/wall timers; inject clock, child process, socket/fs hooks and fake embedder/tokenizer; cover every behavior matrix row with named tests and revert/mutation evidence; required boundary drives daemon through real Unix socket or injectable local socket/client, protocol frames through codec, worker through injectable child, store/txn integration through daemon requests on temp PI_MEMORY_DIR; pin store/snapshot isolation, foreign id/owner validation, report-as-parent shape, revision/base-bound identity, pre-housekeeping fence, mandatory housekeeping/fetch atomicity, maintenance-only dormant cold-working-set sweep vs first real evaluation; manual smoke documented but not in tests.

Draft completion report: status complete; owner_asks none; invariant_exhaustiveness explicit; files_modified tests/protocol.test.ts, tests/txn.test.ts, tests/embedder-process.test.ts, tests/daemon-client.test.ts, tests/helpers/fake-socket.ts plus production files README.md, bin/setup, embedder/*, src/clock.ts, src/config.ts, src/protocol.ts, src/txn.ts, src/embedder-process.ts, src/daemon.ts, src/daemon-client.ts, src/daemon-main.ts. Deviations none; unexpected changes none; assumptions python3+flock(1) in production, injected in tests. Issues fixed during work listed in code review brief (production server.listen, handshake id/type, stop replies, idle reschedule, client retry re-add, worker id 0). Manual smoke attempted once outside tests: failed `WORKER_UNAVAILABLE: worker handshake has not completed` because model not provisioned. Verification at HEAD 778ac09, clean tree: `bun test` → 258 pass, 0 fail, 1155 expect() calls, 16 files, 1256 ms; `bun run typecheck` clean; greps clean except allowed globalThis.setTimeout in src/clock.ts:16. Mutation evidence: protocol field validation, txn receipt retry guard, txn saveHousekeeping publish, daemon handshake id, daemon queue limit, pump idle reschedule, worker retry, client transport retry — each mutation turned its named row red; files restored from green commit.

Full build/test output (exact):
```
$ git status --porcelain
(empty)
$ git rev-parse HEAD
778ac09a57fb7908cccfcd18fff8d7a5b4348bf6
$ bun test
bun test v1.4.5 (a7733435c)
 258 pass
 0 fail
 1155 expect() calls
Ran 258 tests across 16 files. [1256.00ms]
$ bun run typecheck
$ tsc --noEmit
(clean)
```
Project-context digest:
- Convention: tests inject ManualClock/ManualTimers; systemClock is the only real clock — `src/clock.ts:10`, `src/clock.ts:39`.
- Invariant: handshake before work, named error on mismatch — `src/daemon.ts:229`, `src/protocol.ts:129`.
- Invariant: base-bound idempotent receipt and pre-housekeeping admission — `src/txn.ts:311`.
- Convention: injection seams DaemonOptions.transport/lock/timers/clock/transaction and DaemonClient options — `src/daemon.ts:168`, `src/daemon-client.ts:70`.
- Pattern: fake socket pair and fake lock keep tests hermetic — `tests/helpers/fake-socket.ts:1`.
- Invariant: worker child and clock are injected — `src/embedder-process.ts:120`.

Your test matrix: build your own from the order, blind to the draft's matrix. Check each behavior-matrix row has a real test that exercises the public surface (daemon/client protocol frames, public embedder API, txn path), no test relies on real timers/processes/network, every new row has meaningful mutation/revert evidence (a revert that stays green pins nothing), and no test was changed to hide a behavior. Do not edit code. Return APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with specific file:line findings and say whether re-review is required.