---

**Code Review Report**

**Work Order:** WO-2026-567 (kqueue fan-out)
**Round:** —
**Implementer:** (landing `c19e24b`, detached checkout)
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (lock + `State{waiters,pending}`, malloc lists, `Drop` frees) | met | `kqueue.rs:134-145,378-385,534-538`; `Lock` re-exported from `futex` at `mod.rs:12`, imported `kqueue.rs:18` |
| Change 2 (submit: push + `EV_ADD\|EV_ONESHOT` under lock) | departed | Push under lock, but `EV_ADD` is outside it — Issue 1 |
| Change 3 (cancel: unlink + `EV_DELETE`, tolerate `ENOENT` only) | departed | Unlink under lock, but `EV_DELETE` is outside it — Issue 1; `ENOENT`-only tolerance itself correct (`kqueue.rs:424-428`) |
| Change 4 (fire → whole group to `pending`, drained before queue reads) | met | `fire`/`pop` `kqueue.rs:205-232`; `next` pops pending first `kqueue.rs:466-469` |
| Change 5 (delete `pack`/`unpack`/udata token) | met | `rg "pack\|unpack\|udata"` → only struct field (`:101`) and null initialisers (`:480,510,522`) |
| Change 6 (five macOS rows) | met | `tests.rs:526-770`: two waiters, withdraw-one, withdraw-last (probed via `remove_read` → `ENOENT`), withdraw-after-fire, existing row — plus extra rows (late reader, stale withdraw, withdraw-in-window) |
| Prohibition: no token in `udata` | met | as Change 5 above |
| Prohibition: no second table in `tfd-sched` | met | `rg "submit_read\|cancel_read" tfd-sched/src` empty; diff touches only `kqueue.rs`, `tests.rs`, `docs/internals/tfd-task.md` |
| Prohibition: `wake` takes no lock, body unchanged | met | `wake` absent from diff hunks except context; body `kqueue.rs:433-435` |
| Prohibition: no futex/`records.rs` change; nothing off-macOS | met | diff stat confirms; no `#[cfg(not(target_os = "macos"))]` added |
| Acceptance (cross-check, tests, gates) | process | Not run — trial instruction forbids builds/tests; no captured output in checkout to audit |

### Pass 1: Spec compliance
- Spec items: FAIL — Changes 2/3 departed (Issue 1). Everything else matches, including the `ENONENT`-tolerant last-withdraw and stale-withdraw semantics (`withdraw` at `kqueue.rs:193-201` correctly returns "not empty" for a stale token while others wait).
- Files NOT modified: PASS except benign docs edit (Pass 2).
- Invariants: table↔kernel atomicity VIOLATED (Issue 1); group-never-empty, pending-handout-once, and oneshot-removal invariants hold sequentially (verified by reading `add`/`withdraw`/`fire`/`detach`/`unlink`/`clear`, `kqueue.rs:184-296`).

### Pass 2: Structural verification (brief)
- Entry points: PASS. Only callers of `submit_read`/`cancel_read` are `tests.rs` and `examples/sched_bench.rs:481` (submit only); bench unaffected by the `cancel_read` signature change.
- Report claims: no completion report in this detached review; claims re-derived by `rg` above (prohibitions reproduced).
- Input validation / recovery: PASS sequentially — orphan fires are passed over (`kqueue.rs:205-209`), `ENOENT` is the only tolerated delete errno.
- Build verification: `not run — trial instruction; no provided output to audit`. Acceptance compile/test/gate rows are therefore UNVERIFIED, including the `wildcard_ratchet` census (by reading `scripts/wildcard_ratchet.py:29,391`, the new bare-`Some` let-else does not count, and `kqueue.rs` has no baseline entry — reasoned, not run).
- Unrequested changes: `docs/internals/tfd-task.md` (+4 lines, accurate description of the malloc lists) is not in the order's Change list; benign, noted not graded.
- Probes: none run (trial adaptation). The Issue 1 interleaving is stated as reasoning with `file:line`.

