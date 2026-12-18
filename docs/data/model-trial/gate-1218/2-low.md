**Code Review Report**

**Work Order:** WO-2026-567
**Round:** 1
**Implementer:** delta (per merge history)
**Verdict:** REJECT_AND_REWORK

### Order items
| item | status | evidence |
|---|---|---|
| Change 1 | met | `tfd-rt/src/sched/kqueue.rs:339-345`, `378-384`, `532-537`: `Lock`-guarded `UnsafeCell<State>`, malloc-backed lists, `Drop` clears both. |
| Change 2 | departed | `kqueue.rs:411-414`: token push is under the lock, but `EV_ADD \| EV_ONESHOT` runs after unlock, contra “under the lock, push `token` … and `EV_ADD \| EV_ONESHOT`.” |
| Change 3 | departed | `kqueue.rs:420-428`: unlink is under lock, but `EV_DELETE` / `ENOENT` handling runs after unlock, contra “under the lock, unlink … if the list is now empty, `EV_DELETE`.” |
| Change 4 | met | `kqueue.rs:248-261`, `464-499`: fire moves whole group to `pending`; `next` drains `pending` first. |
| Change 5 | met | `pack`/`unpack`/`GENERATION_BITS` gone; `rg "pack|unpack|udata"` shows only `Kevent.udata` and null initialisers. |
| Change 6 | met | `tests.rs:528-759`: all required rows present and `#[cfg(target_os = "macos")]`. |
| Prohibition 1 (no udata token) | met | `kqueue.rs:101,480,510,522`. |
| Prohibition 2 (no second table) | met | diff touches only `kqueue.rs`, `tests.rs`, `docs/internals/tfd-task.md`; `tfd-sched` untouched. |
| Prohibition 3 (`wake` no lock) | met | `kqueue.rs:433-435` unchanged. |
| Prohibition 4 (futex/records untouched) | met | `git diff --name-only` confirms. |
| Prohibition 5 (no non-macOS code) | met | no `cfg(not(target_os = "macos"))` added. |
| Acceptance (compile/tests/gates) | process | Not run per trial instruction; no completion report available in this checkout. |

### Pass 1: Spec compliance
- Spec items: FAIL on Changes 2 and 3 — kernel registration mutation is outside the table lock.
- Files to modify / NOT modified: PASS (only expected files plus an aligned docs note).
- Integration contract: PASS (`submit_read`/`cancel_read` callers updated; benchmark compiles by inspection).
- Invariants: FAIL on lock-protected ownership / `Sync` sharing claim (`kqueue.rs:347-353`).
- Out of scope: PASS.

### Pass 2: Structural verification
- Entry point correctness: PASS by inspection.
- Report claims: N/A (no completion report supplied).
- Input validation: PASS.
- Test surface: PASS — rows call `Kqueue` public entry points; two rows additionally call `pub(super) remove_read` as an explicit kernel-delete probe.
- Recovery logic: CONCERNS — see Issues 1 and 2.
- Build verification: not run (trial adaptation forbids build/test).
- Unrequested changes: docs note in `docs/internals/tfd-task.md` is aligned with the new list exception; acceptable.
- Build config integrity: PASS.
- Probes: macOS-only behaviour cannot be executed on this Linux host per trial constraints.

### Pass 3: Quality and correctness
- Error handling: CONCERNS — allocation panic inside `with_state` leaves the lock held.
- Assumptions: none load-bearing beyond the mac-only execution owed under TH162/R119.
- Code style: PASS.
- Architectural simplification: PASS.
- Connascence: PASS.
- Growth: N/A.
- Parallel mechanisms: NONE — existing `WakeSource`/`list.rs` do not provide an fd-keyed waiter list.
- Decision placement: PASS.

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | MEDIUM | The table lock does not cover the kernel registration change. `submit_read` releases the lock after `state.add` and only then calls `EV_ADD`; `cancel_read` releases it after `state.withdraw` and only then calls `remove_read(EV_DELETE)`. Because `Kqueue` is declared `Sync` and the methods take `&self`, safe concurrent callers can interleave: A adds `t1` and unlocks; B withdraws `t1` and unlocks; A runs `EV_ADD`; C adds `t2` and runs `EV_ADD`; B then runs `EV_DELETE`, deleting `t2`’s registration while `t2` remains in the waiter table — `t2` never wakes. This also departs from Change 2/3’s “under the lock … `EV_ADD`/`EV_DELETE`.” Quoted: `if self.with_state(\|state\| state.add(fd, token)) { self.change(&read(fd, EV_ADD \| EV_ONESHOT)); }` and `if !self.with_state(\|state\| state.withdraw(fd, token)) { return; } if let Err(errno) = self.remove_read(fd) { … }` | `tfd-rt/src/sched/kqueue.rs:411-414`, `420-428`; `Sync` claim `347-353` |
| 2 | LOW | `with_state` calls `self.lock.unlock()` only on the normal return path. A panic inside the closure (`token_node`/`group_entry` assertion or allocator failure) unwinds with the lock held, deadlocking any later user; the comment acknowledges this rather than preventing it. Quoted: `let out = f(unsafe { &mut *self.state.get() }); self.lock.unlock();` | `tfd-rt/src/sched/kqueue.rs:378-383` |

### Verdict rationale
The fan-out mechanism itself matches TH159: one kevent per descriptor, all tokens moved to `pending` on fire, stale withdraw tolerated, `udata` removed. However, the lock was explicitly required to cover the table operation including the kernel `EV_ADD`/`EV_DELETE`, and the split creates a concrete lost-wakeup race under the `Sync` API, so the landing is not safe to accept as written. No mitigation exists in the tree for the race.

### Re-review required
yes — moving kernel registration changes under the lock changes control flow and interacts with panic cleanup.

### Rework instructions
1. In `tfd-rt/src/sched/kqueue.rs:411-414` and `420-428`, execute the kernel change while the table lock is held (e.g. move `self.change(...)` inside the `with_state` closure for `submit_read`, and call `self.remove_read(fd)` / handle `ENOENT` inside the locked section for `cancel_read`), so state and kernel registration are serialized as Change 2/3 specify.
2. Prefer an RAII lock guard or equivalent in `with_state` (`kqueue.rs:378-383`) so a panic cannot leave the lock permanently held.
