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
 *      git's `already exists`, the branch name and the tree's path. Red before
 *      the fix (resolved `null`).
 *  C2  a directory that is not a git repo → still resolves `null`: the one arm
 *      that survives.
 *  C3  a `baseRef` git cannot resolve → throws, naming the command and the cwd.
 *      Red before the fix (resolved `null`, silently unisolated).
 *  C4  the `subagent` tool with `isolate: true` over a taken branch → `isError:
 *      true` and no child. Red before the fix (it spawned, unisolated).
 *  C5  the same tool over a non-repo cwd → still spawns, and says so in the
 *      note; the surviving arm reaches the dispatch unchanged.
 *  C6  the same tool with an unusable `PI_SUBAGENT_WT_ROOT` → rejects with
 *      `UnusableWorktreeRootError` rather than answering as a failed creation
 *      (extensions/lib/env-path.ts).
 *  C7  `killStrays` returns only once the killed child's `close` has fired, so a
 *      row never starts with the previous row's child still tracked (#95).
 *  C8  a tracked session with no proc is not killed, but its files are removed.
 *  C9  a `kill` that throws fails the teardown instead of hanging on `close`.
 *
 * Run: bun test tests/subagent-worktree-creation-failure.test.ts
 * One row: bun test tests/subagent-worktree-creation-failure.test.ts -t 'C4'
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import subagentFactory, { _testRunning, createWorktree, metaPath, resolveRunningSession } from "../extensions/subagent-async/index.ts";
import { PI_SUBAGENT_WT_ROOT_ENV, UnusableWorktreeRootError, subagentWorktreePath } from "../extensions/lib/subagent-worktree.ts";
import { gitShim, withPathPrefix } from "./helpers/git-shim.ts";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { isolateSubagentWorktrees } from "./helpers/subagent-wt-root.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { untracked } from "./helpers/subagent-lifecycle.ts";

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
	// C5 spawns a child; every other row must not. A stand-in that holds its
	// pipe open and dies with this process keeps a red (mutated) row from
	// starting a real pi (tests/helpers/standin-epilogue.ts).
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
	// The dispatch rows resolve a real agent definition; the fixture one keeps
	// them independent of agents/ and of whatever PI_CODING_AGENT_DIR the
	// runner has.
	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	writeFileSync(join(agentsDir, "worker.md"), "---\nname: worker\ndescription: worktree failure fixture\n---\n\nDo the work.\n");
	agentDirBefore = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(fixtureRoot, "agent");
});

/** Teardown of a child a row spawned or a red (mutated) run left behind.
 *  bin/test runs files --parallel, which implies --isolate, so `running` holds
 *  only this file's sessions. Each kill waits for the child's `close`:
 *  spawn.ts's close handler deletes the entry before any await, so a return
 *  here means the entry is gone. A failing kill throws. */
async function killStrays(): Promise<void> {
	for (const sid of Array.from(_testRunning.keys())) {
		const proc = resolveRunningSession(sid)?.proc;
		// No proc: a re-attached or recovered session (sleep-guard.ts, `proc: null`),
		// or an entry that closed while an earlier child was awaited. Nothing to kill.
		if (proc) {
			const gone = untracked(sid);
			proc.kill("SIGKILL");
			await gone;
		}
		for (const f of [metaPath(sid), `/tmp/pi-subagent-${sid}.log`, `/tmp/pi-subagent-${sid}.sock`]) {
			try {
				if (existsSync(f)) unlinkSync(f);
			} catch {
				/* best-effort */
			}
		}
	}
}

afterEach(killStrays);

afterAll(async () => {
	try {
		await killStrays();
	} finally {
		restoreFixture();
	}
});

