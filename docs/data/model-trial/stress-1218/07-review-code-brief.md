Review the complete implementation at pi-config tip `fdbf331f3d5a9900d1e90cbd31fc68ee1d00f9bb` (clean tree). You are read-only. Verdict APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK, findings at file:line. Do not judge whether a departure is justified; the owner rules on departures. Two commits land: c039c42 (refspec half) and fdbf331 (verdict half, added by a mid-flight scope extension). Review both.

### (a) Work order text, verbatim from `work-orders/WO-triage-replay-refs.md`
# WO-triage-replay-refs: the replay checkout carries the refs its validator reads

**Origin:** jerry's report from the W591/W607 docs landing (burst job `20261214T081246935679Z-jerry-c50c80806`): `docs_validate` inside `record_at`'s temp checkout crashed with `RuntimeError: pin-branch check: this checkout carries no origin/bug-triage refs`, the job logged `docs_validate: no verdict — a check crashed`, and shipped.
**Repo:** pi-config. **Review policy:** required (`review-code` + `review-tests`).

## Cause

`bin/lib/chatd_replay.py:156` builds the temp tfd checkout with

```python
git fetch --no-tags <mirror> +refs/heads/*:refs/mirror/*
```

then sets `refs/remotes/origin/hamster` to the root commit (`:161`). It runs tfd's `scripts/docs_validate.py` in that tree (`:129`), which runs tfd's `scripts/pin_branches.py:88-101`. That check reads `refs/remotes/origin/bug-triage/*` and raises when the list is empty, because "an unmerged pin cannot be told from a typo".

`refs/mirror/*` is read by nothing: `rg -n 'refs/mirror' --glob '*.py' --glob '*.ts' .` finds only that one fetch line. The refspec is wrong as well as unused — the tree it produces cannot satisfy the validator it exists to run.

## Fix

Fetch heads into the refs a checkout normally has:

```python
git fetch --no-tags <mirror> +refs/heads/*:refs/remotes/origin/*
```

Keep the `update-ref refs/remotes/origin/hamster <root>` after it: the fetch sets `origin/hamster` to the mirror's hamster, and the root-commit override is what makes the validator ask about every citation. Order matters; the override must stay last.

Nothing else changes: the tree is still a temp dir under `scratch`, still removed in `finally`, still carries the `node_modules/agent-chat` symlink.

## Acceptance rows

One new row in `tests/chatd-replay.test.ts`, alongside the existing `record` rows:

| Row | Mutation that must red it |
|---|---|
| `record_at` gives its validator a checkout with `refs/remotes/origin/bug-triage/<name>` present for each `bug-triage/*` head in the mirror, and `origin/hamster` at the root commit | the fetch refspec reverted to `+refs/heads/*:refs/mirror/*` — the row reds naming the missing ref |
| A mirror with no `bug-triage` heads still records: the tree has `origin/hamster` and no `bug-triage` refs, and the run succeeds | (none needed; it is the shape the old fixture had) |

Build the fixture as a real bare mirror (`git init --bare`, commits on `hamster`, one `bug-triage/x` head) whose `scripts/docs_validate.py` is a stand-in that writes `git for-each-ref refs/remotes` output to a path outside the tree (the tree is deleted in `finally`, so the evidence has to land outside it). Assert on that file, not on the tree.

## Constraints

- Python only in `bin/lib/chatd_replay.py`; test-only elsewhere.
- No new CLI flag, env var or public surface.
- `bun test tests/chatd-replay.test.ts` green at the tip. The full suite belongs to the landing seat.
- Report the two mutations' exact output, and `rg -n 'refs/mirror'` at your tip (it must be 0 hits).

### Mid-flight scope extension, verbatim from the steering message
Scope extension from the tfd triage seat's measurement (do this before finishing): the same file has the fail-open half of the same report.

`record()` at `bin/lib/chatd_replay.py:129` runs tfd's `scripts/docs_validate.py` and **discards its exit status** (the docstring even says so). tfd's contract (`scripts/docs_validate.py:4`) is 0 valid, 1 findings, 2 no verdict; both in-repo readers block on 2. On a box whose checkout lacks the refs, the validator exits 2, `record` returns normally, and the burst job ships a snapshot recorded from a crashed run.

