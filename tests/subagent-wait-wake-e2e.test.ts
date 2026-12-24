/**
 * A parked `wait` wakes when its child completes — in real processes, through
 * the real loader, from the spelling this box installs the extension under.
 *
 * The shape, all levels real (`pi --mode rpc`, a scripted model, no network):
 *
 *   subject (depth 0)  dispatch probe-mid, then `wait`
 *     probe-mid        dispatch probe-leaf, then `wait`
 *       probe-leaf     answers and exits
 *
 * Both parks must wake: the mid on the leaf's completion, the subject on the
 * mid's.
 *
 * The two arms differ in how the agent dir reaches the extension set:
 *
 *   field   — `<root>/field-agent/extensions` is a symlink to `<root>/stage/extensions`
 *   control — `<root>/control-agent/extensions` is a real directory
 *
 * The staged tree also sits outside the agent dir in the field arm and at
 * `<agentDir>/extensions` in the control, which is a second difference; this
 * box's install points outside the agent dir too, so the field arm is the shape
 * that reproduces it. Nothing reads the tree's position — the module
 * census is identical per arm save the spelling
 * (`~/Developer/notes/wo-098/r4/eval-census.log`). `buildTree` measures the tree
 * it built against the shape its arm declares, so a row cannot drive the control
 * while its arm claims the field's spelling.
 *
 * `link` is the field's spelling, and the field spelling is what matters here.
 * On this box the extension is installed as a symlinked `extensions` entry:
 *
 *   $ ls -ld ~/.pi/agent/extensions
 *   lrwxr-xr-x  1 scott  staff  43 13 Apr 2026 /Users/scott/.pi/agent/extensions -> /Users/scott/Developer/pi-config/extensions
 *
 * pi's loader hands jiti the discovered path unresolved
 * (`dist/core/extensions/loader.js:528`), while jiti resolves the entry's
 * relative imports through the entry's realpath. `index.ts`'s cycle re-entry
 * (`index.ts` → `worktree.ts` → `index.ts`) therefore lands on a second module
 * record: the evaluation pi registered is not the one the close path imports.
 * Its `session_start` never ran, so `deliverResult` reads a null live session in
 * a process that has one, drops the completion, and the park never wakes. See
 * `docs/investigations/subagent-wait-wake-2026-11.md`.
 *
 * `plain` is the control: same processes, same extension files, same shape, no
 * symlink in the path at all. It wakes in a couple of seconds, so a link-arm
 * failure is the spelling and not a broken chain. Both roots are realpath'd
 * first, so the arms differ by the symlink this file creates and not by
 * `$TMPDIR`'s own `/var` → `/private/var`.
 *
 * Slow (three processes, ~4-8 s per arm) but off-network and scripted
 * throughout, so it is deterministic apart from machine load.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeSpawnArtifacts } from "./helpers/subagent-lifecycle.ts";
import { EventBox } from "./helpers/waits.ts";
import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const PI_BIN = process.env.PI_BIN ?? "pi";

/** How the extension set is built: a real tree reached through a symlink, or a
 *  real directory. */
type Spelling = "link" | "plain";

/**
 * An arm, named for what it is, not for the shape it produces. The shapes are
 * measured against `extensionsEntry` after the build, so the two statements
 * have to agree: flip `spelling` and the measured shape stops matching, which
 * is what stops a row from quietly driving the control while claiming the
 * field's spelling.
 */
interface Arm {
	/** How `buildTree` puts the tree together. */
	spelling: Spelling;
	/** What the agent dir's `extensions` entry must be once it has. */
	extensionsEntry: "symlink" | "directory";
}

const ARMS = {
	/** The field's install: one real extension tree, reached through a symlinked
	 *  `extensions` entry whose target sits outside the agent dir. */
	field: { spelling: "link", extensionsEntry: "symlink" },
	/** The control: the same files at `<agentDir>/extensions`, no symlink. */
	control: { spelling: "plain", extensionsEntry: "directory" },
} as const satisfies Record<string, Arm>;

type ArmName = keyof typeof ARMS;

/** What the harness injects into a subagent session; the chain stamps its own. */
let restoreEnv: () => void;

beforeAll(() => {
	restoreEnv = scrubSubagentEnv();
});

afterAll(() => {
	restoreEnv();
});

/** Teardowns of chains still running. A row that times out never reaches its own teardown, so this reaps it. */
const live = new Set<() => Promise<void>>();

