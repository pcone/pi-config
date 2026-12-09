/**
 * Issue #41: a failed worktree creation fails the dispatch, naming git's error.
 *
 * `createWorktree` answered `null` for "not a git repo", for "`git worktree add`
 * failed" and for any exception, and the caller turned every one of them into one
 * prose note plus a child in the caller's own tree. A transient git failure
 * therefore dropped the isolation the dispatch asked for, and the only symptom
 * was a test far from the cause (`tests/work-record-landing.test.ts`, once in a
 * parallel full run). `null` now survives only for "not a git repo".
 *
 * Rows:
 *  C1  a taken `pi-subagent-<suffix>` branch → `createWorktree` throws, carrying
 *      git's `already exists` and the branch name. Red before the fix (null).
 *  C2  a directory that is not a git repo → still resolves `null`: the one arm
 *      that survives, and the note the caller prints for it.
 *  C3  the registered `subagent` tool with `isolate: true` over a taken branch →
 *      `isError: true` and no child. Red before the fix (it spawned, unisolated).
 *
 * Run: bun test tests/subagent-worktree-creation-failure.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subagentFactory, { _testRunning, createWorktree, metaPath, resolveRunningSession } from "../extensions/subagent-async/index.ts";
import { PI_SUBAGENT_META_DIR_ENV } from "../extensions/lib/subagent-state.ts";
import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { isolateSubagentWorktrees } from "./helpers/subagent-wt-root.ts";

// Every tree this file would create lands in a temp base, never in the real
// ~/Developer/wt/subagents (tests/helpers/subagent-wt-root.ts).
const wtRoot = isolateSubagentWorktrees("pi-wt-create-fail-");

const fixtureRoot = mkdtempSync(join(tmpdir(), "pi-wt-create-fail-fixture-"));
const tempPaths: string[] = [];
let restoreSubagentEnv: () => void = () => {};
let agentDirBefore: string | undefined;
let argv1Before: string | undefined;

beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	// C3 asserts that no child is spawned. A mutated build that does spawn one
	// must not start a real pi: point the invocation at a stand-in that holds
	// its pipe open and dies with this process (C3's `afterEach` kills it).
	const fakePi = join(fixtureRoot, "stand-in-pi.mjs");
	writeFileSync(
		fakePi,
		"// Test stand-in: hold the RPC pipe open, never speak the protocol.\n" +
			"process.stdin.resume();\n" +
			"setInterval(() => {}, 1 << 30);\n" +
			STANDIN_EPILOGUE,
	);
	argv1Before = process.argv[1];
	process.argv[1] = fakePi;
	// The dispatch row resolves a real agent definition; the fixture one keeps it
	// independent of agents/ and of whatever PI_CODING_AGENT_DIR the runner has.
	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	writeFileSync(join(agentsDir, "worker.md"), "---\nname: worker\ndescription: worktree failure fixture\n---\n\nDo the work.\n");
	agentDirBefore = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(fixtureRoot, "agent");
});

/** Best-effort teardown of a child a red (mutated) C3 run may have spawned. */
async function killStrays(): Promise<void> {
	for (const sid of Array.from(_testRunning.keys())) {
		const rs = resolveRunningSession(sid);
		try {
			rs?.proc?.kill("SIGKILL");
		} catch { /* best-effort */ }
		await new Promise((r) => setTimeout(r, 50));
		for (const f of [metaPath(sid), `/tmp/pi-subagent-${sid}.log`, `/tmp/pi-subagent-${sid}.sock`]) {
			try {
				if (existsSync(f)) unlinkSync(f);
			} catch { /* best-effort */ }
		}
	}
}

afterEach(killStrays);

afterAll(async () => {
	await killStrays();
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
	if (agentDirBefore === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = agentDirBefore;
	restoreSubagentEnv();
	for (const dir of tempPaths) rmSync(dir, { recursive: true, force: true });
	rmSync(fixtureRoot, { recursive: true, force: true });
	wtRoot.dispose();
});

// ── Real git fixtures ──────────────────────────────────────────────────────

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempPaths.push(dir);
	return dir;
}

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: childEnv() });
}

/** A real repo with one commit; `branch` is created up front when given. */
function makeRepo(branch?: string): string {
	const repo = tempDir("pi-wt-create-fail-repo-");
	git(repo, ["init", "-q", "."]);
	git(repo, ["config", "user.email", "test@example.com"]);
	git(repo, ["config", "user.name", "Test"]);
	writeFileSync(join(repo, "seed.txt"), "seed\n");
	git(repo, ["add", "-A"]);
	git(repo, ["commit", "-q", "-m", "init"]);
	if (branch) git(repo, ["branch", branch]);
	return repo;
}

/** `createWorktree`'s branch name for a session id — the rule the caller relies
 *  on when it reports which tree it made. */