Change, in the same file:
- Capture the return code. 0 and 1 are verdicts and stay silent (1 = findings, which the recording does not care about). Any other code raises `RuntimeError` naming the code and the fact that the validator reached no verdict, e.g. `tfd's docs_validate reached no verdict (exit 2)`.
- Keep stderr inherited so the validator's own message still reaches the log.
- Update the docstring line "The validator's own exit status is not checked" to say what is now true.
- The existing test stand-in exits 3; give it exit 1 (a findings verdict) so that row keeps testing what it tests, and add a row whose stand-in exits 2 asserting the `RuntimeError`, plus one whose stand-in exits 1 asserting the recording still succeeds.

Do not change `record_at`'s signature or the burst job. Report both halves: the refspec rows and the verdict rows, with the exit-2 mutation red and the exit-1 case green.

Verified citation: tfd worktree `~/Developer/wt/subagents/tfd-triage-62b16805ec38/scripts/docs_validate.py:4-6` states exit 0 valid, 1 findings, 2 no verdict; `NO_VERDICT = 2` at :11.

### (b) Draft completion report
status complete; owner_asks none; invariant_exhaustiveness implicit (the exit-status contract was external to this repo and was verified in tfd's docs_validate.py:4-6). files_modified `bin/lib/chatd_replay.py`, `tests/chatd-replay.test.ts`.

Refspec half: one production line, fetch refspec `+refs/heads/*:refs/remotes/origin/*`; `update-ref refs/remotes/origin/hamster <root>` remains after it and last. Two `record_at` rows on a real `git init --bare` mirror with two hamster commits and one `bug-triage/x` head; stand-in validator writes `git for-each-ref refs/remotes` outside the temp tree; assertions read that file.

Verdict half: `record()` captures `result.returncode`; 0 and 1 stay silent; other codes raise `RuntimeError("tfd's docs_validate reached no verdict (exit N)")` before writing the snapshot. stderr stays inherited (no `stderr=` argument). Docstring updated. Existing stand-in now exits 1; added exit-1 acceptance row (asserts code 0 and snapshot content) and exit-2 refusal row (asserts error text and no snapshot). `record_at` signature and bin/burst-ci unchanged.

Mutations: (1) refspec reverted → refspec row red naming missing pin ref; (2) fetch duplicated after override → red on root assertion; (3) no-verdict check deleted → exit-2 row red; (4) accept only 0 → exit-1 row red. `rg -n 'refs/mirror' --glob '*.py' --glob '*.ts' .` → exit 1, zero hits. Assumptions: tfd's documented exit contract is authoritative; the stand-in gets its evidence path baked into generated source rather than passed by name. Deviations: none relative to the two directives; the extension was dispatched mid-flight without an owner ruling in this repo — landing seat should note that. Issues: no code issues found; prior round-1 low notes were a duplicated local git() test helper and two stale docs references.

### (c) Files changed
- `bin/lib/chatd_replay.py` (production)
- `tests/chatd-replay.test.ts` (test-only)

### (d) Full build/test output and git state at tip fdbf331, `git status --porcelain` empty
`bun test tests/chatd-replay.test.ts`:
```
bun test v1.4.5 (a7733435c)
bun test v1.4.5 (a7733435c)

 9 pass
 0 fail
 24 expect() calls
Ran 9 tests across 1 file. [4.63s]
```
exit 0. `python3 -m py_compile bin/lib/chatd_replay.py` → exit 0. No lint script in this repo (no package.json).

Mutation 1 (`bun test tests/chatd-replay.test.ts -t 'gives its validator'`, refspec reverted):
```
bun test v1.4.5 (a7733435c)
heavy: waiting for a core out of 8, longest holder pid 1238256 (python3 -u tests/run_tests.py --jobs 2 ffi custom_literals …, 5m56s, ~/Developer/wt/tfd-556-rebase)
bun test v1.4.5 (a7733435c)

tests/chatd-replay.test.ts:
240 | 		const r = await recordAt(f);
241 | 
242 | 		expect(r.code).toBe(0);
243 | 		const lines = refs(f);
244 | 		expect(lines).toContain(`refs/remotes/origin/hamster ${f.root}`);
245 | 		expect(lines).toContain(`refs/remotes/origin/bug-triage/x ${f.head}`);
                      ^
error: expect(received).toContain(expected)

Expected to contain: "refs/remotes/origin/bug-triage/x 1c38a8bd82610e4e3a3f5f72c1c7d3071fffa07e"
Received: [ "refs/remotes/origin/hamster 00125f2ddb79b3a7f7200df6a52a2f62aedae44f" ]

      at <anonymous> (/home/agent/Developer/wt/subagents/pi-config-8f0a7a996e2e/tests/chatd-replay.test.ts:245:17)
(fail) record_at > gives its validator origin/bug-triage refs and origin/hamster at the root commit [875.40ms]

 0 pass
 8 filtered out
 1 fail
 3 expect() calls
Ran 1 test across 1 file. [921.00ms]
```
exit 1.

Mutation 2 (`bun test tests/chatd-replay.test.ts -t 'gives its validator'`, fetch duplicated after override):
```
bun test v1.4.5 (a7733435c)
bun test v1.4.5 (a7733435c)

tests/chatd-replay.test.ts:
239 | 		const f = mirrorFixture(tmp(), true);
240 | 		const r = await recordAt(f);
241 | 
242 | 		expect(r.code).toBe(0);
243 | 		const lines = refs(f);
244 | 		expect(lines).toContain(`refs/remotes/origin/hamster ${f.root}`);
                      ^
error: expect(received).toContain(expected)

Expected to contain: "refs/remotes/origin/hamster eb494e1e97215fa7078f17e02cce63070a0068ee"
Received: [ "refs/remotes/origin/bug-triage/x 7cb958f2dc62c420354e3245d153d7aa0f484cf2", "refs/remotes/origin/hamster 7cb958f2dc62c420354e3245d153d7aa0f484cf2" ]

      at <anonymous> (/home/agent/Developer/wt/subagents/pi-config-8f0a7a996e2e/tests/chatd-replay.test.ts:244:17)
(fail) record_at > gives its validator origin/bug-triage refs and origin/hamster at the root commit [938.54ms]

 0 pass
 8 filtered out
 1 fail
 2 expect() calls
Ran 1 test across 1 file. [1013.00ms]
```
exit 1.

Mutation 3 (`bun test tests/chatd-replay.test.ts -t 'raises naming exit 2'`, no-verdict check deleted):
```
bun test v1.4.5 (a7733435c)
bun test v1.4.5 (a7733435c)

tests/chatd-replay.test.ts:
218 | 		fakeChatd(upstream, []);
219 | 		const out = join(dir, "snap.json");
220 | 
221 | 		const r = await run(["record", standIn(dir, 2), out], { CHATD_SOCKET: upstream });
222 | 
223 | 		expect(r.code).not.toBe(0);
                           ^
error: expect(received).not.toBe(expected)

Expected: not 0

      at <anonymous> (/home/agent/Developer/wt/subagents/pi-config-8f0a7a996e2e/tests/chatd-replay.test.ts:223:22)
(fail) record > raises naming exit 2 when the validator reaches no verdict [690.59ms]

 0 pass
 8 filtered out
 1 fail
 1 expect() calls
Ran 1 test across 1 file. [768.00ms]
```
exit 1.

Mutation 4 (`bun test tests/chatd-replay.test.ts -t 'accepts exit 1'`, `not in (0, 1)` → `not in (0,)`):
```
bun test v1.4.5 (a7733435c)
heavy: waiting for a core out of 8, longest holder pid 1238256 (python3 -u tests/run_tests.py --jobs 2 ffi custom_literals …, 6m02s, ~/Developer/wt/tfd-556-rebase)
bun test v1.4.5 (a7733435c)

tests/chatd-replay.test.ts:
204 | 		fakeChatd(upstream, []);
205 | 		const out = join(dir, "snap.json");
206 | 
207 | 		const r = await run(["record", standIn(dir, 1), out], { CHATD_SOCKET: upstream });
208 | 
209 | 		expect(r.code).toBe(0);
                       ^
error: expect(received).toBe(expected)

Expected: 0
Received: 1

      at <anonymous> (/home/agent/Developer/wt/subagents/pi-config-8f0a7a996e2e/tests/chatd-replay.test.ts:209:18)
(fail) record > accepts exit 1 from the validator and still writes the snapshot [712.53ms]

 0 pass
 8 filtered out
 1 fail
 1 expect() calls
Ran 1 test across 1 file. [776.00ms]
```
exit 1.

`git show --stat --oneline HEAD~1 HEAD`:
```
c039c42 fix replay checkout refspec and pin its validator refs
 bin/lib/chatd_replay.py    |   2 +-
 tests/chatd-replay.test.ts | 113 +++++++++++++++++++++++++++++++++++++++++++--
 2 files changed, 111 insertions(+), 4 deletions(-)
fdbf331 fail the recording when tfd's validator reaches no verdict
 bin/lib/chatd_replay.py    | 13 ++++++++-----
 tests/chatd-replay.test.ts | 37 ++++++++++++++++++++++++++++++++-----
 2 files changed, 40 insertions(+), 10 deletions(-)
```

### (e) Project-context digest
- Convention: `record_at` is a module entry point imported by bin/burst-ci, not a CLI subcommand — `bin/burst-ci:123`, `bin/lib/chatd_replay.py:147`
- Invariant: temp checkout removed in `finally` — `bin/lib/chatd_replay.py:168`
- Invariant: `origin/hamster` root override follows the fetch and stays last — `work-orders/WO-triage-replay-refs.md:26`
- Invariant: no snapshot written on no-verdict — `bin/lib/chatd_replay.py:140`
- Error-handling pattern: git subprocesses use `check=True`; proxy failures raise — `bin/lib/chatd_replay.py:139`
- Convention: `record()` passes parent env plus CHATD_SOCKET to the validator — `bin/lib/chatd_replay.py:130-132`
- Convention: child processes use `childEnv()` so `.env.test` NODE_ENV does not bleed — `tests/helpers/subagent-env.ts:92`
- Test convention: bare git fixtures with fixed commit identity — `tests/seat-sync.test.ts:70`
- Validator exit contract — tfd `scripts/docs_validate.py:4-6`
- Test command — `README.md:87`

### (f) Assumptions / deviations / issues
See draft report. No deviations claimed relative to the two directives; the extension provenance is noted for the landing seat. No owner asks from this report.

### (g) Diff, base 464d20e..tip fdbf331 (two commits)
Refspec half diff was supplied to the earlier reviewer and is unchanged. Verdict half diff:
```diff
diff --git a/bin/lib/chatd_replay.py b/bin/lib/chatd_replay.py
index b83442d..7d12638 100644
--- a/bin/lib/chatd_replay.py
+++ b/bin/lib/chatd_replay.py
@@ -85,9 +85,10 @@ def listen(handler, path):
 
 def record(tfd_checkout, out_json):
     """Run tfd's validator against a proxy that forwards `quote` to the live chatd, and write the
-    recorded request/reply pairs to `out_json`. The validator's own exit status is not checked.
+    recorded request/reply pairs to `out_json`. Exit 0 and 1 are verdicts; any other status raises.
 
-    Raises when the live chatd cannot be reached or answers outside the line protocol."""
+    Raises when the live chatd cannot be reached, answers outside the line protocol, or the
+    validator reaches no verdict."""
     upstream = upstream_path()
     pairs = {}
     failures = []
@@ -126,13 +127,15 @@ def record(tfd_checkout, out_json):
         thread = threading.Thread(target=server.serve_forever, daemon=True)
         thread.start()
         try:
-            subprocess.run([sys.executable, "-I", "scripts/docs_validate.py"], cwd=tfd_checkout,
-                           env={**os.environ, "CHATD_SOCKET": path}, stdin=subprocess.DEVNULL,
-                           stdout=subprocess.DEVNULL)
+            result = subprocess.run([sys.executable, "-I", "scripts/docs_validate.py"], cwd=tfd_checkout,
+                                    env={**os.environ, "CHATD_SOCKET": path}, stdin=subprocess.DEVNULL,
+                                    stdout=subprocess.DEVNULL)
         finally:
             server.shutdown()
             server.server_close()
             thread.join()
+    if result.returncode not in (0, 1):
+        raise RuntimeError(f"tfd's docs_validate reached no verdict (exit {result.returncode})")
     if failures:
         raise RuntimeError(f"recording failed: {failures[0]} ({len(failures)} failed requests)")
     with open(out_json, "w") as f:
diff --git a/tests/chatd-replay.test.ts b/tests/chatd-replay.test.ts
index 4ac6d28..cb62cf6 100644
--- a/tests/chatd-replay.test.ts
+++ b/tests/chatd-replay.test.ts
@@ -6,7 +6,7 @@ import { afterEach, describe, expect, it } from "bun:test";
 import { spawn, spawnSync } from "node:child_process";
 import { createServer, connect, type Server } from "node:net";
-import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
+import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
 import { tmpdir } from "node:os";
 import { join } from "node:path";
 
@@ -76,8 +76,8 @@ function run(
 	});
 }
 
-/** A stand-in tfd checkout whose validator sends one `quote` and one other verb, saving both replies. */
-function standIn(dir: string): string {
+/** A stand-in tfd checkout whose validator sends one `quote` and one other verb, then exits `code`. */
+function standIn(dir: string, code = 1): string {
 	const checkout = join(dir, "tfd");
 	mkdirSync(join(checkout, "scripts"), { recursive: true });
 	writeFileSync(
@@ -90,7 +90,7 @@ def ask(req):
         return json.loads(s.makefile().readline())
 out = [ask(${JSON.stringify(QUOTE)}), ask({"id": 2, "verb": "attach", "room": "!r:x"})]
 json.dump(out, open("replies.json", "w"))
-raise SystemExit(3)
+raise SystemExit(${code})
 `,
 	);
 	return checkout;