/** Tears down every chain still in `live`: the `afterEach` hook. */
async function reapLive(): Promise<void> {
	for (const teardown of [...live]) await teardown();
}

afterEach(reapLive);

interface ChainResult {
	/** The mid ran the turn its wake-up produces. */
	midWoke: boolean;
	/** The subject ran the turn its wake-up produces. */
	subjectWoke: boolean;
	/** Model calls the subject made: dispatch, `wait`, and one per wake-up. */
	subjectCalls: number;
	/** Every user-role message the subject ended a turn on, in order — the
	 *  wake-up steer arrives here. */
	delivered: string[];
	elapsedMs: number;
	stderr: string;
}

interface FauxCall {
	depth: string;
	call: number;
	text: string;
}

/** One entry per model call across every process in the chain (`PI_FAUX_LOG`).
 *  Per-depth call counts are the only place a child's turns are visible: the
 *  subject's stdout carries its own turns, the mid's carry only the close
 *  handler's footer. */
function readFauxLog(path: string): FauxCall[] {
	let text = "";
	try { text = readFileSync(path, "utf8"); } catch { return []; }
	const calls: FauxCall[] = [];
	for (const line of text.split("\n")) {
		const match = /^depth=(\S+) call=(\d+) repeat=\S+ model=\S+ (\{.*\})$/.exec(line.trim());
		if (!match) continue;
		calls.push({ depth: match[1], call: Number(match[2]), text: match[3] });
	}
	return calls;
}

/** Every `/tmp/pi-subagent-*` meta file, so a run's leftovers can be named. */
function metaFiles(): Set<string> {
	try {
		return new Set(readdirSync("/tmp").filter((name) => name.startsWith("pi-subagent-") && name.endsWith(".meta.json")));
	} catch {
		return new Set();
	}
}

/** Sid from `/tmp/pi-subagent-<sid>.meta.json`. */
const sidOf = (metaName: string) => metaName.slice("pi-subagent-".length, -".meta.json".length);

/**
 * Sids of the metas a chain under `root` wrote: the registry is the host's shared `/tmp` (its writer takes no
 * override), so a chain removes only metas whose session ran in its own tree, never a live worker's or another row's.
 */
function chainSids(root: string): string[] {
	const sids: string[] = [];
	for (const name of metaFiles()) {
		let cwd: unknown;
		try { cwd = JSON.parse(readFileSync(join("/tmp", name), "utf8")).cwd; } catch { continue; /* removed or mid-write: not ours to judge */ }
		if (typeof cwd === "string" && (cwd === root || cwd.startsWith(root + "/"))) sids.push(sidOf(name));
	}
	return sids;
}

