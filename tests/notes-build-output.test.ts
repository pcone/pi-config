/**
 * WO-disk-cruft D4 S3: a cargo target dir under `~/Developer/notes` goes after
 * `TARGET_IDLE_HOURS` idle with no process inside. Every row runs in a temp home
 * (`_testSetReaperHome`, or the `home` option); nothing reads the box's notes.
 *
 * Run: bun test tests/notes-build-output.test.ts
 */

import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _testSetReaperHome, describePassRemovals } from "../extensions/lib/checkout-reaper.ts";
import { dropIdleNotesBuildOutput, findCargoTargetDirs } from "../extensions/lib/notes-build-output.ts";
import { runReapPass } from "../extensions/subagent-async/reap-pass.ts";
import { childEnv } from "./helpers/subagent-env.ts";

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

/** Injected clocks: a checkout's ctime is the real creation time, so `now` moves the
 *  idle test without a wait. `now` = creation + 73 h is idle; creation + 71 h is not. */
describe("notes build output: git checkouts", () => {
	const idleNow = () => Date.now() + 73 * HOUR;

	/** A clone: a `.git` directory and one work file. */
	function makeClone(dir: string): void {
		mkdirSync(join(dir, ".git"), { recursive: true });
		writeFileSync(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
		writeFileSync(join(dir, "README.md"), "work");
	}

	function git(cwd: string, ...args: string[]): string {
		return execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], {
			cwd,
			env: childEnv(),
			encoding: "utf8",
		});
	}

	it("removes an idle clone and keeps the text beside it", async () => {
		const clone = join(notes, "gh573", "clone");
		makeClone(clone);
		const note = join(notes, "gh573", "README.md");
		writeFileSync(note, "notes");

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[clone, "checkout"]]);
		expect(existsSync(clone)).toBe(false);
		expect(readFileSync(note, "utf8")).toBe("notes");
	});

	it("keeps a checkout whose newest ctime is 71 h old, mtimes months old", async () => {
		const clone = join(notes, "gh573", "clone");
		makeClone(clone);
		ageTree(clone, NOW - 120 * 24 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: Date.now() + 71 * HOUR, listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(clone, ".git", "HEAD"))).toBe(true);
	});

	it("keeps a cp -p copy: months-old mtimes, fresh ctime", async () => {
		const src = join(home, "src-clone");
		makeClone(src);
		ageTree(src, NOW - 120 * 24 * HOUR);
		const copy = join(notes, "gh573", "clone");
		mkdirSync(join(notes, "gh573"));
		execFileSync("cp", ["-Rp", src, copy], { env: childEnv() });
		expect(lstatSync(join(copy, "README.md")).mtimeMs).toBeLessThan(NOW - 100 * 24 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: Date.now(), listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(copy, "README.md"))).toBe(true);
	});

	it("keeps a checkout at topic depth, notes/<topic>/.git, however idle", async () => {
		const topic = join(notes, "gh573");
		makeClone(topic);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(topic, ".git", "HEAD"))).toBe(true);
	});

	it("does not report a checkout nested in an idle one", async () => {
		const outer = join(notes, "gh573", "outer");
		makeClone(outer);
		const inner = join(outer, "vendor", "inner");
		makeClone(inner);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[outer, "checkout"]]);
		expect(existsSync(outer)).toBe(false);
	});

	it("removes a cargo target idle 4h inside a live checkout, and keeps the checkout", async () => {
		const clone = join(notes, "gh573", "clone");
		makeClone(clone);
		const target = join(clone, "target");
		tagDir(target);
		writeFileSync(join(target, "debug.bin"), "x".repeat(4096));
		ageTree(target, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: Date.now(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[target, "cargo"]]);
		expect(existsSync(target)).toBe(false);
		expect(readFileSync(join(clone, ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/main\n");
		expect(readFileSync(join(clone, "README.md"), "utf8")).toBe("work");
	});

	it("reports only the checkout when an idle checkout holds an idle cargo target", async () => {
		const clone = join(notes, "gh573", "clone");
		makeClone(clone);
		const target = join(clone, "target");
		tagDir(target);
		ageTree(target, NOW - 5 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[clone, "checkout"]]);
		expect(existsSync(clone)).toBe(false);
	});

	it("keeps an idle checkout a process has its cwd inside", async () => {
		const clone = join(notes, "gh573", "clone");
		makeClone(clone);
		mkdirSync(join(clone, "src"));

		const result = await dropIdleNotesBuildOutput({
			home,
			now: idleNow(),
			listCwds: async () => ({ cwds: [{ pid: 4321, cwd: join(clone, "src") }], problem: null }),
		});

		expect(result.dropped).toEqual([]);
		expect(existsSync(join(clone, ".git", "HEAD"))).toBe(true);
	});

	it("removes an idle worktree through git worktree remove, so the main repo's list drops it", async () => {
		const main = join(home, "Developer", "src", "app");
		mkdirSync(main, { recursive: true });
		git(main, "init", "-q");
		git(main, "commit", "-q", "--allow-empty", "-m", "init");
		const wt = join(notes, "gh573", "wt");
		git(main, "worktree", "add", "-q", "--detach", wt);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[wt, "checkout"]]);
		expect(existsSync(wt)).toBe(false);
		const listed = git(main, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "));
		expect(listed).toHaveLength(1);
	});

	it("removes an idle orphaned worktree, whose gitdir is gone, with a plain delete", async () => {
		const wt = join(notes, "gh573", "orphan");
		mkdirSync(wt, { recursive: true });
		writeFileSync(join(wt, ".git"), "gitdir: /nonexistent/main/.git/worktrees/orphan\n");
		writeFileSync(join(wt, "README.md"), "work");
		ageTree(wt, NOW - 120 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.problems).toEqual([]);
		expect(result.dropped.map((d) => [d.path, d.kind])).toEqual([[wt, "checkout"]]);
		expect(existsSync(wt)).toBe(false);
	});

	it("keeps an orphaned worktree inside the 72 h idle window", async () => {
		const wt = join(notes, "gh573", "orphan");
		mkdirSync(wt, { recursive: true });
		writeFileSync(join(wt, ".git"), "gitdir: /nonexistent/main/.git/worktrees/orphan\n");
		writeFileSync(join(wt, "README.md"), "work");

		const result = await dropIdleNotesBuildOutput({ home, now: Date.now(), listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(result.problems).toEqual([]);
		expect(existsSync(join(wt, "README.md"))).toBe(true);
	});

	it("keeps a worktree whose gitdir exists but git cannot use, and names it in problems", async () => {
		const gitdir = join(home, "Developer", "src", "app", ".git", "worktrees", "broken");
		mkdirSync(gitdir, { recursive: true });
		const wt = join(notes, "gh573", "broken");
		mkdirSync(wt, { recursive: true });
		writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
		writeFileSync(join(wt, "README.md"), "work");
		ageTree(wt, NOW - 120 * HOUR);

		const result = await dropIdleNotesBuildOutput({ home, now: idleNow(), listCwds: noProcesses });

		expect(result.dropped).toEqual([]);
		expect(result.problems).toHaveLength(1);
		expect(result.problems[0]).toContain(`${wt} not removed: git rev-parse failed`);
		expect(existsSync(join(wt, "README.md"))).toBe(true);
	});
});
