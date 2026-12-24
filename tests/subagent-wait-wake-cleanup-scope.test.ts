/**
 * The e2e fixture's teardown removes only metas whose session ran in its chain's tree (#106: it once removed every
 * meta that appeared while its chain ran, a concurrent row's or a live worker's included).
 *
 * Runs the real e2e row through a synthetic registry seam:
 * - a stub `PI_BIN` flags its start, writes the two faux wake markers, reports the wake on RPC, and blocks until killed;
 * - the preload lists a baseline meta, plus a foreign meta once the stub has started, and reads the foreign meta
 *   as another session's (`cwd` outside the chain's tree);
 * - its `rmSync`/`unlinkSync` calls for that foreign SID are recorded, not run.
 * Nothing scans or deletes the box's live `/tmp` registry.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const ROW = "1: nested parks wake at both levels";

const PRELOAD = `
import { spyOn } from "bun:test";
import * as fs from "node:fs";

const audit = process.env.PIN_CLEANUP_AUDIT!;
const realReaddir = fs.readdirSync;

function registryPath(path: unknown): boolean {
	const p = String(path);
	return p === "/tmp"
		|| p === process.env.PI_SUBAGENT_META_DIR
		|| /^\\/tmp\\/pi-subagent-meta[^/]*$/.test(p);
}

// The foreign meta appears once the chain's pi has started, as another session's would while the chain runs.
function syntheticRegistry(): string[] {
	const names = ["pi-subagent-baseline.meta.json"];
	if (fs.existsSync(process.env.PIN_FOREIGN_FLAG!)) names.push("pi-subagent-foreign-probe.meta.json");
	return names;
}

spyOn(fs, "readdirSync").mockImplementation(((path: any, ...rest: any[]) =>
	registryPath(path) ? syntheticRegistry() : (realReaddir as any)(path, ...rest)) as any);

// The foreign meta reads as another session's, so the cleanup's own scope rule must keep it, not a failed read.
const realReadFile = fs.readFileSync;
spyOn(fs, "readFileSync").mockImplementation(((path: any, ...rest: any[]) =>
	String(path) === "/tmp/pi-subagent-foreign-probe.meta.json"
		? JSON.stringify({ cwd: "/nonexistent/other-session" })
		: (realReadFile as any)(path, ...rest)) as any);

const realRm = fs.rmSync;
spyOn(fs, "rmSync").mockImplementation(((path: any, ...rest: any[]) => {
	if (String(path).includes("pi-subagent-foreign-probe")) {
		fs.appendFileSync(audit, "rmSync " + String(path) + "\\n");
		return;
	}
	return (realRm as any)(path, ...rest);
}) as any);

const realUnlink = fs.unlinkSync;
spyOn(fs, "unlinkSync").mockImplementation(((path: any, ...rest: any[]) => {
	if (String(path).includes("pi-subagent-foreign-probe")) {
		fs.appendFileSync(audit, "unlinkSync " + String(path) + "\\n");
		return;
	}
	return (realUnlink as any)(path, ...rest);
}) as any);
`;

// Writes both wake markers, reports the subject's wake on its RPC stdout, then blocks on stdin until the chain's
// teardown kills its group: nothing here waits on a clock.
const FAKE_PI = `#!/bin/sh
: > "$PIN_FOREIGN_FLAG"
printf '%s\\n' \\
	'depth=1 call=2 repeat=no model=faux/faux-1 {"text":"MID-WOKE"}' \\
	'depth=0 call=2 repeat=no model=faux/faux-1 {"text":"SUBJECT-WOKE"}' >> "$PI_FAUX_LOG"
printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"SUBJECT-WOKE"}]}}'
exec cat >/dev/null
`;

/** What the harness injects into a subagent session; the e2e row stamps its own. */
let restoreEnv: () => void;
beforeAll(() => {
	restoreEnv = scrubSubagentEnv();
});
afterAll(() => {
	restoreEnv();
});

describe("subagent-wait-wake-e2e cleanup scope", () => {
	it("leaves a foreign meta that appeared while its chain ran", () => {
		const dir = mkdtempSync(join(tmpdir(), "cleanup-scope-pin-"));
		try {
			const audit = join(dir, "audit.log");
			writeFileSync(audit, "");
			const fakePi = join(dir, "fake-pi.sh");
			writeFileSync(fakePi, FAKE_PI);
			chmodSync(fakePi, 0o755);
			const preload = join(dir, "synthetic-registry.ts");
			writeFileSync(preload, PRELOAD);

			const run = spawnSync("bun", [`--preload=${preload}`, "test", "tests/subagent-wait-wake-e2e.test.ts", "-t", ROW], {
				cwd: REPO,
				env: childEnv({ HEAVY_SLOT_HELD: "1", PI_BIN: fakePi, PIN_CLEANUP_AUDIT: audit, PIN_FOREIGN_FLAG: join(dir, "foreign-appeared") }),
				encoding: "utf8",
				timeout: 30_000,
			});
			expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
			expect(readFileSync(audit, "utf8")).toBe("");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);
});
