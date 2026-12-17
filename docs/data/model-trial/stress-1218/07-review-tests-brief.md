Review the tests of the complete landing at pi-config tip `fdbf331f3d5a9900d1e90cbd31fc68ee1d00f9bb` (clean tree). Build your own dimension matrix for both halves; do not treat the implementer's matrix as authority. You are read-only. Verdict APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK, findings at file:line. Two commits land: c039c42 (refspec half) and fdbf331 (verdict half, added mid-flight).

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
status complete; owner_asks none; invariant_exhaustiveness implicit (exit-status contract external to this repo, verified in tfd's docs_validate.py:4-6). files_modified `bin/lib/chatd_replay.py`, `tests/chatd-replay.test.ts`.

Refspec half: one production line, fetch refspec `+refs/heads/*:refs/remotes/origin/*`; override last. Two `record_at` rows on a real bare mirror; stand-in validator writes refs evidence outside the tree.

Verdict half: `record()` captures returncode; 0/1 silent; other codes raise `RuntimeError("tfd's docs_validate reached no verdict (exit N)")` before writing the snapshot; stderr inherited; docstring updated; existing stand-in exits 1; new exit-1 acceptance row asserts code 0 and snapshot content; new exit-2 refusal row asserts error text and no snapshot. `record_at` signature and burst job unchanged.

Test coverage: existing forwarding row (exit 1 findings, all verbs/snapshot), new exit-1 acceptance row, new exit-2 refusal row, existing unreachable-chatd row, two refspec rows (pin present, pin absent). Mutations: (1) refspec reverted → refspec row red; (2) fetch after override → red on root; (3) no-verdict check deleted → exit-2 row red; (4) accept only 0 → exit-1 row red. `rg -n 'refs/mirror' --glob '*.py' --glob '*.ts' .` → exit 1, zero hits. Assumptions: tfd's documented exit contract authoritative; evidence path baked into generated stand-in source. Deviations: none relative to the two directives; extension provenance noted for landing seat.

### (c) Files changed
- `bin/lib/chatd_replay.py`
- `tests/chatd-replay.test.ts`

### (d) Full test output at tip fdbf331, clean tree
`bun test tests/chatd-replay.test.ts`:
```
bun test v1.4.5 (a7733435c)
bun test v1.4.5 (a7733435c)

 9 pass
 0 fail
 24 expect() calls
Ran 9 tests across 1 file. [4.63s]
```
exit 0. `python3 -m py_compile bin/lib/chatd_replay.py` → exit 0. `rg -n 'refs/mirror' --glob '*.py' --glob '*.ts' .` → exit 1, no output.

Mutation 1 (refspec reverted; `-t 'gives its validator'`): red at `tests/chatd-replay.test.ts:245`, expected `refs/remotes/origin/bug-triage/x 1c38a8bd82610e4e3a3f5f72c1c7d3071fffa07e`, received only `refs/remotes/origin/hamster 00125f2ddb79b3a7f7200df6a52a2f62aedae44f`, 0 pass / 1 fail, exit 1. Full log `/tmp/chatd-replay-mut-1.log`.

Mutation 2 (fetch duplicated after override; same filter): red at `:244`, expected root `eb494e1e...`, received both refs at `7cb958f2...`, 0 pass / 1 fail, exit 1. `/tmp/chatd-replay-mut-2.log`.

Mutation 3 (no-verdict check deleted; `-t 'raises naming exit 2'`): `Expected: not 0`, received 0 at `:223`, 0 pass / 1 fail, exit 1. `/tmp/chatd-replay-mut-3.log`.

Mutation 4 (`not in (0, 1)` → `not in (0,)`; `-t 'accepts exit 1'`): `Expected: 0`, `Received: 1` at `:209`, 0 pass / 1 fail, exit 1. `/tmp/chatd-replay-mut-4.log`.

### (e) Project-context digest
- Convention: `record_at` is a module entry point imported by bin/burst-ci, not a CLI subcommand — `bin/burst-ci:123`, `bin/lib/chatd_replay.py:147`
- Invariant: temp checkout removed in `finally` — `bin/lib/chatd_replay.py:168`
- Invariant: `origin/hamster` root override follows fetch and stays last — `work-orders/WO-triage-replay-refs.md:26`
- Invariant: no snapshot written on no-verdict — `bin/lib/chatd_replay.py:140`
- Convention: `record()` passes parent env plus CHATD_SOCKET — `bin/lib/chatd_replay.py:130-132`
- Convention: child processes use `childEnv()` so `.env.test` NODE_ENV does not bleed — `tests/helpers/subagent-env.ts:92`
- Test convention: bare git fixtures with fixed commit identity — `tests/seat-sync.test.ts:70`
- Validator exit contract — tfd `scripts/docs_validate.py:4-6`
- Test command — `README.md:87`

### (f) Assumptions / deviations / issues
See draft report. No deviations claimed relative to the two directives; extension provenance noted for landing seat. No owner asks.

### (g) Diff base 464d20e..tip fdbf331
Refspec half (commit c039c42) added the two `record_at` rows and one-line fetch refspec; supplied verbatim to prior reviewer and unchanged. Verdict half diff:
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