@@ -188,7 +188,7 @@ describe("record", () => {
 
 		const r = await run(["record", checkout, out], { CHATD_SOCKET: upstream });
 
-		expect(r.code).toBe(0); // the validator exited 3; that is not the recording's status
+		expect(r.code).toBe(0); // the validator exited 1 on findings; that is not the recording's status
 		expect(seen).toEqual([QUOTE]);
 		const [quoted, other] = JSON.parse(readFileSync(join(checkout, "replies.json"), "utf8"));
 		expect(quoted).toEqual({ id: 1, ...ANSWER });
@@ -198,6 +198,33 @@ describe("record", () => {
 		expect(snap).toEqual([{ request, reply: ANSWER }]);
 	});
 
+	it("accepts exit 1 from the validator and still writes the snapshot", async () => {
+		const dir = tmp();
+		const upstream = join(dir, "up.sock");
+		fakeChatd(upstream, []);
+		const out = join(dir, "snap.json");
+
+		const r = await run(["record", standIn(dir, 1), out], { CHATD_SOCKET: upstream });
+
+		expect(r.code).toBe(0);
+		expect(r.out).toContain("recorded 1 quote answers");
+		const { id: _id, ...request } = QUOTE;
+		expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([{ request, reply: ANSWER }]);
+	});
+
+	it("raises naming exit 2 when the validator reaches no verdict", async () => {
+		const dir = tmp();
+		const upstream = join(dir, "up.sock");
+		fakeChatd(upstream, []);
+		const out = join(dir, "snap.json");
+
+		const r = await run(["record", standIn(dir, 2), out], { CHATD_SOCKET: upstream });
+
+		expect(r.code).not.toBe(0);
+		expect(r.out).toContain("tfd's docs_validate reached no verdict (exit 2)");
+		expect(existsSync(out)).toBe(false);
+	});
+
 	it("raises when the live chatd is unreachable", async () => {
 		const dir = tmp();
 		const checkout = standIn(dir);
```
