/**
 * The fixture and shim harness for `tests/pre-push-hook.test.ts`: one shared repo for all rows,
 * the real tools found on PATH, and programs planted on PATH to prove a stage ran.
 *
 * `repo` is a live binding; `beforeAll` and `afterAll` here own its lifetime for the importing
 * test file. The path to the hook is relative to this file, two levels below the repo root.
 * The `bun:test` import is explicit: its hook globals are absent in a module that never imports
 * it, and a warm-cache run can hide that.
 */

import { afterAll, beforeAll } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const HOOK = path.join(import.meta.dir, "..", "..", "bin", "pre-push");
function realTool(name: string): string {
	return execFileSync("sh", ["-c", `command -v ${name}`], {
		encoding: "utf-8",
		env: { ...process.env },
	}).trim();
}
export const REAL_GIT = realTool("git");
const REAL_SORT = realTool("sort");
export const REAL_GREP = realTool("grep");
export const REAL_AWK = realTool("awk");
export const REAL_TAIL = realTool("tail");
/** `awk -W traditional` must run and drop intervals, or the shim row cannot fail on mawk's regex. */
export const TRADITIONAL_AWK = spawnSync(
	REAL_AWK,
	["-W", "traditional", 'BEGIN { exit ("0123456789012345678901234567890123456789" ~ /^[0-9a-f]{40}$/) }'],
	{ encoding: "utf-8", env: { ...process.env } },
).status === 0;
export const ZERO = "0".repeat(40);
/** SHA-256 objects are not this gate's format; the row that needs them skips where unsupported. */
export const SHA256_GIT = (() => {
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

export let repo = "";

export function gitIn(dir: string, ...args: string[]): string {
	return execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
		cwd: dir,
		encoding: "utf-8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
	}).trim();
}

export function git(...args: string[]): string {
	return gitIn(repo, ...args);
}

/** Commits work-orders paths together, for claim shapes other than a plain order or record. */
export function commitPathsIn(dir: string, relPaths: string[], note = ""): string {
	for (const relPath of relPaths) {
		const full = path.join(dir, relPath);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, `# ${note || relPath}\n`);
	}
	gitIn(dir, "add", "-A");
	gitIn(dir, "commit", "-q", "-m", `add ${relPaths.join(", ")} ${note}`);
	return gitIn(dir, "rev-parse", "HEAD");
}

export function commitPaths(relPaths: string[], note = ""): string {
	return commitPathsIn(repo, relPaths, note);
}

export function commitPath(relPath: string, note = ""): string {
	return commitPaths([relPath], note);
}

export function commitWo(id: string, note = ""): string {
	return commitPath(`work-orders/${id}-demo.md`, note);
}

/** A landing record, `work-orders/records/<id>.md`: a record of an order, not a claim on an id. */
export function commitRecord(id: string, note = ""): string {
	return commitPath(`work-orders/records/${id}.md`, note);
}

export function runHook(lines: string[], cwd = repo): { code: number; stderr: string; stdout: string } {
	const r = spawnSync("bash", [HOOK], {
		cwd,
		input: lines.join("\n") + (lines.length ? "\n" : ""),
		encoding: "utf-8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
	});
	return { code: r.status ?? -1, stderr: r.stderr ?? "", stdout: r.stdout ?? "" };
}

export const line = (localRef: string, localSha: string, remoteRef: string, remoteSha: string) =>
	`${localRef} ${localSha} ${remoteRef} ${remoteSha}`;

/**
 * Runs the hook with one program planted ahead of the real ones on PATH, for a stage that must be
 * seen to run: a shim that fails, or logs what it was asked.
 */
export function runHookWithProgram(name: string, body: string, lines: string[]) {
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
export function failingSort(pattern: string): string {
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
export function failingOnArgument(name: string, real: string, marker: string): string {
	return `#!/bin/bash\nfor a in "$@"; do\n  case "$a" in *'${marker}'*) exit 2 ;; esac\ndone\nexec ${real} "$@"\n`;
}

/** A branch at `from` carrying nothing new, for rows that need a second ref holding the same id. */
export function branchAt(name: string, from: string) {
	git("branch", "-f", name, from);
}

/** An independent repo with one commit and its own mainline config. */
export function freshRepo(objectFormat?: string): string {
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
