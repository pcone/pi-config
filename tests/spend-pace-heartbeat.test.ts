/**
 * A held subagent's heartbeat (WO-rate-gate § Spend pace, S3; plan § 5). A held child makes
 * no tool call and streams nothing, so the parent's two watchdogs would fire on it: the
 * 30 minute silence kill (`armSilenceTimer`, decision 015 stage 2) and the 5 minute
 * stalled-turn wake (`bumpStaleWatchdog`, stage 1). The hold's status tick is the child's
 * only signal. These rows drive the real timers through the `subagent` tool against a
 * stand-in child that emits status ticks: one on the hold's key, and, as the control,
 * the same ticks on the pace refresh's key (`spend-pace`), which every session writes every minute.
 *
 * Run: bun test tests/spend-pace-heartbeat.test.ts
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subagentFactory, {
	_testRunning,
	_testSetLiveSessionCtx,
	eventCountsAsActivity,
	metaPath,
	resolveRunningSession,
} from "../extensions/subagent-async/index.ts";
import { HOLD_STATUS_KEY, STATUS_KEY } from "../extensions/lib/spend-pace/config.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { fakeClock } from "./helpers/fake-clock.ts";
import { _testSetClock } from "../extensions/subagent-async/clock.ts";
import { reconcileSleepGuards } from "../extensions/subagent-async/sleep-guard.ts";

type RunningSubagent = NonNullable<ReturnType<typeof resolveRunningSession>>;

/**
 * A live child that answers get_state, then emits a `setStatus` tick under `key` every 25 ms:
 * `ticks` of them (forever by default), then, when `clear` is set, a clear (no statusText).
 */
const tickingStandIn = (key: string, ticks: number = Infinity, clear: boolean = false) => `
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
	for (const line of String(d).split("\\n")) {
		if (!line.trim()) continue;
		let msg;
		try { msg = JSON.parse(line); } catch { continue; }
		if (msg && msg.type === "get_state") {
			process.stdout.write(JSON.stringify({
				type: "response", id: msg.id, success: true,
				data: { sessionId: "standin-held", sessionFile: "/tmp/standin-held.jsonl" },
			}) + "\\n");
			let n = 0;
			const timer = setInterval(() => {
				if (n < ${ticks}) {
					process.stdout.write(JSON.stringify({
						type: "extension_ui_request", id: "u" + n, method: "setStatus",
						statusKey: ${JSON.stringify(key)}, statusText: "held " + n++,
					}) + "\\n");
					return;
				}
				clearInterval(timer);
				if (${clear}) process.stdout.write(JSON.stringify({
					type: "extension_ui_request", id: "clear", method: "setStatus", statusKey: ${JSON.stringify(key)},
				}) + "\\n");
			}, 25);
		}
	}
});
process.stdin.on("end", () => process.exit(0));
setInterval(() => {}, 1 << 30);
`;

/** The silence budget of the rows below. A tick comes every 25 ms; a budget this long rides out a loaded machine. */
const SILENCE_MS = 1_500;
const PROGRESS_MARKER = "[Killed via progress-timeout";

let fixtureRoot: string;
let argv1Before: string | undefined;
let agentDirBefore: string | undefined;
let restoreSubagentEnv: () => void = () => {};

beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = mkdtempSync(join(tmpdir(), "pi-held-heartbeat-"));
	argv1Before = process.argv[1];
	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	writeFileSync(join(agentsDir, "scout-code.md"), "---\nname: scout-code\ndescription: test fixture\n---\n\nReport findings.\n");
	agentDirBefore = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(fixtureRoot, "agent");
});

afterAll(() => {
	restoreSubagentEnv();
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
	if (agentDirBefore === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = agentDirBefore;
	rmSync(fixtureRoot, { recursive: true, force: true });
});

interface Child {
	sid: string;
	rs: RunningSubagent;
	delivered: string[];
	/** The text `subagent_status` returns for this child. */
	status: () => Promise<string>;
}
const children: Child[] = [];

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		if (check()) return true;
		await new Promise((r) => setTimeout(r, 20));
	}
	return check();
}

