/**
 * pi-config#56: every git command in `helpers/reaper-fixtures.ts` must disable
 * automatic maintenance. Git 2.56 re-execs `git maintenance run --auto --detach`
 * after a commit; that child writes under `.git/objects` while `backdate` walks
 * the tree, so a fixture can lose a path between `readdirSync` and `utimesSync`.
 *
 * The shim is installed on PATH and GIT_EXEC_PATH so it sees both the fixture's
 * git and the maintenance re-exec, which git routes through its exec path.
 *
 * Run: bun test tests/reaper-fixtures.test.ts
 */

import { afterEach, expect, it, setDefaultTimeout } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitShim } from "./helpers/git-shim.ts";
import { makeRepo, mustGit } from "./helpers/reaper-fixtures.ts";
import { childEnv, setEnvForRow } from "./helpers/subagent-env.ts";

setDefaultTimeout(30_000);

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Shim = { dir: string; calls: () => string[] };

/** The detached re-exec appends to the log after git has returned. */
function settledCalls(shim: Shim): string[] {
	const deadline = Date.now() + 5_000;
	let stableSince = Date.now();
	let calls = shim.calls();
	while (Date.now() < deadline) {
		const next = shim.calls();
		if (next.length !== calls.length) {
			calls = next;
			stableSince = Date.now();
		} else if (calls.length > 0 && Date.now() - stableSince >= 300) {
			return calls;
		}
		Bun.sleepSync(25);
	}
	return calls;
}

/** The anti-control's detached re-exec is the line the main row must not see. */
function waitForMaintenance(shim: Shim): string[] {
	const deadline = Date.now() + 5_000;
	let calls = shim.calls();
	while (!calls.some((line) => line.startsWith("maintenance run")) && Date.now() < deadline) {
		Bun.sleepSync(25);
		calls = shim.calls();
	}
	return calls;
}

/** A throwaway repo with a staged file, before the commit under test. */
function stagedRepo(repo: string): void {
	mkdirSync(repo, { recursive: true });
	mustGit(repo, ["init", "-q"]);
	mustGit(repo, ["config", "user.email", "test@example.com"]);
	mustGit(repo, ["config", "user.name", "Test"]);
	mustGit(repo, ["config", "commit.gpgsign", "false"]);
	writeFileSync(join(repo, "seed.txt"), "seed\n");
	mustGit(repo, ["add", "-A"]);
}

it("fixture git starts no automatic maintenance, including the detached re-exec", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-reaper-fixtures-"));
	dirs.push(dir);
	const shimDir = join(dir, "shim");
	mkdirSync(shimDir, { recursive: true });
	const shim = gitShim(shimDir);
	const repo = join(dir, "repo");
	const control = join(dir, "control");
	const restores = [
		setEnvForRow("PATH", `${shim.dir}:${process.env.PATH}`),
		setEnvForRow("GIT_EXEC_PATH", shim.dir),
	];
	try {
		stagedRepo(repo);
		mustGit(repo, ["commit", "-q", "-m", "init"]);
		const calls = settledCalls(shim);
		expect(mustGit(repo, ["--exec-path"]).trim()).toBe(shim.dir);
		expect(calls.length).toBeGreaterThan(0);
		const commits = calls.filter((line) => line.split(" ").includes("commit"));
		expect(commits.length).toBe(1);
		expect(commits[0].startsWith("-c maintenance.auto=false -c gc.auto=0 commit ")).toBe(true);
		expect(calls.filter((line) => line.startsWith("maintenance "))).toEqual([]);
		expect(mustGit(repo, ["log", "-1", "--format=%s"]).trim()).toBe("init");

		// Same shim, one commit without the funnel: the observation channel must fire.
		stagedRepo(control);
		mustGit(control, ["config", "maintenance.auto", "true"]);
		const raw = Bun.spawnSync(["git", "commit", "-q", "-m", "init"], {
			cwd: control,
			stdout: "pipe",
			stderr: "pipe",
			env: childEnv(),
		});
		expect(raw.exitCode).toBe(0);
		expect(waitForMaintenance(shim).filter((line) => line.startsWith("maintenance run")).length).toBeGreaterThan(0);
	} finally {
		for (const undo of restores.reverse()) undo();
	}
});

it("makeRepo disables automatic maintenance in the bare origin", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-reaper-origin-"));
	dirs.push(dir);
	const { origin } = makeRepo(dir);
	// Read without the funnel's `-c` flags: those would hide a missing config.
	const config = (key: string): string => {
		const p = Bun.spawnSync(["git", "config", "--local", "--get", key], {
			cwd: origin,
			stdout: "pipe",
			stderr: "pipe",
			env: childEnv(),
		});
		if (p.exitCode !== 0) throw new Error(`git config ${key} failed in ${origin}: ${p.stderr.toString()}`);
		return p.stdout.toString().trim();
	};
	expect(config("maintenance.auto")).toBe("false");
	expect(config("gc.auto")).toBe("0");
});