function restoreFixture(): void {
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
	if (agentDirBefore === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = agentDirBefore;
	restoreSubagentEnv();
	for (const dir of tempPaths) rmSync(dir, { recursive: true, force: true });
	rmSync(fixtureRoot, { recursive: true, force: true });
	wtRoot.dispose();
}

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

const SESSION_ID = "subagent-0b5f1a2c-1111-2222-3333-abcdefabcdef";

/** `createWorktree`'s branch name and tree path for a session id. */
function branchFor(sessionId: string): string {
	return `pi-subagent-${sessionId.slice(-12)}`;
}

function worktreeFor(repo: string, sessionId: string): string {
	return subagentWorktreePath(basename(repo), sessionId.slice(-12));
}

/** The repo the alone-entry check sees: only the main checkout is registered. */
function worktreeEntries(repo: string): string[] {
	return git(repo, ["worktree", "list", "--porcelain"]).trim().split("\n\n");
}

// ── C1: a taken branch is a creation failure, not a silent `null` ──────────

describe("C1 — a taken isolation branch fails the creation", () => {
	it("throws, carrying git's `already exists`, the branch name and the path", async () => {
		const branchName = branchFor(SESSION_ID);
		const repo = makeRepo(branchName);

		// The null arm is gone for this failure: it is what let the dispatch run
		// unisolated.
		let error: Error | null = null;
		try {
			await createWorktree(repo, SESSION_ID);
		} catch (e) {
			error = e as Error;
		}
		expect(error).toBeInstanceOf(Error);
		// git's own words, not a paraphrase: `fatal: a branch named '<branch>'
		// already exists`.
		expect(error!.message).toContain("already exists");
		expect(error!.message).toContain(branchName);
		expect(error!.message).toContain("git worktree add");
		expect(error!.message).toContain(worktreeFor(repo, SESSION_ID));

		// Nothing was registered: a failed add leaves no half-tree behind.
		expect(worktreeEntries(repo)).toHaveLength(1);
	});
});

// ── C2: "not a git repo" is the one arm that still answers `null` ──────────

describe("C2 — a directory that is not a git repo still resolves null", () => {
	it("returns null instead of throwing", async () => {
		const dir = tempDir("pi-wt-create-fail-nongit-");
		const wt = await createWorktree(dir, SESSION_ID);
		expect(wt).toBeNull();
	});
});

// ── C3: a baseRef that does not resolve aborts the creation ───────────────

describe("C3 — a baseRef git cannot resolve fails the creation", () => {
	it("throws, naming the command, the cwd and git's stderr", async () => {
		const repo = makeRepo();

		let error: Error | null = null;
		try {
			await createWorktree(repo, SESSION_ID, "no-such-ref");
		} catch (e) {
			error = e as Error;
		}
		expect(error).toBeInstanceOf(Error);
		expect(error!.message).toContain("git rev-parse no-such-ref");
		expect(error!.message).toContain(repo);
		// git's own words for an unknown revision, not a paraphrase.
		expect(error!.message).toMatch(/unknown revision|ambiguous argument|Needed a single revision/);

		// The throw lands before `worktree add`: no tree, no branch.
		expect(worktreeEntries(repo)).toHaveLength(1);
		expect(git(repo, ["branch", "--list", "pi-subagent-*"])).toBe("");
	});
});

// ── C4-C6: the failure (and the surviving arm) at the tool boundary ────────

function createPiStub() {
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: () => {},
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	});
	return { pi, tools };
}

/** The `subagent` tool as the harness registers it, bound to `cwd`. */
function subagentTool() {
	const { pi, tools } = createPiStub();
	subagentFactory(pi);
	return tools.get("subagent");
}

