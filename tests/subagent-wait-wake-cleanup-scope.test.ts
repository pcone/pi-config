/**
 * `runChain` in `subagent-wait-wake-e2e.test.ts` snapshots every meta in the
 * shared registry before its chain and removes every meta that appeared during
 * it. A meta another test or worker created while the chain ran is removed by
 * `removeSpawnArtifacts`, including its log, socket and transcript.
 *
 * Runs the real e2e row through a synthetic registry seam:
 * - a stub `PI_BIN` writes the two faux wake markers and waits to be killed;
 * - the preload makes the fixture's registry snapshot list a baseline file
 *   first and an additional foreign meta on every later read;
 * - its `rmSync`/`unlinkSync` calls for that foreign SID are recorded, not run.
 * Nothing scans or deletes the box's live `/tmp` registry.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const ROW = "1: nested parks wake at both levels";

const PRELOAD = `
import { spyOn } from "bun:test";
import * as fs from "node:fs";

const audit = process.env.PIN_CLEANUP_AUDIT!;
const realReaddir = fs.readdirSync;
let registryReads = 0;

function registryPath(path: unknown): boolean {
	const p = String(path);
	return p === "/tmp"
		|| p === process.env.PI_SUBAGENT_META_DIR
		|| /^\\/tmp\\/pi-subagent-meta[^/]*$/.test(p);
}

function syntheticRegistry(): string[] {
	registryReads++;
	const names = ["pi-subagent-baseline.meta.json"];
	if (registryReads > 1) names.push("pi-subagent-foreign-probe.meta.json");
	return names;
}

spyOn(fs, "readdirSync").mockImplementation(((path: any, ...rest: any[]) =>
	registryPath(path) ? syntheticRegistry() : (realReaddir as any)(path, ...rest)) as any);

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
printf '%s\\n' \\
	'depth=1 call=2 repeat=no model=faux/faux-1 {"text":"MID-WOKE"}' \\
	'depth=0 call=2 repeat=no model=faux/faux-1 {"text":"SUBJECT-WOKE"}' >> "$PI_FAUX_LOG"
printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"SUBJECT-WOKE"}]}}'
exec cat >/dev/null
`;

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
				env: { ...process.env, HEAVY_SLOT_HELD: "1", PI_BIN: fakePi, PIN_CLEANUP_AUDIT: audit },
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
