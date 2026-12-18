/**
 * Regression pin for pi-config#88: running tests/turn-cap.test.ts E3b alone
 * must not leave a locked subagent worktree entry or its branch in the
 * caller's git metadata.
 *
 * The row uses process.cwd() as the spawn parent, so run it in a disposable
 * copy of this repo and inspect that copy's worktree list and refs.
 *
 * Run: HEAVY_SLOT_HELD=1 env -u LIVE_MODEL_TESTS bun test tests/turn-cap-worktree-leak.test.ts
 */
import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv } from "./helpers/subagent-env.ts";

const REPO_ROOT = join(import.meta.dir, "..");

function git(cwd: string, args: string[]): string {
	const run = spawnSync("git", args, { cwd, env: childEnv(), encoding: "utf8" });
	if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
	return run.stdout.trim();
}

describe("E3b worktree cleanup", () => {
	it("running the E3b row alone leaves no locked test worktree or branch in the caller repo", () => {
		const repo = mkdtempSync(join(tmpdir(), "pi-turn-cap-leak-"));
		try {
			const source = REPO_ROOT;
			const skip = (p: string) => p === join(source, ".git") || p === join(source, "node_modules");
			cpSync(source, repo, { recursive: true, filter: (p) => !skip(p) });
			const nodeModules = join(source, "node_modules");
			if (existsSync(nodeModules)) symlinkSync(nodeModules, join(repo, "node_modules"));
			git(repo, ["init", "-q", "-b", "main"]);
			git(repo, ["config", "user.email", "t@t"]);
			git(repo, ["config", "user.name", "t"]);
			git(repo, ["add", "-A"]);
			git(repo, ["commit", "-q", "-m", "base"]);

			const run = spawnSync(
				"bun",
				["test", "tests/turn-cap.test.ts", "-t", "the recorded branch resolves from the recorded parent cwd"],
				{
					cwd: repo,
					env: childEnv({ HEAVY_SLOT_HELD: "1", LIVE_MODEL_TESTS: undefined }),
					encoding: "utf8",
					timeout: 120_000,
				},
			);
			const report = `${run.stdout ?? ""}${run.stderr ?? ""}`;
			expect(report).toContain("1 pass");
			expect(run.status).toBe(0);

			const porcelain = git(repo, ["worktree", "list", "--porcelain"]);
			const leaked = porcelain
				.split("\n\n")
				.filter((block) => block.split("\n")[0]?.startsWith("worktree ") && block.includes("/pi-turn-cap-wt-"));
			expect(leaked).toEqual([]);
			const branches = git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads/pi-subagent-*"]);
			expect(branches).toBe("");
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	}, 120_000);
});
