/**
 * Pin for pi-config jobs: a running job's elapsed time is never negative when
 * the integer `now` precedes a fractional `cmd` mtime (WO-jobs-extension R7).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _testSetJobsHome, jobDir, readJob } from "../extensions/lib/jobs.ts";

const roots: string[] = [];
afterEach(() => {
	_testSetJobsHome(undefined);
	for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readJob running elapsed", () => {
	it("clamps elapsedMs at 0 when the fractional cmd mtime is ahead of the integer clock", () => {
		const home = mkdtempSync(join(tmpdir(), "pi-jobs-negative-elapsed-"));
		roots.push(home);
		_testSetJobsHome(home);
		const dir = jobDir("sess-1", "timed-running");
		mkdirSync(dir, { recursive: true });
		const cmd = join(dir, "cmd");
		writeFileSync(cmd, "x\n");
		utimesSync(cmd, 1_700_000_000.0005, 1_700_000_000.0005);
		const at = 1_700_000_000_000;
		expect(readJob({ sessionId: "sess-1", id: "timed-running", now: at })).toEqual({ state: "running", elapsedMs: 0 });
	});
});
