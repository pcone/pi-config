/**
 * `bin/pre-push` — the three landing refusals (pi-config#20, owner ruling 2026-11-18, option A).
 *
 * The hook is bash, and these rows drive the real script rather than a TS re-implementation:
 * what is pinned is what git runs on a push. Each row takes a branch of a shared fixture repo,
 * because a repo per row costs the always-on gate far more than the assertions are worth.
 *
 * Run: bun test tests/pre-push-hook.test.ts
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const HOOK = path.join(import.meta.dir, "..", "bin", "pre-push");
function realTool(name: string): string {
	return execFileSync("sh", ["-c", `command -v ${name}`], {
		encoding: "utf-8",
		env: { ...process.env },
	}).trim();
}
const REAL_GIT = realTool("git");
const REAL_SORT = realTool("sort");
const REAL_GREP = realTool("grep");
const REAL_AWK = realTool("awk");
const REAL_TAIL = realTool("tail");
/** `awk -W traditional` must run and drop intervals, or the shim row cannot fail on mawk's regex. */
const TRADITIONAL_AWK = spawnSync(
	REAL_AWK,
	["-W", "traditional", 'BEGIN { exit ("0123456789012345678901234567890123456789" ~ /^[0-9a-f]{40}$/) }'],
	{ encoding: "utf-8", env: { ...process.env } },
).status === 0;
const ZERO = "0".repeat(40);
/** SHA-256 objects are not this gate's format; the row that needs them skips where unsupported. */
const SHA256_GIT = (() => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-sha256-probe-"));
	try {
		execFileSync("git", ["init", "-q", "--object-format=sha256"], {
			cwd: dir,
			encoding: "utf-8",
			env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
		});
		return true;
	} catch {
		return false;
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
})();

let repo = "";

function gitIn(dir: string, ...args: string[]): string {
	return execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
		cwd: dir,
		encoding: "utf-8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
	}).trim();
}

function git(...args: string[]): string {
	return gitIn(repo, ...args);
}

/** Commits work-orders paths together, for claim shapes other than a plain order or record. */
function commitPathsIn(dir: string, relPaths: string[], note = ""): string {
	for (const relPath of relPaths) {
		const full = path.join(dir, relPath);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, `# ${note || relPath}\n`);
	}
	gitIn(dir, "add", "-A");
	gitIn(dir, "commit", "-q", "-m", `add ${relPaths.join(", ")} ${note}`);
	return gitIn(dir, "rev-parse", "HEAD");
}

function commitPaths(relPaths: string[], note = ""): string {
	return commitPathsIn(repo, relPaths, note);
}

function commitPath(relPath: string, note = ""): string {
	return commitPaths([relPath], note);
}

function commitWo(id: string, note = ""): string {
	return commitPath(`work-orders/${id}-demo.md`, note);
}

/** A landing record, `work-orders/records/<id>.md`: a record of an order, not a claim on an id. */
function commitRecord(id: string, note = ""): string {
	return commitPath(`work-orders/records/${id}.md`, note);
}

function runHook(lines: string[], cwd = repo): { code: number; stderr: string; stdout: string } {
	const r = spawnSync("bash", [HOOK], {
		cwd,
		input: lines.join("\n") + (lines.length ? "\n" : ""),
		encoding: "utf-8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
	});
	return { code: r.status ?? -1, stderr: r.stderr ?? "", stdout: r.stdout ?? "" };
}

const line = (localRef: string, localSha: string, remoteRef: string, remoteSha: string) =>
	`${localRef} ${localSha} ${remoteRef} ${remoteSha}`;

/**
 * Runs the hook with one program planted ahead of the real ones on PATH, for a stage that must be
 * seen to run: a shim that fails, or logs what it was asked.
 */
function runHookWithProgram(name: string, body: string, lines: string[]) {
	const shim = fs.mkdtempSync(path.join(os.tmpdir(), `pre-push-${name}-`));
	try {
		fs.writeFileSync(path.join(shim, name), body);
		fs.chmodSync(path.join(shim, name), 0o755);
		const r = spawnSync("bash", [HOOK], {
			cwd: repo,
			input: lines.join("\n") + "\n",
			encoding: "utf-8",
			env: {
				...process.env,
				PATH: `${shim}:${process.env.PATH}`,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_SYSTEM: "/dev/null",
			},
		});
		return { status: r.status, stderr: r.stderr ?? "" };
	} finally {
		fs.rmSync(shim, { recursive: true, force: true });
	}
}

/** A `sort` that exits 2 when a line of its input matches `pattern` (grep -E), and sorts otherwise. */
function failingSort(pattern: string): string {
	return `#!/bin/bash\ndata=$(cat)\nif printf "%s\\n" "$data" | grep -qE '${pattern}'; then exit 2; fi\nprintf "%s\\n" "$data" | ${REAL_SORT} "$@"\n`;
}

/**
 * A shim for `name` that exits 2 when one of its arguments contains `marker`, and runs the real
 * program otherwise: a stage that fails only on its own invocation.
 *
 * `marker` is a literal, quoted into the pattern as written, so it carries no `'`. The pattern is
 * single-quoted because a marker may carry a `$`, as `awk`'s `{print $1}` does: inside double
 * quotes the shim's own `$1` is what bash would expand there.
 */
function failingOnArgument(name: string, real: string, marker: string): string {
	return `#!/bin/bash\nfor a in "$@"; do\n  case "$a" in *'${marker}'*) exit 2 ;; esac\ndone\nexec ${real} "$@"\n`;
}

/** A branch at `from` carrying nothing new, for rows that need a second ref holding the same id. */
function branchAt(name: string, from: string) {
	git("branch", "-f", name, from);
}

/** An independent repo with one commit and its own mainline config. */
function freshRepo(objectFormat?: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-fresh-"));
	try {
		const format = objectFormat ? [`--object-format=${objectFormat}`] : [];
		gitIn(dir, "init", "-q", "-b", "main", ...format);
		gitIn(dir, "config", "pi.mainline", "main");
		fs.writeFileSync(path.join(dir, "README.md"), "x\n");
		gitIn(dir, "add", "-A");
		gitIn(dir, "commit", "-q", "-m", "init");
		return dir;
	} catch (e) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw e;
	}
}

beforeAll(() => {
	repo = freshRepo();
});

afterAll(() => {
	if (repo) fs.rmSync(repo, { recursive: true, force: true });
});