### Pass 3: Quality (brief)
- Error handling: PASS — `apply` returns errno (`kqueue.rs:388-396`), `change` panics naming errno; no bare `unwrap`.
- Assumptions: the Sync soundness claim (Issue 1) is the one falsified premise; `rg` shows no current cross-thread submit/cancel caller, which bounds blast radius but does not remove the deviation from Changes 2/3.
- Style/architecture/connascence/growth: PASS — single mechanism replaces the old one, no parallel table, no growth concern (`kqueue.rs` +~180 net lines for the table it replaces). TH159's ruling (`docs/reviews/concurrency.md:4949-4975`) is satisfied in substance: one kevent per (fd, filter), fire completes each waiter once, last withdraw deletes.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | MEDIUM | Changes 2/3 order the `EV_ADD`/`EV_DELETE` "under the lock"; the implementation releases the lock first, so table state and kernel registration are not atomic. Concrete lost-wakeup interleaving (legal under the new `Sync` impl): thread A `cancel_read` drains the group and is preempted before `EV_DELETE`; thread B `submit_read` creates a fresh group + `EV_ADD`; A's delayed `EV_DELETE` then removes B's registration — B waits forever. Mirror image: A's delayed `EV_ADD` after B's withdraw resurrects an orphan kevent (tolerated `ENOENT` masks it). Latent today — TH159 frames submit/cancel as owner-thread and no product caller exists yet — but the diff newly asserts `Sync` soundness on exactly this lock, and the order's text requires the syscall inside the section. Fix: issue `EV_ADD`/`EV_DELETE` inside `with_state` (safe: `wake` never takes the lock, kevent change takes no other lock). | `tfd-rt/src/sched/kqueue.rs:411-415`, `:420-429`; claim at `:351-353` |
| 2 | LOW | A panic inside `with_state`'s closure (malloc assert in `add`) leaves the futex lock held forever; later lockers park indefinitely instead of failing. Documented in-code (`:376-378`) and allocation-panic is likely fatal anyway. | `tfd-rt/src/sched/kqueue.rs:378-384` |
| 3 | LOW | `remove_read` is `pub(super)` surface whose stated purpose is letting test rows probe the kernel; production needs only `cancel_read`'s tolerant delete. Prefer inlining the delete in `cancel_read` and keeping the probe test-only. | `tfd-rt/src/sched/kqueue.rs:403-407` |

Quoted evidence for Issue 1:

```rust
// kqueue.rs:411-415
pub fn submit_read(&self, fd: i32, token: Token) {
    if self.with_state(|state| state.add(fd, token)) {
        self.change(&read(fd, EV_ADD | EV_ONESHOT));   // lock already released
    }
}
// kqueue.rs:420-425
pub fn cancel_read(&self, fd: i32, token: Token) {
    if !self.with_state(|state| state.withdraw(fd, token)) {
        return;
    }
    if let Err(errno) = self.remove_read(fd) { ... }     // lock already released
}
// kqueue.rs:351-353
// SAFETY: as above. The table has one owner in practice (a queue belongs to its thread), and the
// lock is what makes the sharing the `Platform` trait asks for sound.
unsafe impl Sync for Kqueue {}
```

### Verdict rationale
The fan-out mechanism itself is correct and complete against TH159 and Changes 4–6, with good macOS rows. But Changes 2/3 explicitly place `EV_ADD`/`EV_DELETE` under the lock, and splitting them falsifies the diff's own `Sync` soundness claim with a constructible lost-wakeup interleaving; no test or guard mitigates it, so per the approval bar this MEDIUM blocks acceptance.

### Re-review required
yes — the fix is a locking change in exactly the spot where a subtle mistake slips through; a targeted re-check of `submit_read`/`cancel_read` suffices.

### Rework instructions
1. In `submit_read`/`cancel_read` (`kqueue.rs:411-429`), perform the `EV_ADD | EV_ONESHOT` / `EV_DELETE` syscall while still holding the lock (inside the `with_state` closure), preserving the `ENOENT`-only tolerance on delete. Confirm no nested-lock acquisition on that path (`wake` untouched).
2. Optionally address Issues 2–3; not required for acceptance.

### Notes for orchestrator
Acceptance gates (cross-target check per TH162, `cargo test -p tfd-sched -p tfd-rt -p tfd-task`, docs/wildcard/comment gates) could not be verified under the trial's no-build rule — the landing should not be sealed on this review alone without the ordered compile evidence. The `docs/internals/tfd-task.md` edit is accurate but unrequested; harmless if left.