let standIns = 0;
async function spawnTicking(
	key: string,
	extra: Record<string, unknown>,
	script: { ticks?: number; clear?: boolean } = {},
): Promise<Child> {
	const fakePi = join(fixtureRoot, `stand-in-${standIns++}.mjs`);
	writeFileSync(fakePi, tickingStandIn(key, script.ticks, script.clear) + STANDIN_EPILOGUE);
	process.argv[1] = fakePi;
	const cwd = mkdtempSync(join(tmpdir(), "pi-held-heartbeat-case-"));
	const delivered: string[] = [];
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => delivered.push(text),
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	});
	subagentFactory(pi);
	const ctx: any = {
		cwd,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		getModel: () => undefined,
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-held-heartbeat" },
	};
	_testSetLiveSessionCtx(ctx, pi);
	const res = await tools.get("subagent").execute(
		"tc",
		{ agent: "scout-code", task: "wait", cwd, isolate: false, review_policy: "skip", ...extra },
		undefined,
		undefined,
		ctx,
	);
	const match = /session: (subagent-[0-9a-f-]+)/.exec(res.content[0].text as string);
	if (!match) throw new Error(`spawn did not return a session id:\n${res.content[0].text}`);
	const rs = resolveRunningSession(match[1]!);
	if (!rs) throw new Error(`no in-memory record for ${match[1]}`);
	const child: Child = {
		sid: match[1]!,
		rs,
		delivered,
		status: async () => {
			const r = await tools.get("subagent_status").execute("tc", { session_id: match[1]! }, undefined, undefined, ctx);
			return r.content[0].text as string;
		},
	};
	children.push(child);
	return child;
}

afterEach(async () => {
	_testSetLiveSessionCtx(undefined);
	for (const child of children.splice(0)) {
		const rs = resolveRunningSession(child.sid);
		if (rs) {
			if (rs.staleTimer) clearTimeout(rs.staleTimer);
			if (rs.silenceTimer) clearTimeout(rs.silenceTimer);
			try { rs.proc?.kill("SIGKILL"); } catch { /* already gone */ }
		}
		await waitFor(() => !resolveRunningSession(child.sid), 5000);
		for (const f of [metaPath(child.sid), `/tmp/pi-subagent-${child.sid}.log`, `/tmp/pi-subagent-${child.sid}.sock`]) {
			try { rmSync(f, { force: true }); } catch { /* best-effort */ }
		}
	}
	_testRunning.clear();
	reconcileSleepGuards(); // stops the heartbeat on the clock that started it
	_testSetClock(undefined);
});

describe("the classifier", () => {
	it("a setStatus tick on the hold's key is activity; the refresh's key, another method and other types are not", () => {
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "setStatus", statusKey: HOLD_STATUS_KEY })).toBe(true);
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "setStatus", statusKey: STATUS_KEY })).toBe(false);
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "setStatus", statusKey: "subagent-async" })).toBe(false);
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "notify", statusKey: HOLD_STATUS_KEY })).toBe(false);
		expect(eventCountsAsActivity({ type: "turn_start" })).toBe(false);
		expect(eventCountsAsActivity({ type: "tool_execution_start" })).toBe(true);
	});
});

/** Every `setTimeout` of the stalled-turn window while `fn` runs, with whether each was cleared. */
const STALE_MS = 5 * 60 * 1000;
const staleTimers: { cb: () => void; handle: unknown; cleared: boolean }[] = [];
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
function watchStaleTimers(): void {
	staleTimers.length = 0;
	globalThis.setTimeout = ((cb: () => void, ms?: number, ...args: unknown[]) => {
		const handle = (realSetTimeout as any)(cb, ms, ...args);
		if (ms === STALE_MS) staleTimers.push({ cb, handle, cleared: false });
		return handle;
	}) as typeof setTimeout;
	globalThis.clearTimeout = ((handle: unknown) => {
		const t = staleTimers.find((x) => x.handle === handle);
		if (t) t.cleared = true;
		return (realClearTimeout as any)(handle);
	}) as typeof clearTimeout;
}
function restoreTimers(): void {
	globalThis.setTimeout = realSetTimeout;
	globalThis.clearTimeout = realClearTimeout;
}

/**
 * The silence kill and the guard heartbeat run on a fake clock the row advances, so the
 * 10 s guard window and the budget cost no wall time. Only the child's ticks are real IO.
 */
