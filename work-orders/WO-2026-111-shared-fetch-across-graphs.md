# WO-2026-111: the shared checkout fetch joins across extension module graphs

### Metadata

- **work_order_id**: WO-2026-111
- **parent_plan_id**: bug-triage pi-config #29
- **sequence_position**: 1 of 1
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: Move `git-fetch.ts`'s in-flight map from module scope to one process-wide map, so `owner-asks` and `seat-sync` join one fetch even though pi evaluates each extension in its own module graph, and restate decision 002's sentence to what holds.

**Goal**: `tests/git-fetch-module-identity.test.ts` (the pin) is green; two module instances in one process share the join; the existing fetch rows are unchanged; `decisions/sessions/002-seat-checkout-sync.md` states the mechanism that delivers its invariant.

### Premise

The pin is red at `ddbc98f` because `extensions/lib/git-fetch.ts:68` keeps `const inFlight = new Map(...)` in module scope, and pi's loader (`dist/core/extensions/loader.js`, `loadExtensionModule`) creates a fresh jiti per extension with `moduleCache: false`, so the file is evaluated once per extension graph. Probe: the pin's own two-instance load, already measured — `expect(b.joined).toBe(true)` receives `false`, and a shimmed `git` sees two `fetch --quiet` calls. If the pin is green at the base, stop with `PREMISE FALSIFIED`.

### Preparatory refactor

**`none`** — one state declaration moves; there is no second map, and `fetchCheckout` is the only producer of `inFlight` entries (`rg -n 'inFlight' extensions/` → the declaration, one `get`, one `set`, one `delete`). The pin is already characterization for the behaviour.

### Rulings

- `decisions/sessions/002-seat-checkout-sync.md:30` (active, 2026-11-08): "One function is the only shape where at most one fetch is in flight per checkout: the first caller spawns, the second joins the same promise." The decision's invariant stands; this order makes the mechanism deliver it across graphs, then makes the sentence true.
- Author's choice: the process-wide map is keyed on `globalThis` under `Symbol.for("pi-config.git-fetch.inflight")`, not a lock file and not dropping the sharing. Reasons: a lock file is slower and needs cleanup; dropping sharing contradicts 002's why. `globalThis` is one object per process, whatever the module graph.

### Scope

**Invariants**:

- `fetchCheckout`'s contract: real-path key, one entry per checkout, `joined: true` on a joiner, never rejects, `finally` deletes the entry.
- Real-path keying (`keyOf`) and both fetch shapes (awaited, background) are unchanged.
- The module stays importable without pi (no pi import), as its header says.

**Files expected to change**:

- `extensions/lib/git-fetch.ts` — the map declaration becomes a process-global lookup by symbol; no other behaviour.
- `tests/git-fetch-module-identity.test.ts` — the pin, committed first (copy from `bug-triage/29-git-fetch-module-pin` at `f043c1a`).
- `tests/git-fetch-module-identity-lifecycle.test.ts` — the delete-on-completion rows the matrix's row 2 needs; no committed row made a second call for one root before this landing.
- `decisions/sessions/002-seat-checkout-sync.md` — restate the sharing sentence and name the module-graph fact.

**Files to read (reference only)**:

- `extensions/lib/git-run.ts` — the spawned runner the pin copies alongside `git-fetch.ts`.
- `tests/seat-sync.test.ts:482` — the single-instance join row that passes either way.
- `dist/core/extensions/loader.js` in the installed pi package — `loadExtensionModule`'s `createJiti(..., { moduleCache: false })`.

**Files NOT to modify**: `extensions/seat-sync.ts`, `extensions/owner-asks/*`, `extensions/lib/git-run.ts`, `dist/` (pi's own build).

**Out of scope**: any change to when a fetch happens, the five-minute stamp, or the lock-file alternative.

### Prohibitions

- No second in-flight mechanism: `rg -n 'Map<string, Promise<FetchOutcome>>' extensions/ tests/` → one declaration.
- No lock file, no `flock`, no on-disk state.
- The pin file is not edited to pass; it stays as committed on the pin branch.
- The state must not leak across tests: an entry always deletes on completion (`finally`), so a later row in another file starts its own fetch. No test-only reset export.

### Implementation Specification

**Detailed requirements**:

1. **Land the pin commit first.** In the worktree, copy `tests/git-fetch-module-identity.test.ts` from `f043c1a` (the rebased pin on `bug-triage/29-git-fetch-module-pin`), commit it alone, and run it red at the base. Paste the failure in the report.
2. **Move the map.** Replace the module-scope `const inFlight = new Map<string, Promise<FetchOutcome>>()` with one lookup:
   ```ts
   const INFLIGHT_KEY = Symbol.for("pi-config.git-fetch.inflight");
   type InFlight = Map<string, Promise<FetchOutcome>>;
   const inFlight: InFlight =
     ((globalThis as Record<symbol, InFlight | undefined>)[INFLIGHT_KEY] ??= new Map());
   ```
   Cast only at this boundary; `fetchCheckout` keeps its current type. A one-line comment states why the map is process-wide (the loader's per-extension graph) and points at decision 002.
3. **Restate the decision.** In `002-seat-checkout-sync.md`, the "Why the fetch is shared" paragraph: say the first caller spawns and the second joins the same promise in any extension's graph, because the map is one per process under a `Symbol.for` key; name pi's loader fact as the reason. Keep the ruling, the alternatives, and the rest of the paragraph intact; this is a correction of a false mechanism sentence, not a supersession.
4. **Keep the pin green** without editing it.

**Required test boundary**: the pin's two module instances of the module's bytes, one process. That is the bug's own boundary and the only one that reproduces it. The existing single-instance row's pass either way is why it is not the acceptance evidence.

**Behavior and failure matrix**:

| Case | Expect |
|---|---|
| Two module instances, both call in one tick | one `git fetch --quiet`; second outcome `joined: true` (pin) |
| Two module instances, second call after the first finished | second starts its own fetch; `joined: false` (`tests/git-fetch-module-identity-lifecycle.test.ts`; the single-instance row covers one join, not a second call) |
| Same instance, one call | unchanged |
| Fetch fails or times out | outcome with `ok: false`, entry deleted, no rejection |
| A background joiner | `joined: true`, `stderr: ""` |

**Integration contract**: `fetchCheckout(root, opts)` is unchanged; `seat-sync` and `owner-asks` call it as before. The map holds promises, not outcomes, so a joiner still awaits the same run.

### Invariants

- **Cross-file conventions**: the module has no pi import; `git-run.ts` stays the only spawn helper.
- **Default values**: 10 s bound, no terminal prompt, both shapes as today.
- **Ordering assumptions**: the entry is registered synchronously before the first `await`, so a same-tick second caller joins.
- **Error handling**: never rejects; a failure is an outcome.

### Verification Criteria

- `bun test tests/git-fetch-module-identity.test.ts` — green.
- `bun test tests/seat-sync.test.ts` — green, unchanged.
- The pin's red-at-base and green-at-fix outputs are in the report with shas.
- Decision record's changed paragraph is quoted in the report.

### Structural Risks

- [ ] **Test surface**: the pin drives `fetchCheckout`, not a test-only reset.
- [ ] **No parallel path**: one map, one declaration; no lock file; no second join.
- [ ] **No unrequested changes**: four files.
- [ ] **Recovery logic**: the `finally` delete is the only cleanup and stays.