describe("rule (A): a mainline push must be HEAD", () => {
	it("refuses a mainline push whose local sha is not HEAD, naming both", () => {
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		const r = runHook([line("refs/heads/main", other, "refs/heads/main", head)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain(other);
		expect(r.stderr).toContain(head);
		expect(r.stderr).toContain("NOT LANDED");
	});

	it("passes a mainline push that is HEAD", () => {
		const head = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", head)]);
		expect(r.code).toBe(0);
		expect(r.stderr).toBe("");
	});

	it("passes a side-branch push from a checkout on another commit", () => {
		const head = git("rev-parse", "HEAD");
		const side = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "side");
		const r = runHook([line("refs/heads/side", side, "refs/heads/side", ZERO)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a detached HEAD landing even when the sha is a real commit", () => {
		const head = git("rev-parse", "HEAD");
		git("checkout", "-q", "--detach", head);
		const ahead = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "ahead");
		const r = runHook([line("refs/heads/main", ahead, "refs/heads/main", head)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("HEAD is");
		git("checkout", "-q", "main");
	});

	it("takes the mainline from the repo, not a literal (tfd's is hamster)", () => {
		// H2: with the mainline configured as hamster, a `hamster` line that is not HEAD is
		// refused and a `main` line is not the mainline at all.
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		git("config", "pi.mainline", "hamster");
		const hamster = runHook([line("refs/heads/hamster", other, "refs/heads/hamster", head)]);
		const onMain = runHook([line("refs/heads/main", other, "refs/heads/main", head)]);
		git("config", "pi.mainline", "main");
		expect(hamster.code).toBe(1);
		expect(hamster.stderr).toContain("refs/heads/hamster");
		expect(onMain.code).toBe(0);
	});

	it("passes when a push has nothing to push from an attached HEAD", () => {
		expect(runHook([])).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a detached HEAD that is still on the mainline's history", () => {
		const older = git("rev-parse", "HEAD");
		fs.writeFileSync(path.join(repo, "moved.txt"), "m\n");
		git("add", "-A");
		git("commit", "-q", "-m", "main moves");
		const mainSha = git("rev-parse", "HEAD");
		git("checkout", "-q", "--detach", older);
		const r = runHook([]);
		git("checkout", "-q", "main");
		expect(() => git("merge-base", "--is-ancestor", older, mainSha)).not.toThrow();
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses an empty push from a detached HEAD off the mainline, naming HEAD", () => {
		// Rule (A2): the WO-2026-102 incident. The reachable shape is an explicit refspec whose
		// target is already current (`git push origin main` while detached) — git proceeds, sends
		// the hook nothing, and reports "Everything up-to-date". A bare `git push` from a detached
		// HEAD never reaches the hook: git exits 128 before it runs.
		const mainSha = git("rev-parse", "HEAD");
		git("checkout", "-q", "--detach");
		git("commit", "-q", "--allow-empty", "-m", "stranded");
		const stranded = git("rev-parse", "HEAD");
		const r = runHook([]);
		git("checkout", "-q", "main");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("NOT LANDED");
		expect(r.stderr).toContain(stranded);
		expect(r.stderr).toContain(mainSha);
	});
});

describe("rule (C): the previous tip stays on the first-parent line", () => {
	// Each row starts from main and leaves the repo on main. Files are unique per row, so a merge
	// conflict is never the verdict.
	function commitFile(name: string): string {
		fs.writeFileSync(path.join(repo, name), `${name}\n`);
		git("add", "-A");
		git("commit", "-q", "-m", `add ${name}`);
		return git("rev-parse", "HEAD");
	}

	it("refuses a merge of the remote tip into local work, naming both shas", () => {
		git("checkout", "-q", "main");
		git("checkout", "-q", "-b", "local-c1");
		commitFile("c1-local.txt");
		git("checkout", "-q", "main");
		const remoteTip = commitFile("c1-remote.txt");
		git("checkout", "-q", "local-c1");
		git("merge", "-q", "--no-ff", "-m", "merge remote into local", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", tip, "refs/heads/main", remoteTip)]);
		git("checkout", "-q", "main");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("NOT LANDED");
		expect(r.stderr).toContain(remoteTip);
		expect(r.stderr).toContain(tip);
		// The shape by name: a repo that imports this gate (tfd) asserts the refusal from here,
		// so the wording carries the vocabulary its own check used to (decisions/sessions/004).
		expect(r.stderr).toContain("foxtrot merge");
		expect(r.stderr).toContain("first-parent line");
	});

	it("refuses a force-push that rewinds the mainline to an ancestor", () => {
		// The push a `--force` rewind makes: the local mainline moved back to an ancestor, so the
		// mainline line is HEAD and rule (A) passes. The old tip still reaches every commit the
		// pushed tip does, so the first-parent span is empty — the case that used to fall through.
		git("checkout", "-q", "main");
		const first = commitFile("c3-a.txt");
		const old = commitFile("c3-b.txt");
		git("checkout", "-q", "-B", "main", first);
		const r = runHook([line("refs/heads/main", first, "refs/heads/main", old)]);
		git("checkout", "-q", "-B", "main", old);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("rewinds");
		expect(r.stderr).toContain(old);
		expect(r.stderr).toContain(first);
	});

	it("passes direct commits rebased on top of the previous tip", () => {
		git("checkout", "-q", "main");
		const old = git("rev-parse", "HEAD");
		commitFile("c2-a.txt");
		const tip = commitFile("c2-b.txt");
		const r = runHook([line("refs/heads/main", tip, "refs/heads/main", old)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a --no-ff merge made from the previous tip, with a mainline merge inside the branch", () => {
		git("checkout", "-q", "main");
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "feat3", base);
		commitFile("f3-work.txt");
		git("checkout", "-q", "main");
		const old = commitFile("f3-main.txt");
		git("checkout", "-q", "feat3");
		git("merge", "-q", "--no-ff", "-m", "feat3 takes main", "main");
		git("checkout", "-q", "main");
		git("merge", "-q", "--no-ff", "-m", "land feat3", "feat3");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", tip, "refs/heads/main", old)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a push that creates the mainline ref", () => {
		git("checkout", "-q", "main");
		const tip = commitFile("c4.txt");
		const r = runHook([line("refs/heads/main", tip, "refs/heads/main", ZERO)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a side-branch push of the same foxtrot shape, since the rule is mainline-only", () => {
		git("checkout", "-q", "main");
		git("checkout", "-q", "-b", "local-c5");
		commitFile("c5-local.txt");
		git("checkout", "-q", "main");
		const remote = commitFile("c5-remote.txt");
		git("checkout", "-q", "local-c5");
		git("merge", "-q", "--no-ff", "-m", "merge main into side", "main");
		const tip = git("rev-parse", "HEAD");
		git("checkout", "-q", "main");
		const r = runHook([line("refs/heads/side5", tip, "refs/heads/side5", remote)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});
});

describe("failed reads abort, never answer (rules (A)/(C) guards)", () => {
	it("fails hard when the mainline sha this push carries cannot be read", () => {
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		const lines = [line("refs/heads/main", other, "refs/heads/main", head)];
		const unshimmed = runHook(lines);
		const r = runHookWithProgram("awk", failingOnArgument("awk", REAL_AWK, "$3 == ref"), lines);
		// Unchecked, the empty read skips (A) and (C), so a push of a non-HEAD sha exits 0.
		expect(unshimmed.code).toBe(1);
		expect(unshimmed.stderr).toContain("NOT LANDED");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the mainline sha this push carries.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the previous tip this push carries cannot be read", () => {
		git("checkout", "-q", "main");
		git("checkout", "-q", "-b", "local-oldread");
		commitPath("oldread-local.txt");
		git("checkout", "-q", "main");
		const remoteTip = commitPath("oldread-remote.txt");
		git("checkout", "-q", "local-oldread");
		git("merge", "-q", "--no-ff", "-m", "merge remote into local", "main");
		const tip = git("rev-parse", "HEAD");
		const lines = [line("refs/heads/main", tip, "refs/heads/main", remoteTip)];
		const unshimmed = runHook(lines);
		const r = runHookWithProgram("awk", failingOnArgument("awk", REAL_AWK, "{print $4"), lines);
		git("checkout", "-q", "main");
		// The old tip is the only `$4` read. Unchecked, empty `$old` makes the span `..$target`; rule
		// (C) still runs and refuses from the rewind arm, not by judging first-parent lineage.
		expect(unshimmed.code).toBe(1);
		expect(unshimmed.stderr).toContain("foxtrot merge");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the previous tip this push carries.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the oldest commit of the span cannot be read", () => {
		git("checkout", "-q", "main");
		const old = git("rev-parse", "HEAD");
		const tip = commitPath("oldest-read.txt");
		const lines = [line("refs/heads/main", tip, "refs/heads/main", old)];
		const unshimmed = runHook(lines);
		const r = runHookWithProgram("tail", failingOnArgument("tail", REAL_TAIL, "-n"), lines);
		// An empty oldest is passed to git as a rev, so the next stage names the wrong read.
		expect(unshimmed).toMatchObject({ code: 0, stderr: "" });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(
			"pre-push: cannot read the oldest commit of the first-parent span.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when pi.mainline is empty", () => {
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		const lines = [line("refs/heads/main", other, "refs/heads/main", head)];
		const control = runHook(lines);
		const mainline = git("config", "pi.mainline");
		git("config", "pi.mainline", "");
		const r = runHook(lines);
		git("config", "pi.mainline", mainline);
		// `git config --get` succeeds with empty output, so only the guard stops this: an empty name
		// matches no pushed ref, and (A) and (C) would skip a push of a non-HEAD sha.
		expect(control.code).toBe(1);
		expect(control.stderr).toContain("NOT LANDED");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain(
			"pre-push: pi.mainline is empty; set it to this repo's mainline branch.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when merge-base cannot place HEAD", () => {
		git("checkout", "-q", "--detach");
		git("commit", "-q", "--allow-empty", "-m", "stranded for the merge-base shim");
		const stranded = git("rev-parse", "HEAD");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "--is-ancestor"), []);
		git("checkout", "-q", "main");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(
			`pre-push: git merge-base failed placing HEAD (${stranded}) against refs/heads/main.`,
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("names a failed HEAD read in rule (A)", () => {
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "HEAD"), [
			line("refs/heads/main", other, "refs/heads/main", head),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read HEAD.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("names a failed first-parent span read in rule (C)", () => {
		git("checkout", "-q", "main");
		const old = git("rev-parse", "HEAD");
		const tip = commitPath("span-read.txt");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "--first-parent"), [
			line("refs/heads/main", tip, "refs/heads/main", old),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`pre-push: cannot diff refs/heads/main (${old}) against ${tip}.`);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("names a failed parent read in rule (C)", () => {
		git("checkout", "-q", "main");
		git("checkout", "-q", "-b", "local-parentread");
		commitPath("parentread-local.txt");
		git("checkout", "-q", "main");
		const remoteTip = commitPath("parentread-remote.txt");
		git("checkout", "-q", "local-parentread");
		git("merge", "-q", "--no-ff", "-m", "merge remote into local", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "%P"), [
			line("refs/heads/main", tip, "refs/heads/main", remoteTip),
		]);
		git("checkout", "-q", "main");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the parents of ");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});
});

describe("rule (B): a work-orders id no live ref holds", () => {
	it("refuses an id a live ref already holds, naming the ref", () => {
		const base = git("rev-parse", "HEAD");
		const heldTip = commitWo("WO-2026-800");
		branchAt("rival", heldTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-800", "rival-copy");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-800 is already held by rival");
	});

	it("passes an id no ref holds", () => {
		const base = git("rev-parse", "HEAD");
		const head = commitWo("WO-2026-801");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes the first push of an alias branch, whose ids other refs all hold", () => {
		// bug-triage's repro: a new ref whose tree's ids are held by refs on other commits.
		// Nothing new is claimed, so nothing may be refused — this row is red under a
		// whole-tree measure of what a new ref "adds".
		const featTip = commitWo("WO-2026-810");
		fs.writeFileSync(path.join(repo, "code.txt"), "y\n");
		git("add", "-A");
		git("commit", "-q", "-m", "main moves on");
		branchAt("rival810", featTip);
		const r = runHook([line("refs/heads/feat", featTip, "refs/heads/feat", ZERO)]);
		expect(r.code).toBe(0);
		expect(r.stderr).toBe("");
	});

	it("passes the first push of a branch that adds an id no ref holds", () => {
		const head = commitWo("WO-2026-811");
		const r = runHook([line("refs/heads/feat811", head, "refs/heads/feat811", ZERO)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a new branch that reuses an id another ref holds", () => {
		const base = git("rev-parse", "HEAD");
		const heldTip = commitWo("WO-2026-812");
		branchAt("rival812", heldTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-812", "dup");
		const r = runHook([line("refs/heads/feat812", head, "refs/heads/feat812", ZERO)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-812 is already held by rival812");
	});

	it("passes a merge that lands the branch which added the id", () => {
		// H3: reserve-then-dispatch pushes the branch, then `merge --no-ff` lands it. The id is
		// "added" against main's old tip, but `feat` is the lineage being landed, not a rival.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "feat833");
		const featTip = commitWo("WO-2026-833", "feat");
		git("checkout", "-q", "main");
		git("merge", "-q", "--no-ff", "-m", "merge feat833", "feat833");
		const head = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
		expect(featTip).not.toBe(head);
	});

	it("passes a branch that merged the mainline, whose ids main already holds", () => {
		const mainWo = commitWo("WO-2026-834", "on main");
		git("checkout", "-q", "-b", "side834", mainWo);
		fs.writeFileSync(path.join(repo, "side.txt"), "s\n");
		git("add", "-A");
		git("commit", "-q", "-m", "side work");
		git("merge", "-q", "--no-ff", "-m", "merge main", "main");
		const sideTip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/side834", sideTip, "refs/heads/side834", ZERO)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes an update whose merge brought in an id a live rival also holds", () => {
		// The push claims nothing: `git merge main` brought in the mainline's landing of the id,
		// and rival860 holds a copy of its own on an unrelated line, so lineage does not answer
		// for it. A per-parent diff of the merge does: the path is in one parent's tree, so the
		// merge adds nothing (`git log -m` reads the merge against its first parent alone and
		// calls the inherited path this push's add — pi-config#50).
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival860", base);
		commitWo("WO-2026-860", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-860", "landed on the mainline");
		git("checkout", "-q", "-b", "lane860", base);
		fs.writeFileSync(path.join(repo, "lane860.txt"), "l\n");
		git("add", "-A");
		git("commit", "-q", "-m", "the lane's own work, no order file");
		const oldTip = git("rev-parse", "HEAD");
		git("merge", "-q", "--no-ff", "--no-commit", "main");
		// The resolution edits the inherited file, so it is an add against the lane and a
		// modification against the mainline: still no claim of this push's.
		fs.appendFileSync(path.join(repo, "work-orders", "WO-2026-860-demo.md"), "edited\n");
		git("add", "-A");
		git("commit", "-q", "-m", "lane takes the mainline, editing the inherited order file");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane860", tip, "refs/heads/lane860", oldTip)]);
		git("checkout", "-q", "main");
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses the merge-inherited allow's shape when the lane's own commit claims a held id", () => {
		// The allow above must not come from a hook that never reads stdin: the same merge, editing
		// the inherited order file, plus one order file the lane's own commit adds whose id a rival
		// holds.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival862", base);
		commitWo("WO-2026-862", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-863", "landed on the mainline");
		git("checkout", "-q", "-b", "lane862", base);
		fs.writeFileSync(path.join(repo, "lane862.txt"), "l\n");
		git("add", "-A");
		git("commit", "-q", "-m", "the lane's own work");
		const oldTip = git("rev-parse", "HEAD");
		commitWo("WO-2026-862", "the lane's own claim on the rival's id");
		git("merge", "-q", "--no-ff", "--no-commit", "main");
		fs.appendFileSync(path.join(repo, "work-orders", "WO-2026-863-demo.md"), "edited\n");
		git("add", "-A");
		git("commit", "-q", "-m", "lane takes the mainline, editing the inherited order file");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane862", tip, "refs/heads/lane862", oldTip)]);
		git("checkout", "-q", "main");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-862 is already held by rival862");
	});

	it("passes a created ref whose tip merged a mainline that landed a held id", () => {
		// The created ref's base is the empty tree, so its tree alone names every inherited id;
		// the walk must not, and a merge that only carries the mainline's landing is not an add.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival864", base);
		commitWo("WO-2026-864", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-864", "landed on the mainline");
		git("checkout", "-q", "-b", "new864", base);
		fs.writeFileSync(path.join(repo, "new864.txt"), "n\n");
		git("add", "-A");
		git("commit", "-q", "-m", "the new ref's own work, no order file");
		git("merge", "-q", "--no-ff", "-m", "new864 takes the mainline", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/new864", tip, "refs/heads/new864", ZERO)]);
		git("checkout", "-q", "main");
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a created ref whose octopus merge inherits a landed id", () => {
		// tfd has octopus merges: `-c` must name a path for a 4-parent merge only when no parent's
		// tree holds it, so the mainline's landing is still inherited (mutation: `git log -m`).
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival868", base);
		commitWo("WO-2026-868", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-868", "landed on the mainline");
		git("checkout", "-q", "-b", "lane868", base);
		fs.writeFileSync(path.join(repo, "lane868.txt"), "l\n");
		git("add", "-A");
		git("commit", "-q", "-m", "the octopus tip's own work");
		git("checkout", "-q", "-b", "arm868a", base);
		fs.writeFileSync(path.join(repo, "arm868a.txt"), "a\n");
		git("add", "-A");
		git("commit", "-q", "-m", "arm a");
		git("checkout", "-q", "-b", "arm868b", base);
		fs.writeFileSync(path.join(repo, "arm868b.txt"), "b\n");
		git("add", "-A");
		git("commit", "-q", "-m", "arm b");
		git("checkout", "-q", "lane868");
		git("merge", "-q", "--no-ff", "-m", "octopus takes the mainline", "arm868a", "arm868b", "main");
		const tip = git("rev-parse", "HEAD");
		const parents = git("rev-list", "--parents", "-n", "1", tip).split(" ").length - 1;
		const r = runHook([line("refs/heads/lane868", tip, "refs/heads/lane868", ZERO)]);
		git("checkout", "-q", "main");
		expect(parents).toBe(4);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes an order file the push added and then deleted", () => {
		// The tip's tree does not have the path, so the push claims nothing; a walk of commits
		// alone reads the deleted add as a claim.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-866", "rival");
		branchAt("rival866", rivalTip);
		git("reset", "-q", "--hard", base);
		git("checkout", "-q", "-b", "lane866", base);
		commitWo("WO-2026-866", "abandoned");
		git("rm", "-q", "work-orders/WO-2026-866-demo.md");
		git("commit", "-q", "-m", "drop the order file");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane866", tip, "refs/heads/lane866", base)]);
		git("checkout", "-q", "main");
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a rebased side branch whose range brings in an id the mainline already landed", () => {
		// The push's own commits add no order file: the rebase brought in the mainline commit that
		// landed WO-2026-840 through a commit other than the rival ref's, so the id looks "added by
		// this push" and the rival looks like a second reservation of it. Neither is true.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival840");
		commitWo("WO-2026-840", "theta");
		git("checkout", "-q", "main");
		commitWo("WO-2026-840", "squash");
		git("checkout", "-q", "-b", "lane840", base);
		fs.writeFileSync(path.join(repo, "lane840.txt"), "l\n");
		git("add", "-A");
		git("commit", "-q", "-m", "the lane's own work, no order file");
		const oldTip = git("rev-parse", "HEAD");
		git("rebase", "-q", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane840", tip, "refs/heads/lane840", oldTip)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
		git("checkout", "-q", "main");
	});

	it("refuses a renumbered file that lands on a held id", () => {
		// M1: the reserve step renumbers by renaming. The source has to exist at the remote tip
		// for this to be a rename at all, so the row pushes twice: the branch first holds its own
		// id, then renumbers onto one another line holds. With rename detection the new path is R,
		// not A, and the id slips through; `--no-renames` makes it an add.
		const base = git("rev-parse", "HEAD");
		const heldTip = commitWo("WO-2026-835", "held");
		git("branch", "-f", "rival835", heldTip);
		git("reset", "-q", "--hard", base);
		const pushed = commitWo("WO-2026-836", "slug");
		git("mv", "work-orders/WO-2026-836-demo.md", "work-orders/WO-2026-835-demo.md");
		git("commit", "-q", "-m", "renumber into a held id");
		const head = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", pushed)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-835 is already held by rival835");
	});

	it("fails hard when the pushed old tip is not in this clone", () => {
		// M2: an unfetched remote tip made `git diff` fail, and the failure read as "nothing
		// added". A force push then lands an unchecked id. Abort instead.
		const head = git("rev-parse", "HEAD");
		const absent = "1234567890123456789012345678901234567890";
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", absent)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("cannot diff");
	});

	it("fails hard when pi.mainline is not set", () => {
		// H2/M3: no literal fallback, and no silent pass when the mainline ref is absent.
		const head = git("rev-parse", "HEAD");
		const mainline = git("config", "pi.mainline");
		git("config", "--unset", "pi.mainline");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", head)]);
		git("config", "pi.mainline", mainline);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("pi.mainline is not set");
	});

	it("fails hard when the local mainline ref is missing, rather than passing", () => {
		const head = git("rev-parse", "HEAD");
		git("checkout", "-q", "--detach", head);
		const mainline = git("config", "pi.mainline");
		git("config", "pi.mainline", "no-such-mainline");
		const r = runHook([]);
		git("config", "pi.mainline", mainline);
		git("checkout", "-q", "main");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("does not exist");
	});

	it("passes a ref delete, and refuses deleting the mainline with a message that says so", () => {
		const head = git("rev-parse", "HEAD");
		const del = runHook([line("(delete)", ZERO, "refs/heads/side-deleted", head)]);
		expect(del.code).toBe(0);
		const main = runHook([line("(delete)", ZERO, "refs/heads/main", head)]);
		expect(main.code).toBe(1);
		expect(main.stderr).toContain("deletes refs/heads/main");
	});

	it("ignores a tooling worktree's pseudo-ref holding the same id", () => {
		// tfd's validator materialises a worktree per push at the commit being landed; its
		// `refs/worktrees/*` pseudo-ref then holds the id the push is adding, and refused tfd's
		// own retry (WO-2026-525). The worktree must be detached at a commit no branch reaches —
		// that is the state where git lists it as a source. Its own id, because an earlier row
		// landed 840's path on main: reusing that id would modify a path, not add one, and the row
		// could not fail for its stated reason.
		const base = git("rev-parse", "HEAD");
		const heldTip = commitWo("WO-2026-850", "held");
		git("reset", "-q", "--hard", base);
		const wt = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-wt-"));
		try {
			git("worktree", "add", "--detach", wt, heldTip);
			const head = commitWo("WO-2026-850", "fresh");
			const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
			expect(r.code).toBe(0);
			expect(r.stderr).toBe("");
		} finally {
			git("worktree", "remove", "--force", wt);
		}
	});

	it("does not scan refs when the push adds no work-orders file", () => {
		const base = git("rev-parse", "HEAD");
		commitWo("WO-2026-820");
		branchAt("rival820", "HEAD");
		git("reset", "-q", "--hard", base);
		fs.writeFileSync(path.join(repo, "code.txt"), "z\n");
		git("add", "-A");
		git("commit", "-q", "-m", "code only");
		const head = git("rev-parse", "HEAD");
		// A `git` that logs its own invocations: the id scan is `for-each-ref`, and the held
		// table is `log --branches`.
		const shim = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-shim-"));
		const log = path.join(shim, "git-calls.log");
		// Absolute path: a shim resolving `git` through PATH re-enters itself and hangs.
		fs.writeFileSync(path.join(shim, "git"), `#!/bin/bash\necho "$@" >> ${log}\nexec ${REAL_GIT} "$@"\n`);
		fs.chmodSync(path.join(shim, "git"), 0o755);
		const r = spawnSync("bash", [HOOK], {
			cwd: repo,
			input: line("refs/heads/main", head, "refs/heads/main", base) + "\n",
			encoding: "utf-8",
			env: {
				...process.env,
				PATH: `${shim}:${process.env.PATH}`,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_SYSTEM: "/dev/null",
			},
		});
		// Read the log before removing the shim: the log lives inside it, so a read after the
		// removal is always empty and the row could never fail.
		const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf-8") : "";
		fs.rmSync(shim, { recursive: true, force: true });
		expect(r.status).toBe(0);
		// Positive control: a shim that never ran logs nothing, and both negatives would hold.
		expect(calls).toContain("diff");
		expect(calls).not.toContain("for-each-ref");
		expect(calls).not.toContain("--branches");
	});

	it("passes a reservation rewritten by a rebase onto a moved mainline, then force-pushed", () => {
		// rules/work-order-numbering.md step 4: reserve, push, rebase onto the moved mainline,
		// force-push. The rewritten commit adds the order file, and `refs/remotes/origin/feat2001`
		// still holds the pre-rewrite one, so a walk of commits refuses a push that claims nothing
		// new; the pushed tip's tree gains only the mainline's own landing.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "feat2001", base);
		commitWo("WO-2001-001", "reservation");
		const reserved = git("rev-parse", "HEAD");
		git("update-ref", "refs/remotes/origin/feat2001", reserved);
		git("checkout", "-q", "main");
		commitWo("WO-2026-844", "landed while the branch waited");
		git("checkout", "-q", "feat2001");
		git("rebase", "-q", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/feat2001", tip, "refs/heads/feat2001", reserved)]);
		git("checkout", "-q", "main");
		git("branch", "-q", "-D", "feat2001");
		expect(tip).not.toBe(reserved);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses an id whose only add is a rival merge resolution (pi-config#54)", () => {
		// The held table's `git log` without `-c` prints no diff for a merge, so the id a rival
		// reserves in its resolution is invisible there. The add side already reads combined diffs.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo980side", base);
		fs.writeFileSync(path.join(repo, "wo980.txt"), "s\n");
		git("add", "-A");
		git("commit", "-q", "-m", "side work");
		git("checkout", "-q", "-b", "wo980rival", base);
		git("merge", "-q", "--no-ff", "--no-commit", "wo980side");
		fs.mkdirSync(path.join(repo, "work-orders"), { recursive: true });
		fs.writeFileSync(path.join(repo, "work-orders", "WO-2026-980-demo.md"), "# resolution\n");
		git("add", "-A");
		git("commit", "-q", "-m", "rival resolves the merge by adding an order");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/WO-2026-980-x.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-980 is already held by wo980rival");
	});

	it("refuses an order file a merge commit's own tree introduces", () => {
		// `git log` prints no diff for a merge without `-m`, so a walk of commits cannot see an add
		// the merge's resolution makes; the landed tip's tree can.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-847", "rival");
		git("branch", "-f", "rival847", rivalTip);
		git("reset", "-q", "--hard", base);
		git("checkout", "-q", "-b", "side847", base);
		fs.writeFileSync(path.join(repo, "side847.txt"), "s\n");
		git("add", "-A");
		git("commit", "-q", "-m", "side work");
		git("checkout", "-q", "main");
		git("merge", "-q", "--no-ff", "--no-commit", "side847");
		fs.mkdirSync(path.join(repo, "work-orders"), { recursive: true });
		fs.writeFileSync(path.join(repo, "work-orders", "WO-2026-847-merge.md"), "# resolution\n");
		git("add", "-A");
		git("commit", "-q", "-m", "land side847, resolving in an order file");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", tip, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-847 is already held by rival847");
	});

	it("refuses a rewritten branch whose own commit adds an id a rival holds", () => {
		// The allow row's shape with a genuine claim in it: the allow there may not come from a hook
		// that never reads stdin.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-845", "rival");
		git("branch", "-f", "rival845", rivalTip);
		git("reset", "-q", "--hard", base);
		git("checkout", "-q", "-b", "feat2002", base);
		commitWo("WO-2002-001", "own reservation");
		const reserved = git("rev-parse", "HEAD");
		git("update-ref", "refs/remotes/origin/feat2002", reserved);
		commitWo("WO-2026-845", "claims the rival's id");
		git("checkout", "-q", "main");
		commitWo("WO-2026-846", "main moves");
		git("checkout", "-q", "feat2002");
		git("rebase", "-q", "main");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/feat2002", tip, "refs/heads/feat2002", reserved)]);
		git("checkout", "-q", "main");
		git("branch", "-q", "-D", "feat2002");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-845 is already held by rival845");
	});

	it("fails hard in rule (B) when a side ref's old tip is not in this clone", () => {
		// A mainline push with an absent old tip is caught by rule (C)'s `cannot diff` first; a side
		// ref has no such rule, so rule (B)'s tree measure needs a row that reaches it.
		const head = commitWo("WO-2026-848", "side");
		const absent = "1234567890123456789012345678901234567890";
		const r = runHook([line("refs/heads/side848", head, "refs/heads/side848", absent)]);
		git("reset", "-q", "--hard", "HEAD~1");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("cannot diff refs/heads/side848");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the refs git sends on stdin cannot be read", () => {
		// An empty read is a state (A2) gives a meaning to, so a failed `cat` has to be told apart
		// from it here: unchecked, the hook takes "nothing pushed" for the answer and reports success.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-918", "rival");
		branchAt("rival918", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-918", "dup");
		const r = runHookWithProgram("cat", "#!/bin/bash\nexit 2\n", [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the refs this push sends.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("names the empty tree's read when it fails, where `cannot diff` would speak for it", () => {
		// A created ref's old tip is the empty tree, read once per push. Unchecked, `$base` stays
		// unset and the tree diff below dies for its own reason; the message is what names the stage.
		const head = commitWo("WO-2026-916", "fresh");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "hash-object"), [
			line("refs/heads/side916", head, "refs/heads/side916", ZERO),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the empty tree.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the shas this push carries cannot be read", () => {
		// `$pushed_shas` is what `$others` subtracts. Read as empty, `grep -vxF -f` matches nothing
		// and every live ref's commit drops out of the walk, so the walk names no path of this push
		// and a push claiming a rival's id is allowed: the whole `$others` read is skipped.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-917", "rival");
		branchAt("rival917", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-917", "dup");
		const r = runHookWithProgram("awk", failingOnArgument("awk", REAL_AWK, "NF==4"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the shas this push carries.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the two measures of an add cannot be compared", () => {
		// A `comm` that fails leaves `added_ids` empty, and a later stdin line's `continue` makes
		// the substitution exit 0: a gate that could not run, scored as a clean push.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-865", "rival");
		branchAt("rival865", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-865", "dup");
		const r = runHookWithProgram("comm", "#!/bin/bash\nexit 2\n", [
			line("refs/heads/main", head, "refs/heads/main", base),
			line("(delete)", ZERO, "refs/heads/side865", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push:");
		expect(r.stderr).toContain("cannot compare the paths refs/heads/main adds");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the live refs cannot be listed, on a shape the gate would allow", () => {
		// The failure used to `die` inside a pipeline subshell, where `grep`'s 1 ("nothing left")
		// passed for the answer: the gate decided on a ref list it never read, and refused this allow
		// shape. The same push is allowed without the shim, so the shim is the only failure here.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival906", base);
		commitWo("WO-2026-906", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-906", "landed on the mainline");
		git("checkout", "-q", "-b", "lane906", base);
		commitWo("WO-2026-907", "the lane's own reservation");
		const oldTip = git("rev-parse", "HEAD");
		git("merge", "-q", "--no-ff", "-m", "lane906 takes the mainline", "main");
		const tip = git("rev-parse", "HEAD");
		const lines = [line("refs/heads/lane906", tip, "refs/heads/lane906", oldTip)];
		const allowed = runHook(lines);
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "for-each-ref"), lines);
		git("checkout", "-q", "main");
		expect(allowed).toMatchObject({ code: 0, stderr: "" });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot list refs.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the live refs cannot be listed, on a push adding a fresh id", () => {
		const base = git("rev-parse", "HEAD");
		const head = commitWo("WO-2026-908", "fresh");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "for-each-ref"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot list refs.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when either read of the live refs' shas fails, on a shape the gate would allow", () => {
		// The two arms after the list: the `awk` that takes each ref's sha, and the `grep` that drops
		// the ones this push carries. Either failing empties `$others`, so the walk reads the
		// mainline's landed commit as one this push carries and the allow turns into a refusal.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival914", base);
		commitWo("WO-2026-914", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-914", "landed on the mainline");
		git("checkout", "-q", "-b", "lane914", base);
		commitWo("WO-2026-915", "the lane's own reservation");
		const oldTip = git("rev-parse", "HEAD");
		git("merge", "-q", "--no-ff", "-m", "lane914 takes the mainline", "main");
		const tip = git("rev-parse", "HEAD");
		const lines = [line("refs/heads/lane914", tip, "refs/heads/lane914", oldTip)];
		const allowed = runHook(lines);
		const shas = runHookWithProgram("awk", failingOnArgument("awk", REAL_AWK, "{print $1}"), lines);
		const notCarried = runHookWithProgram("grep", failingOnArgument("grep", REAL_GREP, "-vxF"), lines);
		git("checkout", "-q", "main");
		expect(allowed).toMatchObject({ code: 0, stderr: "" });
		expect(shas.status).toBe(1);
		expect(shas.stderr).toContain("pre-push: cannot read the commits the live refs hold.");
		expect(shas.stderr).toContain("Push aborted; nothing was checked.");
		expect(shas.stderr).not.toContain("NOT LANDED");
		expect(notCarried.status).toBe(1);
		expect(notCarried.stderr).toContain("pre-push: cannot list the refs this push does not carry.");
		expect(notCarried.stderr).toContain("Push aborted; nothing was checked.");
		expect(notCarried.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when the paths of the live refs' history cannot be paired", () => {
		// An `awk` that fails leaves the table empty, the loop below skips every path, and an id a
		// rival holds is allowed silently. The shim fails only on this program, so the id reads
		// before it still answer.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-909", "rival");
		branchAt("rival909", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-909", "dup");
		const r = runHookWithProgram("awk", failingOnArgument("awk", REAL_AWK, "length($1) == 40"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(
			"pre-push: cannot pair the work-order paths with the live refs that add them.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the work-orders history of the live refs cannot be read", () => {
		// A `log --branches` that fails leaves the table empty, the loop below skips every path, and
		// an id a rival holds is allowed silently: the status is the only sign, so assert the allow
		// is gone as well as that the stage is named.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-913", "rival");
		branchAt("rival913", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-913", "dup");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "--branches"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the work-orders history of the live refs.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("fails hard when a sort feeding the comparison fails", () => {
		// The comparison's inputs are stages of the decision too: a `sort` inside `$( )` that fails
		// leaves an empty list, `comm` succeeds on it, and the gate scores the unread side as "no
		// such path". The shim fails only on path lists, so the id list's own sort still runs.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-902", "rival");
		branchAt("rival902", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-902", "dup");
		const r = runHookWithProgram("sort", failingSort("^work-orders/"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot sort the paths the tip of refs/heads/main adds.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the sort of the walk's paths fails", () => {
		// Tree list [951], walk list [951, 950]: only the walk carries 950, so a shim failing on it
		// can only hit the walk's sort. A shim failing on "work-orders/" makes the tree sort die
		// first and masks this stage.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "lane950", base);
		commitWo("WO-2026-950", "dropped");
		git("rm", "-q", "work-orders/WO-2026-950-demo.md");
		git("commit", "-q", "-m", "drop the order file");
		const tip = commitWo("WO-2026-951");
		const r = runHookWithProgram("sort", failingSort("WO-2026-950"), [
			line("refs/heads/lane950", tip, "refs/heads/lane950", base),
		]);
		git("checkout", "-q", "main");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(
			"pre-push: cannot sort the paths the commits of refs/heads/lane950 add.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the walk of the commits this push carries fails", () => {
		// The walk is the only `git log -c` here, so a shim failing on `-c` hits its own invocation
		// and nothing else. The pushed commit is the only one the walk holds and it adds the order
		// file, so the walk is what names the id: unchecked, it prints nothing, the comparison finds
		// no path, and a push the rival's claim must refuse is allowed.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-912", "rival");
		branchAt("rival912", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-912", "dup");
		const r = runHookWithProgram("git", failingOnArgument("git", REAL_GIT, "-c"), [
			line("refs/heads/lane912", head, "refs/heads/lane912", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot read the commits of refs/heads/lane912.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
		// Positive control: the same push without the shim is refused, so the abort above stands in
		// for a refusal and not for an allow.
		const unshimmed = runHook([line("refs/heads/lane912", head, "refs/heads/lane912", base)]);
		expect(unshimmed.code).toBe(1);
		expect(unshimmed.stderr).toContain("WO-2026-912 is already held by rival912");
	});

	it("fails hard when a sort feeding the id list fails", () => {
		// The id list's own stages, with the path lists sorting normally: a failed `sort` there empties
		// the id list, and no id reads the same as "this push claims none".
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-904", "rival");
		branchAt("rival904", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-904", "dup");
		const r = runHookWithProgram("sort", failingSort("^WO-"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("pre-push: cannot sort the work-order ids this push adds.");
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("fails hard when the grep for the ids fails", () => {
		// The id filter is a stage of its own: a `grep` failing on `-o` leaves no id, which reads the
		// same as "this push claims none". The shim leaves the refs' own `grep -vxF` alone.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-910", "rival");
		branchAt("rival910", rivalTip);
		git("reset", "-q", "--hard", base);
		const head = commitWo("WO-2026-910", "dup");
		const r = runHookWithProgram("grep", failingOnArgument("grep", REAL_GREP, "-o"), [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(
			"pre-push: cannot read the work-order ids from the paths this push adds.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
	});

	it("passes a work-orders path holding no full id", () => {
		// The id grep's 1 is "no full id here", an answer: a draft under work-orders/ claims nothing.
		const base = git("rev-parse", "HEAD");
		fs.mkdirSync(path.join(repo, "work-orders"), { recursive: true });
		fs.writeFileSync(path.join(repo, "work-orders", "WO-2026-9-draft.md"), "# draft\n");
		git("add", "-A");
		git("commit", "-q", "-m", "a draft holding no full id");
		const head = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a created ref that no live ref holds a commit this push does not carry", () => {
		// A created ref whose old tip is the empty tree, on a fresh repo: the ids the walk names are
		// its own ancestry, so none is a rival's. A fresh repo, because the shared fixture keeps a
		// rival branch per row and `$others` is never empty there.
		//
		// The empty-`not_args` branch (no `--not` at all) is not pinned here: git accepts a bare
		// `--not` and reads the same history, so deleting the line that blanks it keeps this row
		// green. What the row pins is the allow, not that line.
		const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-fresh-"));
		try {
			gitIn(fresh, "init", "-q", "-b", "main");
			gitIn(fresh, "config", "pi.mainline", "main");
			fs.mkdirSync(path.join(fresh, "work-orders"), { recursive: true });
			fs.writeFileSync(path.join(fresh, "work-orders", "WO-2026-911-demo.md"), "# order\n");
			gitIn(fresh, "add", "-A");
			gitIn(fresh, "commit", "-q", "-m", "add WO-2026-911");
			const tip = gitIn(fresh, "rev-parse", "HEAD");
			const r = runHook([line("refs/heads/side911", tip, "refs/heads/side911", ZERO)], fresh);
			expect(r).toMatchObject({ code: 0, stderr: "" });
		} finally {
			fs.rmSync(fresh, { recursive: true, force: true });
		}
	});

	it("passes an update whose unreferenced old tip added an id a live rival also added", () => {
		// The tree base is where the ref was, by sha, even when no ref holds it: what the tip gains
		// over it is all this push claims, and the rival's copy of the id is not this push's. This
		// row pins the created-ref treatment: an empty-tree base with no old tip to exclude names the
		// old tip's own add in the walk, and refuses here. The tree base alone is pinned by the
		// rebase-rewrite row, and the old-tip exclusion by the row below.
		const base = git("rev-parse", "HEAD");
		const rivalTip = commitWo("WO-2026-849", "rival");
		git("branch", "-f", "rival849", rivalTip);
		git("reset", "-q", "--hard", base);
		git("checkout", "-q", "-b", "tmp849", base);
		const oldTip = commitWo("WO-2026-849", "the old tip, on no ref");
		git("checkout", "-q", "--detach", oldTip);
		git("branch", "-q", "-D", "tmp849");
		fs.writeFileSync(path.join(repo, "code849.txt"), "c\n");
		git("add", "-A");
		git("commit", "-q", "-m", "code only on top of the old tip");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane849", tip, "refs/heads/lane849", oldTip)]);
		git("checkout", "-q", "main");
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes an update whose old tip's history dropped an id the mainline then landed", () => {
		// No live ref holds the old tip, so `--not $others` alone walks its history, where the
		// reservation was added and then dropped; the tree measure names the path anyway (absent at
		// the old tip, present at the tip). Excluding the old tip is the only thing that keeps its
		// own add out of the walk (mutation: `--not $others` alone refuses this legitimate push).
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "rival870", base);
		commitWo("WO-2026-870", "rival");
		git("checkout", "-q", "main");
		commitWo("WO-2026-870", "landed on the mainline");
		git("checkout", "-q", "-b", "lane870", base);
		commitWo("WO-2026-870", "the old tip's reservation");
		git("rm", "-q", "work-orders/WO-2026-870-demo.md");
		git("commit", "-q", "-m", "drop the reservation");
		const oldTip = git("rev-parse", "HEAD");
		git("merge", "-q", "--no-ff", "--no-commit", "main");
		fs.appendFileSync(path.join(repo, "work-orders", "WO-2026-870-demo.md"), "edited\n");
		git("add", "-A");
		git("commit", "-q", "-m", "lane takes the mainline, re-editing the inherited order file");
		const tip = git("rev-parse", "HEAD");
		const r = runHook([line("refs/heads/lane870", tip, "refs/heads/lane870", oldTip)]);
		git("checkout", "-q", "main");
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a push that adds only a landing record a live ref also added", () => {
		// pi-config#53: `work-orders/records/<id>.md` is a record of a landing, not a claim on the
		// id. The order file is on the mainline and the rival ref added the same record path, so a
		// record read as a claim refuses this push and names a ref that reserved nothing.
		commitWo("WO-2026-952", "the order, on the mainline");
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo952rival");
		commitRecord("WO-2026-952", "rival");
		git("checkout", "-q", "main");
		const head = commitRecord("WO-2026-952", "landing");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a push that adds only a landing record whose id an order file holds", () => {
		// The missing half of pi-config#53: the rival holds the id as an order, not a record, so
		// the held table names it. Only this push's path is a record: dropping the tree and walk
		// exclusions lets that path become an id and refuses the push with the rival's ref.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo954rival", base);
		commitWo("WO-2026-954", "rival");
		git("checkout", "-q", "main");
		const head = commitRecord("WO-2026-954", "landing");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes an order file whose id a live ref holds only as a landing record", () => {
		// The other half of pi-config#53: a record reserves nothing, so it may not refuse an order
		// file either. This is the row that makes the rule "records never claim", not merely
		// "record paths are not matched": the push's own add is an order path, and the only rival
		// path carrying the id is a record.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo953rival");
		commitRecord("WO-2026-953", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-953", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a rival's non-ASCII order path, which git quotes in --name-only", () => {
		// A `^work-orders/` guard on the held path misses the quoted
		// `"work-orders/WO-2026-955-caf\\303\\251.md"` line, so the rival reserves nothing.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo955rival", base);
		commitPath("work-orders/WO-2026-955-café.md", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-955", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-955 is already held by wo955rival");
	});

	it("passes a record in a subdirectory of records/ that a rival added", () => {
		// A bare `*` in a git pathspec spans `/`, so `*.md` excludes this nested record too. Only
		// `:(glob,exclude)work-orders/records/*.md` misses it, and then it reads as an order.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo956rival", base);
		commitPath("work-orders/records/sub/WO-2026-956.md", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/records/sub/WO-2026-956.md", "landing");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a rival's order path holding one space", () => {
		// `NF == 2` reads the held path `work-orders/WO-2026-957-demo a.md` as a `%H %S`
		// header, so the path is lost and the rival reserves nothing.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo957rival", base);
		commitPath("work-orders/WO-2026-957-demo a.md", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-957", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-957 is already held by wo957rival");
	});

	it("refuses a mixed push whose held order id is in the same push as a record", () => {
		// The record allowance is per path, not per push: an early exit on seeing a record
		// would let the order file in this push through.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo958rival", base);
		commitWo("WO-2026-958", "rival");
		git("checkout", "-q", "main");
		const head = commitPaths(
			["work-orders/records/WO-2026-958.md", "work-orders/WO-2026-958-landing.md"],
			"mixed push",
		);
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-958 is already held by wo958rival");
	});

	it("refuses a nested order path this push adds whose id a rival holds", () => {
		// A match on the basename alone would miss work-orders/archive/WO-2026-959.md.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo959rival", base);
		commitWo("WO-2026-959", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/archive/WO-2026-959.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-959 is already held by wo959rival");
	});

	it("refuses an order file whose id a rival holds only in a nested path", () => {
		// The held table must read the rival's whole path, not only its basename.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo960rival", base);
		commitPath("work-orders/archive/WO-2026-960.md", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-960", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-960 is already held by wo960rival");
	});

	it("passes a created ref adding only a record whose id a rival's order holds", () => {
		// Against the empty tree, every file in the tip is an add: the record exclusion has
		// to hold there too, or this push claims the rival's id.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo961rival", base);
		commitWo("WO-2026-961", "rival");
		git("checkout", "-q", "main");
		const head = commitRecord("WO-2026-961", "landing on a created ref");
		const r = runHook([line("refs/heads/wo961new", head, "refs/heads/wo961new", ZERO)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it.skipIf(!TRADITIONAL_AWK)("refuses a rival's id under an awk with no interval expressions", () => {
		// A `{40}` header classifier matches nothing in mawk -W traditional, or in Debian's mawk
		// 1.3.3: every held path is read as a header, so every rival claim drops and the push
		// is allowed. The shim puts this box's awk in that mode.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo965rival", base);
		commitWo("WO-2026-965", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-965", "the push's own order");
		const lines = [line("refs/heads/main", head, "refs/heads/main", base)];
		const r = runHookWithProgram("awk", `#!/bin/bash\nexec ${REAL_AWK} -W traditional "$@"\n`, lines);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain("WO-2026-965 is already held by wo965rival");
	});

	it("refuses an order under records-2026/ whose id a rival holds", () => {
		// The exclusion is the directory `records/`. Excluding `records*` instead drops this
		// path on the push side too, so the rival's claim goes unmatched.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo966rival", base);
		commitWo("WO-2026-966", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/records-2026/WO-2026-966.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-966 is already held by wo966rival");
	});

	it("passes a push whose id is a prefix of a longer digit group (pi-config#55)", () => {
		// The add side used to take the first three digits of 1030 as `WO-2026-103` and refuse
		// this push. The held side matches only `-` or `.` after an id, so the two sides must
		// use one matcher (rules/work-order-numbering.md:35-37).
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo103rival", base);
		commitWo("WO-2026-103", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/WO-2026-1030-x.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a push order path that ends at the id (pi-config#55 boundary)", () => {
		// A claim carries `-` or `.` after the id. A bare `work-orders/WO-2026-982` is not a
		// claim on either side: the add side must not extract an id from it, as the held side
		// does not hold one (rules/work-order-numbering.md:35-37).
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo982rival", base);
		commitWo("WO-2026-982", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/WO-2026-982", "the push's own bare order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes a four-digit group held and added on both sides", () => {
		// The reverse of 1030-vs-103: `WO-<year>-<NNN>` has three digits, so neither the rival's
		// nor the push's `WO-2026-1030-...` path carries a full id. One matcher leaves both
		// sides silent; a matcher that reads the legal shape from only one side would refuse.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo1030rival", base);
		commitPath("work-orders/WO-2026-1030-y.md", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/WO-2026-1030-z.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("passes an order whose id a rival holds only as a bare filename", () => {
		// A claim carries `-` or `.` after the id: `work-orders/WO-2026-967` alone is not the
		// rival's `WO-2026-967-demo.md`. Matching the id alone refuses this push.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo967rival", base);
		commitPath("work-orders/WO-2026-967", "rival");
		git("checkout", "-q", "main");
		const head = commitWo("WO-2026-967", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a quoted push order path whose id a rival holds plainly", () => {
		// git quotes non-ASCII in `--name-only`, so the tree/walk side reads
		// `"work-orders/WO-2026-968-caf\\303\\251.md"` here. A `^work-orders/` guard on that
		// side drops the push's id and lets the rival's claim through.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo968rival", base);
		commitWo("WO-2026-968", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/WO-2026-968-café.md", "the push's own order");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("WO-2026-968 is already held by wo968rival");
	});

	it("passes a rival's .txt record that the prefix exclusion covers", () => {
		// A `*.md` exclusion would read this path as an order on both sides. A bare `*` spans `/`,
		// so the nested-path row does not tell the two exclusions apart; this suffix does.
		const base = git("rev-parse", "HEAD");
		git("checkout", "-q", "-b", "wo969rival", base);
		commitPath("work-orders/records/WO-2026-969.txt", "rival");
		git("checkout", "-q", "main");
		const head = commitPath("work-orders/records/WO-2026-969.txt", "landing");
		const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)]);
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("refuses a held header with no ref instead of dropping its path and allowing the push", () => {
		// An empty `%S` leaves a 40-hex line with no ref. The old pairing printed `sha\t\tpath`,
		// and the reader's `IFS=$'\t' read` collapsed the tabs and dropped the path: the rival's
		// claim went unmatched and the push was allowed. The shim fakes only the held log.
		const base = git("rev-parse", "HEAD");
		const head = commitWo("WO-2026-970", "the push's own order");
		const sha = "a".repeat(40);
		const heldLog = `#!/bin/bash
for a in "$@"; do
  case "$a" in
    --branches)
      printf '%s\\n%s\\n' '${sha}' 'work-orders/WO-2026-970-x.md'
      exit 0 ;;
  esac
done
exec ${REAL_GIT} "$@"
`;
		const r = runHookWithProgram("git", heldLog, [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`pre-push: a held header carries no ref: ${sha}`);
		expect(r.stderr).toContain(
			"pre-push: cannot pair the work-order paths with the live refs that add them.",
		);
		expect(r.stderr).toContain("Push aborted; nothing was checked.");
		expect(r.stderr).not.toContain("NOT LANDED");
	});

	it("keeps the header's refusal when a held path precedes a bare 40-hex header", () => {
		// A real log puts its `%H %S` header first; a shim can put the path first and then a bare
		// sha, so `rows` is set when the header fails. Without `failed`, END's exit 3 overrides
		// the header's exit 2 and prints the wrong diagnosis for this shape.
		const base = git("rev-parse", "HEAD");
		const head = commitWo("WO-2026-973", "the push's own order");
		const sha = "b".repeat(40);
		const heldLog = `#!/bin/bash
for a in "$@"; do
  case "$a" in
    --branches)
      printf '%s\\n%s\\n' 'work-orders/WO-2026-973-x.md' '${sha}'
      exit 0 ;;
  esac
done
exec ${REAL_GIT} "$@"
`;
		const r = runHookWithProgram("git", heldLog, [
			line("refs/heads/main", head, "refs/heads/main", base),
		]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`pre-push: a held header carries no ref: ${sha}`);
		expect(r.stderr).not.toContain("no held header paired");
	});

	it.skipIf(!SHA256_GIT)("refuses a SHA-256 repo where no 40-hex header can pair", () => {
		// Every held line is a 64-hex sha that the classifier reads as a path, so no rival claim
		// pairs with a ref. Before the END guard the reader dropped those paths and allowed the push.
		const dir = freshRepo("sha256");
		try {
			const base = gitIn(dir, "rev-parse", "HEAD");
			gitIn(dir, "checkout", "-q", "-b", "rival971", base);
			commitPathsIn(dir, ["work-orders/WO-2026-971-rival.md"], "rival");
			gitIn(dir, "checkout", "-q", "main");
			const head = commitPathsIn(dir, ["work-orders/WO-2026-971-demo.md"], "the push's own order");
			const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)], dir);
			expect(r.code).toBe(1);
			expect(r.stderr).toContain(
				"pre-push: no held header paired; the object names are not SHA-1?",
			);
			expect(r.stderr).toContain("Push aborted; nothing was checked.");
			expect(r.stderr).not.toContain("NOT LANDED");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("allows an order push in a repo with no held adds", () => {
		// `printf '%s\n' "$held_adds"` sends one blank line for an empty table. An END guard on
		// `NR` alone would refuse a push whose only order is on a detached commit no ref holds.
		const dir = freshRepo();
		try {
			const base = gitIn(dir, "rev-parse", "HEAD");
			gitIn(dir, "checkout", "-q", "--detach", base);
			const head = commitPathsIn(dir, ["work-orders/WO-2026-972-demo.md"], "the push's own order");
			const r = runHook([line("refs/heads/main", head, "refs/heads/main", base)], dir);
			expect(r).toMatchObject({ code: 0, stderr: "" });
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("owner answers not yet recorded: printed on an allowed push, never refused (Q2 (b))", () => {
	const STUB_ANSWERS = `import sys\nprint("ANSWER " + " ".join(sys.argv[1:]))\nsys.exit(1)\n`;
	const STUB_UNAVAILABLE = `import sys\nprint("answers unavailable: registry offline", file=sys.stderr)\nsys.exit(1)\n`;
	const STUB_NONE = `import sys\nsys.exit(0)\n`;

	/** Writes `scripts/reviews_status.py` for one run, then removes it: untracked, so `commitFile`'s `add -A` never sees it. */
	function withStub<T>(body: string | null, fn: () => T): T {
		const dir = path.join(repo, "scripts");
		if (body !== null) {
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, "reviews_status.py"), body);
		}
		try {
			return fn();
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}

	it("prints the unrecorded answers, with the pushed ref, and allows the push", () => {
		const head = git("rev-parse", "HEAD");
		const r = withStub(STUB_ANSWERS, () => runHook([line("refs/heads/main", head, "refs/heads/main", head)]));
		expect(r.code).toBe(0);
		expect(r.stderr).toContain("pre-push: owner answers not yet recorded (not blocking):");
		expect(r.stderr).toContain(`ANSWER --unrecorded --ref ${head}`);
	});

	it("prints an unavailable check's reason, and allows the push", () => {
		const head = git("rev-parse", "HEAD");
		const r = withStub(STUB_UNAVAILABLE, () => runHook([line("refs/heads/main", head, "refs/heads/main", head)]));
		expect(r.code).toBe(0);
		expect(r.stderr).toContain("pre-push: owner answers not yet recorded (not blocking):");
		expect(r.stderr).toContain("answers unavailable: registry offline");
	});

	it("is silent when the check finds no unrecorded answer", () => {
		const head = git("rev-parse", "HEAD");
		const r = withStub(STUB_NONE, () => runHook([line("refs/heads/main", head, "refs/heads/main", head)]));
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});

	it("keeps a refused push refused, with its status unchanged", () => {
		const head = git("rev-parse", "HEAD");
		const other = git("commit-tree", "HEAD^{tree}", "-p", head, "-m", "elsewhere");
		const r = withStub(STUB_ANSWERS, () => runHook([line("refs/heads/main", other, "refs/heads/main", head)]));
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("NOT LANDED");
	});

	it("is silent in a repo with no reviews_status script", () => {
		const head = git("rev-parse", "HEAD");
		const r = withStub(null, () => runHook([line("refs/heads/main", head, "refs/heads/main", head)]));
		expect(r).toMatchObject({ code: 0, stderr: "" });
	});
});
