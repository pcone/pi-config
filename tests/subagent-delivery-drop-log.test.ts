/**
 * The funnel's drop log (BT6, issue #42): with no live session the delivery is
 * dropped *and recorded*, which the order states as part of the contract.
 *
 * `PI_ASYNC_DEBUG` is read once at module load, so a flag set inside a test is
 * invisible to a static import — and in a `bin/test` run another file has
 * usually loaded the extension first, with the flag off, whatever this file
 * does. The row therefore runs the delivery in a child process with the flag in
 * its env: a fresh module graph, the only shape that exercises the load-time
 * read at all.
 *
 * Run: bun test tests/subagent-delivery-drop-log.test.ts
 */

import { expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const debugLog = "/tmp/pi-async-debug.log";

it("the funnel records the drop in the debug log, keyed to the child", () => {
	const sessionId = `subagent-drop-${randomUUID()}`;
	const extensionUrl = join(import.meta.dir, "..", "extensions", "subagent-async", "index.ts");
	const helperUrl = join(import.meta.dir, "helpers", "running-subagent.ts");

	// The child imports the real module and the real stub, so the drop travels
	// the production path: deliverResult -> deliverToParent -> debugLog.
	const script = `
		const { stubRunningSubagent } = await import(${JSON.stringify(helperUrl)});
		const ext = await import(${JSON.stringify(extensionUrl)});
		ext._testSetLiveSessionCtx(null);
		const rs = stubRunningSubagent("drop-log-agent");
		rs.sessionId = ${JSON.stringify(sessionId)};
		rs.progress.turns = 3;
		console.log(JSON.stringify({ answer: ext.deliverResult(rs, 0), debug: ext.PI_ASYNC_DEBUG }));
	`;
	const child = Bun.spawnSync(["bun", "-e", script], {
		env: { ...process.env, PI_ASYNC_DEBUG: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(child.exitCode).toBe(0);

	const result = JSON.parse(child.stdout.toString().trim().split("\n").pop()!);
	// The flag reached the child's module load; without it the log line below
	// would be absent for the boring reason, not the interesting one.
	expect(result.debug).toBe(true);
	expect(result.answer).toBe("no-live-session");

	const log = existsSync(debugLog) ? readFileSync(debugLog, "utf8") : "";
	// The session id is unique per run, so a line from an earlier child or an
	// earlier row cannot satisfy this.
	expect(log).toContain(`dropping result for ${sessionId}`);
});