/** Live pids in process group `pgid`. */
function groupPids(pgid: number): number[] {
	return execFileSync("ps", ["-e", "-o", "pid=,pgid="], { encoding: "utf8", env: childEnv() })
		.split("\n")
		.map((line) => line.trim().split(/\s+/).map(Number))
		.filter(([pid, group]) => group === pgid && pid !== undefined)
		.map(([pid]) => pid!);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The extension set, staged into a real directory: the checkout's
 *  subagent-async + lib, the scripted provider, and the module tree they import
 *  from. */
function stageExtensions(dir: string): void {
	mkdirSync(dir, { recursive: true });
	cpSync(join(REPO, "extensions/subagent-async"), join(dir, "subagent-async"), { recursive: true });
	cpSync(join(REPO, "extensions/lib"), join(dir, "lib"), { recursive: true });
	cpSync(join(import.meta.dir, "helpers/faux-provider.ts"), join(dir, "faux-provider.ts"));
	// `typebox` and the `@earendil-works/*` sources resolve from the checkout's
	// modules; the extension files themselves are copies, because a linked
	// extension resolves its own relative imports against the link's path.
	symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"));
}

/**
 * Build one arm's temp tree: a staged extension set, two agent fixtures, and an
 * agent dir that reaches the set the arm's way.
 */
function buildTree(armName: ArmName): { root: string; agentDir: string; cwd: string; fauxLog: string } {
	const spelling = ARMS[armName].spelling;
	// Realpath'd: the arms must differ by this file's symlink alone.
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-subagent-wake-e2e-")));
	const agentDir = join(root, `${spelling}-agent`);
	const extensionsPath = join(agentDir, "extensions");
	const cwd = join(root, "cwd");
	mkdirSync(cwd, { recursive: true });
	mkdirSync(join(agentDir, "agents"), { recursive: true });

	// Everything below can throw on a bad arm, and the caller only ever sees the
	// root on success — so a failure removes what it made instead of leaving the
	// tree, and its `node_modules` symlink, behind in $TMPDIR.
	try {
		switch (spelling) {
			case "link": {
				// The field's install: one real extension tree, reached through a
				// symlinked `extensions` entry whose target sits outside the agent dir.
				const stage = join(root, "stage", "extensions");
				stageExtensions(stage);
				symlinkSync(stage, extensionsPath);
				break;
			}
			case "plain":
				stageExtensions(extensionsPath);
				break;
			default: {
				// An arm that names no shape must not fall into either one. No
				// typecheck runs over these files, so this arm is the only guard
				// against a misspelled `spelling` quietly choosing the control.
				const unknown: never = spelling;
				throw new Error(`unknown spelling: ${String(unknown)}`);
			}
		}

		for (const name of ["probe-mid", "probe-leaf"]) {
			writeFileSync(
				join(agentDir, "agents", `${name}.md`),
				["---", `name: ${name}`, "description: e2e wait-wake fixture", "model: faux/faux-1", "---", "", "Follow the task exactly.", ""].join("\n"),
			);
		}

		assertArmShape(ARMS[armName], extensionsPath);
	} catch (err) {
		rmSync(root, { recursive: true, force: true });
		throw err;
	}

	const fauxLog = join(root, "faux.log");
	writeFileSync(fauxLog, "");
	return { root, agentDir, cwd, fauxLog };
}

/**
 * Measure the tree `buildTree` just built and compare it with the shape the arm
 * declares. The two statements are independent — `spelling` builds, this checks
 * — so a row cannot drive the control while its arm claims the field's
 * spelling. Throws rather than asserting, so `buildTree` can clean up.
 */
function assertArmShape(arm: Arm, extensionsPath: string): void {
	const why = `extensions entry ${extensionsPath}`;
	const entry = join(extensionsPath, "subagent-async/index.ts");
	if (!existsSync(entry)) throw new Error(`the extension set is missing: ${why}`);
	const measured = lstatSync(extensionsPath).isSymbolicLink() ? "symlink" : "directory";
	if (measured !== arm.extensionsEntry) {
		throw new Error(`arm declares a ${arm.extensionsEntry} entry, the tree has a ${measured} one: ${why}`);
	}
	if (measured === "symlink" && realpathSync(extensionsPath) === extensionsPath) {
		throw new Error(`the symlink resolves to itself: ${why}`);
	}
	if (measured === "directory" && realpathSync(extensionsPath) !== extensionsPath) {
		throw new Error(`the control's path is not its own realpath: ${why}`);
	}
}

/**
 * Run the nested chain with `agentDir` spelled as given. The watch ends on the
 * subject's wake or the outer pi's exit, so a slow machine costs a longer run
 * and not a flipped verdict.
 */
interface ChainOptions {
	arm: ArmName;
	/** The subject's `wait` argument; omitted means the no-timer form. */
	waitSeconds?: number;
	/** How long to keep watching after the subject woke, to catch a timer that
	 *  was never cancelled firing late. */
	tailMs?: number;
	/** The outer pi binary; a missing one pins the failed-launch path. */
	bin?: string;
}

type ChainEvent = "dispatched" | "subject-woke" | "exited";

interface Chain {
	child: ReturnType<typeof spawn>;
	events: EventBox<ChainEvent>;
	fauxLog: string;
	root: string;
	delivered: string[];
	stderr: string[];
	/** Kills the chain's process group, waits for the outer pi's exit, and removes what the chain wrote. */
	teardown: () => Promise<void>;
}

/** Starts the chain. Its teardown is registered in `live` until it runs. */
function startChain(opts: ChainOptions): Chain {
	const { arm, waitSeconds } = opts;
	const { root, agentDir, cwd, fauxLog } = buildTree(arm);

	const overrides: Record<string, string> = {
		PI_FAUX_LOG: fauxLog,
		PI_FAUX_SCRIPT_DEPTH_0: JSON.stringify([
			{ call: "subagent", args: { agent: "probe-mid", task: "delegate once", isolate: false, review_policy: "skip" } },
			{ call: "wait", args: waitSeconds === undefined ? {} : { seconds: waitSeconds } },
			{ text: "SUBJECT-WOKE" },
		]),
		PI_FAUX_SCRIPT_DEPTH_1: JSON.stringify([
			{ call: "subagent", args: { agent: "probe-leaf", task: "answer", isolate: false, review_policy: "skip" } },
			{ call: "wait", args: {} },
			{ text: "MID-WOKE" },
		]),
		PI_FAUX_SCRIPT_DEPTH_2: JSON.stringify([{ text: "leaf done" }]),
		PI_CODING_AGENT_DIR: agentDir,
		PI_SUBAGENT_ALLOWLIST: "probe-mid,probe-leaf",
		PI_OFFLINE: "1",
	};
	// A real pi session id is a UUID; piPeerName refuses any other id for an unnamed seat (seatWoOf, spend-attribution.ts).
	const args = ["--mode", "rpc", "--model", "faux/faux-1", "--session-id", randomUUID(), "--tools", "subagent,wait,subagent_status"];
	// `detached`: own process group, so the chain's grandchildren — in no other
	// group we can reach — die with it, and a leaked `pi` per arm does not
	// follow the suite around.
	const child = spawn(opts.bin ?? PI_BIN, args, { env: childEnv(overrides), cwd, stdio: ["pipe", "pipe", "pipe"], detached: true });

	const stderr: string[] = [];
	child.stderr!.on("data", (chunk: Buffer) => {
		stderr.push(chunk.toString());
		if (stderr.length > 200) stderr.shift();
	});

	const delivered: string[] = [];
	// The subject's final turn, or the outer pi's exit, ends the watch. The row's budget bounds a chain that never
	// wakes (#105: an internal wall deadline failed slow but correct chains under load); `live` reaps it then.
	const events = new EventBox<ChainEvent>();
	// `close`, not `exit`: a launch that fails emits `error` then `close`, never `exit`.
	let closed = false;
	child.once("close", () => {
		closed = true;
		events.add("exited");
	});
	child.on("error", (err) => stderr.push(`spawn: ${err.message}\n`));
	let stream = "";
	child.stdout!.on("data", (chunk: Buffer) => {
		stream += chunk.toString();
		let newline: number;
		while ((newline = stream.indexOf("\n")) >= 0) {
			const line = stream.slice(0, newline);
			stream = stream.slice(newline + 1);
			if (!line.trim()) continue;
			let event: any;
			try { event = JSON.parse(line); } catch { continue; }
			if (event.type !== "message_end") continue;
			const text = Array.isArray(event.message?.content)
				? event.message.content.filter((part: any) => part?.type === "text").map((part: any) => part.text).join("\n")
				: String(event.message?.content ?? "");
			if (event.message?.role === "user") delivered.push(text);
			else if (event.message?.role === "toolResult" && event.message?.toolName === "subagent") events.add("dispatched");
			else if (event.message?.role === "assistant" && text.includes("SUBJECT-WOKE")) events.add("subject-woke");
		}
	});

	// After `spawn`: a failed launch has no process to write to.
	child.once("spawn", () => child.stdin!.write(JSON.stringify({ id: "p1", type: "prompt", message: "dispatch then wait" }) + "\n"));

	const teardown = async (): Promise<void> => {
		live.delete(teardown);
		// `child.killed` only says a signal was sent; `close` says the outer pi is gone. A failed launch has no pid.
		if (child.pid !== undefined) try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
		if (!closed) await events.next((e) => e === "exited");
		for (const sid of chainSids(root)) removeSpawnArtifacts(sid);
		rmSync(root, { recursive: true, force: true });
	};
	live.add(teardown);
	return { child, events, fauxLog, root, delivered, stderr, teardown };
}

async function runChain(opts: ChainOptions): Promise<ChainResult> {
	const { tailMs = 0 } = opts;
	const started = Date.now();
	const { events, fauxLog, delivered, stderr, teardown } = startChain(opts);
	await events.next((e) => e !== "dispatched");
	const woke = () => {
		const calls = readFauxLog(fauxLog);
		return {
			midWoke: calls.some((c) => c.depth === "1" && c.text.includes("MID-WOKE")),
			subjectWoke: calls.some((c) => c.depth === "0" && c.text.includes("SUBJECT-WOKE")),
		};
	};
	const elapsedMs = Date.now() - started;
	const { midWoke, subjectWoke } = woke();
	const subjectCalls = readFauxLog(fauxLog).filter((c) => c.depth === "0").length;

	// Keep watching past the wake-up: a `wait(seconds)` timer that the close
	// handler failed to cancel fires its own steer on top of the completion.
	if (tailMs > 0) await wait(tailMs);

	await teardown();

	return { midWoke, subjectWoke, subjectCalls, delivered, elapsedMs, stderr: stderr.join("").slice(-800) };
}

describe("a parked wait wakes when its child completes", () => {
	it("1: nested parks wake at both levels, with the extension loaded through a symlinked `extensions` entry", async () => {
		const result = await runChain({ arm: "field" });
		const why = `after ${result.elapsedMs}ms\n${result.stderr}`;
		expect(result.midWoke, `the mid's wait never woke — its child's completion was dropped. ${why}`).toBe(true);
		expect(result.subjectWoke, `the subject's wait never woke. ${why}`).toBe(true);
	}, 90_000);

	it("2: control — the same shape with a plain `extensions` directory wakes at both levels", async () => {
		const result = await runChain({ arm: "control" });
		const why = `after ${result.elapsedMs}ms\n${result.stderr}`;
		expect(result.midWoke, `the mid's wait never woke. ${why}`).toBe(true);
		expect(result.subjectWoke, `the subject's wait never woke. ${why}`).toBe(true);
	}, 90_000);

	it("4: a chain stopped before the subject wakes leaves no process of its group", async () => {
		// The `afterEach` reaper's path: a row that times out leaves its chain in `live` before the subject wakes.
		const chain = startChain({ arm: "control" });
		await chain.events.next((e) => e === "dispatched");
		const group = groupPids(chain.child.pid!);
		expect(group.length, `the outer pi and the mid it dispatched: ${group}`).toBeGreaterThanOrEqual(2);
		expect(chainSids(chain.root).length, "the mid's meta names the chain's tree").toBeGreaterThanOrEqual(1);
		// Another session's meta, written while the chain runs, outlives the chain's teardown.
		const foreign = `/tmp/pi-subagent-${randomUUID()}.meta.json`;
		writeFileSync(foreign, JSON.stringify({ cwd: "/nonexistent/other-session" }));
		try {
			await reapLive();
			expect(live.size, "chains left in the reaper's set").toBe(0);
			expect(groupPids(chain.child.pid!), "processes left in the chain's group").toEqual([]);
			expect(chainSids(chain.root), "the chain's metas").toEqual([]);
			expect(existsSync(foreign), "a meta from outside the chain's tree").toBe(true);
		} finally {
			rmSync(foreign, { force: true });
		}
	}, 90_000);

	it("5: a launch that fails is reaped", async () => {
		const chain = startChain({ arm: "control", bin: join(tmpdir(), `no-such-pi-${randomUUID()}`) });
		await chain.events.next((e) => e === "exited");
		expect(chain.stderr.join(""), "the launch error").toContain("spawn: ");
		await reapLive();
		expect(live.size, "chains left in the reaper's set").toBe(0);
		expect(existsSync(chain.root), "the chain's tree").toBe(false);
	}, 90_000);

	it("3: one completion is one delivery", async () => {
		// `wait(30)`: the chain finishes in seconds, so the wake-up can only be the
		// close handler's and a duplicate delivery shows up as a second completion
		// message and a fourth subject turn. Six more seconds of watching catch a
		// *late* second delivery. The timer is long enough that a loaded machine
		// cannot fire it first — if it ever did, `subjectCalls` would read 4 with a
		// `[wait timer]` message in `why`, which is a slow chain, not a cancel
		// failure (the cancel is pinned in `session-lifetime` rows 8-10).
		//
		// What this row does NOT pin is the timer cancel: the close handler drops
		// the finished child from `running` before delivering, so the timer
		// callback's own `running.size === 0` guard skips its steer whether or not
		// the cancel ran. The cancel is pinned in
		// `tests/subagent-session-lifetime.test.ts` rows 8-10 instead — see
		// the acceptance-row note in `docs/investigations/subagent-wake-2026-11.md`.
		const result = await runChain({ arm: "field", waitSeconds: 30, tailMs: 6_000 });
		const why = `delivered:\n${result.delivered.join("\n---\n")}\n${result.stderr}`;

		const completions = result.delivered.filter((m) => m.includes("[Subagent probe-mid finished]"));
		expect(completions.length, `one completion, one delivery. ${why}`).toBe(1);
		// Three model calls: dispatch, `wait`, and the single turn the delivery
		// creates. The fixture's log marks a fourth as a repeat of an exhausted
		// script, which is what a second delivery would be.
		expect(result.subjectCalls, `the subject ran ${result.subjectCalls} turns for one completion. ${why}`).toBe(3);
	}, 120_000);
});