function branchFor(sessionId: string): string {
	return `pi-subagent-${sessionId.slice(-12)}`;
}

// ── C1: a taken branch is a creation failure, not a silent `null` ──────────

describe("C1 — a taken isolation branch fails the creation", () => {
	it("throws, carrying git's `already exists` and the branch name", async () => {
		const sessionId = "subagent-0b5f1a2c-1111-2222-3333-abcdefabcdef";
		const branchName = branchFor(sessionId);
		const repo = makeRepo(branchName);

		// The null arm is gone for this failure: it is what let the dispatch run
		// unisolated.
		let error: Error | null = null;
		try {
			await createWorktree(repo, sessionId);
		} catch (e) {
			error = e as Error;
		}
		expect(error).toBeInstanceOf(Error);
		// git's own words, not a paraphrase: `fatal: a branch named '<branch>'
		// already exists`.
		expect(error!.message).toContain("already exists");
		expect(error!.message).toContain(branchName);
		expect(error!.message).toContain("git worktree add");
		expect(error!.message).toContain(wtRoot.root);

		// Nothing was registered: a failed add leaves no half-tree behind.
		expect(git(repo, ["worktree", "list", "--porcelain"]).trim().split("\n\n")).toHaveLength(1);
	});
});

// ── C2: "not a git repo" is the one arm that still answers `null` ──────────

describe("C2 — a directory that is not a git repo still resolves null", () => {
	it("returns null instead of throwing", async () => {
		const dir = tempDir("pi-wt-create-fail-nongit-");
		const wt = await createWorktree(dir, "subagent-0b5f1a2c-1111-2222-3333-abcdefabcdef");
		expect(wt).toBeNull();
	});
});

// ── C3: the failure reaches the tool boundary as an error, spawning nothing ─

/** A `git` that makes the dispatch's precondition true before running the real
 *  one: the tool derives the isolation branch from a fresh random id, so the row
 *  cannot pre-create it. On `worktree add … -b <branch>` the shim creates that
 *  branch first, then execs the real git — which fails with its own
 *  `already exists`, the failure a taken branch really produces. Everything else
 *  passes straight through. */
function gitShimWithTakenBranch(): string {
	const shimDir = tempDir("pi-wt-create-fail-shim-");
	const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8", env: childEnv() }).trim();
	const shim = join(shimDir, "git");
	writeFileSync(
		shim,
		[
			"#!/usr/bin/env bash",
			`if [ "$1" = "worktree" ] && [ "$2" = "add" ] && [ "$4" = "-b" ]; then`,
			`\t${realGit} branch "$5" "$6" >/dev/null 2>&1 || true`,
			"fi",
			`exec ${realGit} "$@"`,
			"",
		].join("\n"),
	);
	chmodSync(shim, 0o755);
	return shimDir;
}

function createPiStub() {
	const tools = new Map<string, any>();
	const pi: any = {
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: () => {},
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	};
	return { pi, tools };
}

describe("C3 — a taken branch aborts the dispatch at the tool boundary", () => {
	it("returns isError and spawns no child", async () => {
		const repo = makeRepo();
		const metaDir = process.env[PI_SUBAGENT_META_DIR_ENV] as string;
		const metasBefore = existsSync(metaDir) ? readdirSync(metaDir).sort() : [];
		const runningBefore = _testRunning.size;

		const { pi, tools } = createPiStub();
		subagentFactory(pi);
		const ctx: any = {
			cwd: repo,
			ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
			model: { provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" },
			sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-create-fail" },
		};

		const pathBefore = process.env.PATH;
		process.env.PATH = `${gitShimWithTakenBranch()}:${pathBefore ?? ""}`;
		let res: any;
		try {
			res = await tools
				.get("subagent")
				.execute(
					"tc",
					{ agent: "worker", task: "do the work", cwd: repo, isolate: true, review_policy: "skip" },
					undefined,
					undefined,
					ctx,
				);
		} finally {
			process.env.PATH = pathBefore;
		}

		// The isolation the call asked for is not silently dropped: the dispatch
		// fails, and the message is git's.
		expect(res.isError).toBe(true);
		expect(res.content[0].text).toContain("Worktree isolation failed");
		expect(res.content[0].text).toContain("already exists");

		// No child: no in-memory record, no meta on disk (the record that would
		// drive recovery), and no isolation branch in the repo.
		expect(_testRunning.size).toBe(runningBefore);
		expect(existsSync(metaDir) ? readdirSync(metaDir).sort() : []).toEqual(metasBefore);
		// No isolation tree either: the repo is the only entry git knows about
		// (the shim's own `branch` leaves no worktree).
		expect(git(repo, ["worktree", "list", "--porcelain"]).trim().split("\n\n")).toHaveLength(1);
	});
});