function ctxFor(cwd: string) {
	return {
		cwd,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		model: { provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" },
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-create-fail" },
	} as any;
}

function spawnParams(cwd: string) {
	return { agent: "worker", task: "do the work", cwd, isolate: true, review_policy: "skip" as const };
}

describe("C4 — a taken branch aborts the dispatch at the tool boundary", () => {
	it("returns isError and spawns no child", async () => {
		const repo = makeRepo();
		const runningBefore = _testRunning.size;
		const tool = subagentTool();
		// The tool derives the isolation branch from a fresh random id, so the row
		// cannot pre-create it: the shim creates it with real git and then hands
		// over to real git, which fails with its own `already exists`
		// (tests/helpers/git-shim.ts).
		const shim = gitShim(tempDir("pi-wt-create-fail-shim-"), {
			worktree: 'if [ "$2" = "add" ] && [ "$4" = "-b" ]; then\n  git branch "$5" "$6" >/dev/null 2>&1 || true\nfi',
		});

		const res = await withPathPrefix(shim.dir, () =>
			tool.execute("tc", spawnParams(repo), undefined, undefined, ctxFor(repo)),
		);

		// The isolation the call asked for is not silently dropped: the dispatch
		// fails, and the message is git's.
		expect(res.isError).toBe(true);
		expect(res.content[0].text).toContain("Worktree isolation failed");
		expect(res.content[0].text).toContain("already exists");
		// The shim ran the real command it stands in front of.
		expect(shim.calls().some((line) => line.startsWith("worktree add "))).toBe(true);

		// No child: no in-memory record and no isolation tree.
		expect(_testRunning.size).toBe(runningBefore);
		expect(worktreeEntries(repo)).toHaveLength(1);
	});
});

describe("C5 — a non-repo cwd still dispatches, and says isolation is unavailable", () => {
	it("spawns the child and carries the note", async () => {
		const dir = tempDir("pi-wt-create-fail-nongit-dispatch-");
		const runningBefore = _testRunning.size;

		const res = await subagentTool().execute("tc", spawnParams(dir), undefined, undefined, ctxFor(dir));

		expect(res.isError).toBeFalsy();
		expect(res.content[0].text).toContain("Worktree isolation unavailable — not a git repo.");
		expect(res.content[0].text).not.toContain("creation failed");
		expect(_testRunning.size).toBe(runningBefore + 1);
	});
});

describe("C6 — an unusable worktree root is refused as itself, not as a failed creation", () => {
	it("rejects with UnusableWorktreeRootError and spawns nothing", async () => {
		const repo = makeRepo();
		const runningBefore = _testRunning.size;
		const restoreRoot = setEnvForRow(PI_SUBAGENT_WT_ROOT_ENV, "relative/wt");
		try {
			await expect(
				subagentTool().execute("tc", spawnParams(repo), undefined, undefined, ctxFor(repo)),
			).rejects.toThrow(UnusableWorktreeRootError);
		} finally {
			restoreRoot();
		}

		expect(_testRunning.size).toBe(runningBefore);
		expect(worktreeEntries(repo)).toHaveLength(1);
	});
});

/** Drain pending promise continuations. Microtasks only: no macrotask or timer runs. */
async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("C7 — killStrays waits for a killed child's close handler", () => {
	it("does not return while the killed child is still in _testRunning", async () => {
		const sid = `subagent-${randomUUID()}`;
		const metaFile = metaPath(sid);
		const signals: string[] = [];
		const proc = new EventEmitter();
		Object.assign(proc, {
			kill: (sig: string) => {
				signals.push(sig);
				return true;
			},
		});
		// Stands in for spawn.ts's close handler: it deletes the entry on close.
		proc.on("close", () => _testRunning.delete(sid));
		_testRunning.set(sid, { sessionId: sid, proc } as any);
		writeFileSync(metaFile, "{}");
		let resolved = false;
		const stray = killStrays().then(() => {
			resolved = true;
		});
		try {
			await flushMicrotasks();
			expect(signals).toEqual(["SIGKILL"]);
			expect(resolved).toBe(false);
			expect(_testRunning.has(sid)).toBe(true);
			expect(existsSync(metaFile)).toBe(true);

			proc.emit("close", 0);
			await flushMicrotasks();
			expect(resolved).toBe(true);
			expect(_testRunning.has(sid)).toBe(false);
			expect(existsSync(metaFile)).toBe(false);
			expect(signals).toEqual(["SIGKILL"]);
		} finally {
			// Emit close again so a failed row never leaves killStrays pending
			// for afterEach to wait on.
			proc.emit("close", 0);
			_testRunning.delete(sid);
			rmSync(metaFile, { force: true });
			await stray;
		}
	});
});

describe("C8 — killStrays removes a proc-less session's files without a kill", () => {
	it("unlinks the meta file of an entry that tracks no proc", async () => {
		const sid = `subagent-${randomUUID()}`;
		const metaFile = metaPath(sid);
		_testRunning.set(sid, { sessionId: sid, proc: null } as any);
		writeFileSync(metaFile, "{}");
		try {
			await killStrays();
			expect(existsSync(metaFile)).toBe(false);
		} finally {
			_testRunning.delete(sid);
			rmSync(metaFile, { force: true });
		}
	});
});

describe("C9 — a kill that throws fails the teardown", () => {
	it("rejects instead of waiting on a close that will not come", async () => {
		const sid = `subagent-${randomUUID()}`;
		const proc = new EventEmitter();
		Object.assign(proc, {
			kill: () => {
				throw new Error("kill failed");
			},
		});
		_testRunning.set(sid, { sessionId: sid, proc } as any);
		let outcome: unknown = "pending";
		const stray = killStrays().then(
			() => (outcome = "resolved"),
			(e: Error) => (outcome = e.message),
		);
		try {
			await flushMicrotasks();
			expect(outcome).toBe("kill failed");
		} finally {
			_testRunning.delete(sid);
			proc.emit("close", 0);
			await stray;
		}
	});
});
