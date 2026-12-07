/**
 * WO-disk-cruft D4 S3: a cargo target dir under `~/Developer/notes` goes after
 * `TARGET_IDLE_HOURS` idle with no process inside. Every row runs in a temp home
 * (`_testSetReaperHome`, or the `home` option); nothing reads the box's notes.
 *
 * Run: bun test tests/notes-build-output.test.ts
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _testSetReaperHome, describePassRemovals } from "../extensions/lib/checkout-reaper.ts";
import { dropIdleNotesBuildOutput, findCargoTargetDirs } from "../extensions/lib/notes-build-output.ts";
import { runReapPass } from "../extensions/subagent-async/reap-pass.ts";

setDefaultTimeout(60_000);

const SIG = "Signature: 8a477f597d28d172789f06886806bc55";
const CARGO_TAG = `${SIG}\n# This file is a cache directory tag created by cargo.\n`;
const HOUR = 3_600_000;
const NOW = Date.now();
const noProcesses = async () => ({ cwds: [], problem: null });

let home: string;
let notes: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "pi-notes-build-"));
	notes = join(home, "Developer", "notes");
	mkdirSync(join(home, "Developer", "wt"), { recursive: true });
	mkdirSync(notes, { recursive: true });
});

afterEach(() => {
	_testSetReaperHome(undefined);
	rmSync(home, { recursive: true, force: true });
});

function tagDir(dir: string, content: string = CARGO_TAG): void {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "CACHEDIR.TAG"), content);
}

/** Set every entry's mtime under `dir` (symlinks left alone) to `whenMs`. Call last:
 *  writes after this would move the directory mtimes again. */
function ageTree(dir: string, whenMs: number): void {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		const st = lstatSync(p);
		if (st.isSymbolicLink()) continue;
		if (st.isDirectory()) ageTree(p, whenMs);
		utimesSync(p, whenMs / 1000, whenMs / 1000);
	}
	utimesSync(dir, whenMs / 1000, whenMs / 1000);
}

describe("notes build output: the removal rule", () => {
	it("removes a cargo target idle 5h at any depth and keeps the text beside it", async () => {
		const target = join(notes, "gh573", "target-r1");
		tagDir(target);
		writeFileSync(join(target, "debug.bin"), "x".repeat(4096));
		const sibling = join(notes, "gh573", "README.md");
		writeFileSync(sibling, "notes");
		const mutation = join(notes, "wo567", "m", "12", "target");
		tagDir(mutation);
		ageTree(target, NOW - 5 * HOUR);
		ageTree(mutation, NOW - 5 * HOUR);
		ageTree(join(notes, "gh573"), NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => d.path).sort()).toEqual([mutation, target].sort());
		expect(existsSync(target)).toBe(false);
		expect(existsSync(mutation)).toBe(false);
		expect(readFileSync(sibling, "utf8")).toBe("notes");
		expect(result.dropped.find((d) => d.path === target)?.bytes).toBeGreaterThan(0);
	});

	it("keeps a cargo target idle 3h", async () => {
		const target = join(notes, "gh573", "target-r1");
		tagDir(target);
		ageTree(target, NOW - 3 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(target, "CACHEDIR.TAG"))).toBe(true);
	});

	it("keeps a dir with no tag, a wrong signature, a signature off line 1, or no cargo named", async () => {
		const untagged = join(notes, "a", "target");
		mkdirSync(untagged, { recursive: true });
		writeFileSync(join(untagged, "x.bin"), "x");
		const wrongSig = join(notes, "b", "target");
		tagDir(wrongSig, `Signature: 00000000000000000000000000000000\n# created by cargo\n`);
		const sigOnLine2 = join(notes, "c", "target");
		tagDir(sigOnLine2, `# header\n${SIG}\n# created by cargo\n`);
		const noCargo = join(notes, "d", "target");
		tagDir(noCargo, `${SIG}\n# created by some other tool\n`);
		for (const d of [untagged, wrongSig, sigOnLine2, noCargo]) ageTree(d, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		for (const d of [untagged, wrongSig, sigOnLine2, noCargo]) expect(existsSync(d)).toBe(true);
	});

	it("counts a tag nested inside a target once, as the outer target", async () => {
		const outer = join(notes, "gh573", "target-r1");
		tagDir(outer);
		tagDir(join(outer, "aarch64-apple-darwin"));
		ageTree(outer, NOW - 5 * HOUR);

		expect(findCargoTargetDirs(notes)).toEqual([outer]);
		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.dropped.map((d) => d.path)).toEqual([outer]);
	});

	it("keeps an idle target a process has its cwd inside", async () => {
		const target = join(notes, "gh573", "target-r1");
		tagDir(target);
		mkdirSync(join(target, "debug"));
		ageTree(target, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({
			home,
			now: NOW,
			listCwds: async () => ({ cwds: [{ pid: 4321, cwd: join(target, "debug") }], problem: null }),
		});

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(target, "CACHEDIR.TAG"))).toBe(true);
	});

	it("keeps an idle target when the process sweep cannot answer", async () => {
		const target = join(notes, "gh573", "target-r1");
		tagDir(target);
		ageTree(target, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({
			home,
			now: NOW,
			listCwds: async () => ({ cwds: [], problem: "lsof -d cwd failed: exit 1" }),
		});

		expect(result.dropped).toEqual([]);
		expect(result.problems).toEqual(["lsof -d cwd failed: exit 1"]);
		expect(existsSync(join(target, "CACHEDIR.TAG"))).toBe(true);
	});

	it("never follows a symlink to a tagged dir outside notes", async () => {
		const outside = join(home, "elsewhere", "target");
		tagDir(outside);
		ageTree(outside, NOW - 5 * HOUR);
		mkdirSync(join(notes, "gh573"));
		symlinkSync(outside, join(notes, "gh573", "linked-target"));

		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(outside, "CACHEDIR.TAG"))).toBe(true);
	});

	it("never removes a topic folder, even when it is itself tagged", async () => {
		const topic = join(notes, "gh573");
		tagDir(topic);
		writeFileSync(join(topic, "README.md"), "notes");
		ageTree(topic, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: NOW, listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(topic, "README.md"))).toBe(true);
	});
});

describe("notes build output: the pass", () => {
	it("runs from runReapPass and the report and session notice name the dropped dir", async () => {
		_testSetReaperHome(home);
		const target = join(notes, "gh573", "target-r1");
		tagDir(target);
		writeFileSync(join(target, "debug.bin"), "x".repeat(4096));
		ageTree(target, NOW - 5 * HOUR);

		const outcome = await runReapPass({ selfSessionId: "bin/reap: no session", lockFile: join(home, "reap.lock") });

		expect(outcome.ran).toBe(true);
		if (!outcome.ran) return;
		expect(outcome.report.notesDropped?.map((d) => d.path)).toEqual([target]);
		expect(existsSync(target)).toBe(false);
		const text = describePassRemovals(outcome.report);
		expect(text).toContain(target);
		expect(text).toContain("notes dir(s)");
		const onDisk = JSON.parse(readFileSync(join(home, "Developer", "wt", ".reaper-report.json"), "utf8"));
		expect(onDisk.notesDropped.map((d: { path: string }) => d.path)).toEqual([target]);
	});
});
