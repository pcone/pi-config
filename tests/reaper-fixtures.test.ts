/**
 * pi-config#56: every git command in `helpers/reaper-fixtures.ts` must disable
 * automatic maintenance. Git 2.56 re-execs `git maintenance run --auto --detach`
 * after a commit; that child writes under `.git/objects` while `backdate` walks
 * the tree, so a fixture can lose a path between `readdirSync` and `utimesSync`.
 *
 * The shim is installed on both PATH and GIT_EXEC_PATH: git re-execs maintenance
 * through its exec path, so a PATH-only shim misses the argv this row pins.
 *
 * Run: bun test tests/reaper-fixtures.test.ts
 */

import { afterEach, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mustGit } from "./helpers/reaper-fixtures.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

setDefaultTimeout(30_000);

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The detached re-exec writes to the log after the fixture's git has returned.
 *  Read only once every recorded argv has been stable for 300 ms. */
function settledArgv(log: string): string[] {
	const deadline = Date.now() + 5_000;
	let stableSince = Date.now();
	let text = "";
	while (Date.now() < deadline) {
		const next = existsSync(log) ? readFileSync(log, "utf8") : "";
		if (next !== text) {
			text = next;
			stableSince = Date.now();
		} else if (text !== "" && Date.now() - stableSince >= 300) {
			break;
		}
		Bun.sleepSync(25);
	}
	return text.split("\n").filter(Boolean);
}

/** The commit side of a throwaway repo, through the helper's `git()` funnel.
 *  No push: a local push re-execs `git-receive-pack` in the bare origin, whose
 *  maintenance the client's `-c` flags cannot reach. The race under test is the
 *  commit's detached re-exec writing under the backdated tree's `.git/objects`.
 */
function commitRepo(repo: string): void {
	mustGit(repo, ["init", "-q"]);
	mustGit(repo, ["config", "user.email", "test@example.com"]);
	mustGit(repo, ["config", "user.name", "Test"]);
	mustGit(repo, ["config", "commit.gpgsign", "false"]);
	writeFileSync(join(repo, "seed.txt"), "seed\n");
	mustGit(repo, ["add", "-A"]);
	mustGit(repo, ["commit", "-q", "-m", "init"]);
}

it("fixture git starts no automatic maintenance, including the detached re-exec", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-reaper-fixtures-"));
	dirs.push(dir);
	const shimDir = join(dir, "shim");
	const repo = join(dir, "repo");
	const log = join(dir, "argv.log");
	mkdirSync(shimDir, { recursive: true });
	mkdirSync(repo, { recursive: true });
	const realGit = Bun.which("git");
	if (!realGit) throw new Error("git not found on PATH");
	writeFileSync(
		join(shimDir, "git"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "$SHIM_LOG"\nexec "$REAL_GIT" "$@"\n`,
		{ mode: 0o755 },
	);

	const restore = [
		setEnvForRow("PATH", `${shimDir}:${process.env.PATH}`),
		setEnvForRow("GIT_EXEC_PATH", shimDir),
		setEnvForRow("SHIM_LOG", log),
		setEnvForRow("REAL_GIT", realGit),
	];
	try {
		commitRepo(repo);
		const argv = settledArgv(log);
		expect(argv.length).toBeGreaterThan(0); // the shim saw the fixture's git
		expect(argv.filter((line) => line.startsWith("maintenance "))).toEqual([]);
		expect(mustGit(repo, ["log", "-1", "--format=%s"]).trim()).toBe("init");
	} finally {
		for (const undo of restore.reverse()) undo();
	}
});