describe("only a held child's ticks keep the parent's watchdogs quiet", () => {
	let clock: ReturnType<typeof fakeClock>;
	/** Counts the child's tick lines as they reach the parent, so a step advances only after a new one. */
	const countTicks = (child: Child) => {
		const seen = { n: 0 };
		child.rs.proc!.stdout!.on("data", (d: Buffer) => void (seen.n += String(d).split("\n").length - 1));
		return seen;
	};
	/** Start on a clean guard state, on the fake clock. */
	const useFakeClock = () => {
		_testRunning.clear();
		reconcileSleepGuards(); // stops a heartbeat an earlier file left on the real clock
		clock = fakeClock();
		_testSetClock(clock);
	};
	it("an unheld child emitting the pace refresh's status past the silence budget is still killed", async () => {
		useFakeClock();
		const child = await spawnTicking(STATUS_KEY, { silenceTimeoutMs: SILENCE_MS });
		// A new tick arrives before each step; none of them is activity. The kill lands about one guard window (10 s) plus the budget in.
		const ticks = countTicks(child);
		for (let t = 0; t < 30 && !child.rs.killedExplicitly; t++) {
			const before = ticks.n;
			expect(await waitFor(() => ticks.n > before, 5_000)).toBe(true);
			clock.advance(1_000);
		}
		expect(child.rs.killedExplicitly).toBe(true);
		expect(child.rs.killedVia).toBe("progress-timeout");
	}, 30_000);

	it("a held child's ticks stop the silence kill: it outlives the unheld child's kill by a wide margin", async () => {
		useFakeClock();
		const child = await spawnTicking(HOLD_STATUS_KEY, { silenceTimeoutMs: SILENCE_MS });
		// Fifteen fake seconds, past the unheld child's kill; each step waits for a new hold tick.
		for (let t = 0; t < 15; t++) {
			const seen = child.rs.heldStatus;
			expect(await waitFor(() => child.rs.heldStatus !== seen, 5_000)).toBe(true);
			clock.advance(1_000);
		}
		expect(child.rs.killedExplicitly).toBe(false);
		expect(resolveRunningSession(child.sid)).not.toBeNull();
		expect(child.delivered.join("\n")).not.toContain(PROGRESS_MARKER);
		expect(clock.now() - child.rs.lastActivityMs).toBeLessThan(SILENCE_MS);
	}, 30_000);

	it("the stalled-turn notice: an unheld child's wake is not restarted and says stalled; a held child's is restarted each tick", async () => {
		watchStaleTimers();
		try {
			const unheld = await spawnTicking(STATUS_KEY, { silenceTimeoutMs: 0 });
			const before = staleTimers.length;
			const activityAt = unheld.rs.lastActivityMs;
			await new Promise((r) => setTimeout(r, 500));
			expect(unheld.rs.lastActivityMs).toBe(activityAt);
			// No restart: the one window armed at spawn is still the child's, and it was never cleared.
			expect(staleTimers.length).toBe(before);
			expect(staleTimers.at(-1)!.cleared).toBe(false);
			// Its wake, fired after five quiet minutes, calls the child stalled: the refresh status gave it no activity.
			unheld.rs.lastActivityMs = Date.now() - STALE_MS;
			staleTimers.at(-1)!.cb();
			expect(unheld.delivered.join("\n")).toContain("[Subagent stalled]");

			const held = await spawnTicking(HOLD_STATUS_KEY, { silenceTimeoutMs: 0 });
			const first = staleTimers.length;
			expect(await waitFor(() => staleTimers.length >= first + 3, 5_000)).toBe(true);
			// Each tick cleared the window before it and armed another; the latest is live.
			expect(staleTimers.slice(first - 1, -1).every((t) => t.cleared)).toBe(true);
			expect(staleTimers.at(-1)!.cleared).toBe(false);
			expect(held.delivered.join("\n")).not.toContain("[Subagent stalled]");
		} finally {
			restoreTimers();
		}
	}, 30_000);
});

describe("a held child's status and live log say why it waits", () => {
	it("subagent_status shows the held line while held", async () => {
		const child = await spawnTicking(HOLD_STATUS_KEY, { silenceTimeoutMs: 0 });
		expect(await waitFor(() => child.rs.heldStatus !== undefined, 5_000)).toBe(true);
		const status = await child.status();
		expect(status).toContain("Held by spend pace: held ");
		expect(status).toContain("(a pause, not a fault: do not kill; it resumes on its own)");
	}, 15_000);

	it("the held line clears when the hold's clear arrives", async () => {
		const child = await spawnTicking(HOLD_STATUS_KEY, { silenceTimeoutMs: 0 }, { ticks: 5, clear: true });
		expect(await waitFor(() => child.rs.logLines.includes("▶ hold cleared"), 5_000)).toBe(true);
		expect(child.rs.heldStatus).toBeUndefined();
		expect(await child.status()).not.toContain("Held by spend pace");
	}, 15_000);

	it("the live log gets one line when a hold begins and one when it clears, not one per tick", async () => {
		const child = await spawnTicking(HOLD_STATUS_KEY, { silenceTimeoutMs: 0 }, { ticks: 20, clear: true });
		expect(await waitFor(() => child.rs.logLines.includes("▶ hold cleared"), 5_000)).toBe(true);
		const begins = child.rs.logLines.filter((l) => l.startsWith("⏸ held by spend pace: held "));
		expect(begins.length).toBe(1);
		expect(child.rs.logLines.filter((l) => l === "▶ hold cleared").length).toBe(1);
		expect(child.rs.logLines.indexOf(begins[0]!)).toBeLessThan(child.rs.logLines.indexOf("▶ hold cleared"));
	}, 15_000);
});
