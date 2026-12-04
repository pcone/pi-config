/**
 * A held subagent's heartbeat (WO-rate-gate § Spend pace, S3; plan § 5). A held child makes
 * no tool call and streams nothing, so the parent's two watchdogs would fire on it: the
 * 30 minute silence kill (`armSilenceTimer`, decision 015 stage 2) and the 5 minute
 * stalled-turn wake (`bumpStaleWatchdog`, stage 1). The hold's status tick is the child's
 * only signal. These rows drive the real timers through the `subagent` tool against a
 * stand-in child that emits status ticks: one on the spend-pace key, and, as the control,
 * the same ticks on another key.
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
import { STATUS_KEY } from "../extensions/lib/spend-pace/config.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";

type RunningSubagent = NonNullable<ReturnType<typeof resolveRunningSession>>;

/** A live child that answers get_state, then emits a `setStatus` tick under `key` every 25 ms. */
const tickingStandIn = (key: string) => `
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
			setInterval(() => {
				process.stdout.write(JSON.stringify({
					type: "extension_ui_request", id: "u" + n, method: "setStatus",
					statusKey: ${JSON.stringify(key)}, statusText: "held " + n++,
				}) + "\\n");
			}, 25);
		}
	}
});
process.stdin.on("end", () => process.exit(0));
setInterval(() => {}, 1 << 30);
`;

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
async function spawnTicking(key: string, extra: Record<string, unknown>): Promise<Child> {
	const fakePi = join(fixtureRoot, `stand-in-${standIns++}.mjs`);
	writeFileSync(fakePi, tickingStandIn(key) + STANDIN_EPILOGUE);
	process.argv[1] = fakePi;
	const cwd = mkdtempSync(join(tmpdir(), "pi-held-heartbeat-case-"));
	const delivered: string[] = [];
	const tools = new Map<string, any>();
	const pi: any = {
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => delivered.push(text),
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	};
	subagentFactory(pi);
	const ctx: any = {
		cwd,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		getModel: () => undefined,
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-held-heartbeat" },
	};
	_testSetLiveSessionCtx(ctx);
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
	const child: Child = { sid: match[1]!, rs, delivered };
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
});

describe("the classifier", () => {
	it("a setStatus tick on the spend-pace key is activity; another key, another method and other types are not", () => {
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "setStatus", statusKey: STATUS_KEY })).toBe(true);
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "setStatus", statusKey: "subagent-async" })).toBe(false);
		expect(eventCountsAsActivity({ type: "extension_ui_request", method: "notify", statusKey: STATUS_KEY })).toBe(false);
		expect(eventCountsAsActivity({ type: "turn_start" })).toBe(false);
		expect(eventCountsAsActivity({ type: "tool_execution_start" })).toBe(true);
	});
});

describe("a held child's ticks keep the parent's watchdogs quiet", () => {
	it("control: the same ticks on another status key do not stop the silence kill", async () => {
		const child = await spawnTicking("something-else", { silenceTimeoutMs: 150 });
		const killed = await waitFor(() => child.rs.killedExplicitly, 20_000);
		expect(killed).toBe(true);
		expect(child.rs.killedVia).toBe("progress-timeout");
	}, 30_000);

	it("spend-pace ticks stop the silence kill: the child outlives the control's kill by a wide margin", async () => {
		const child = await spawnTicking(STATUS_KEY, { silenceTimeoutMs: 150 });
		// The control above dies within the guard's first heartbeat window (about 10 s); wait past it.
		await new Promise((r) => setTimeout(r, 13_000));
		expect(child.rs.killedExplicitly).toBe(false);
		expect(resolveRunningSession(child.sid)).not.toBeNull();
		expect(child.delivered.join("\n")).not.toContain(PROGRESS_MARKER);
		expect(Date.now() - child.rs.lastActivityMs).toBeLessThan(150);
	}, 30_000);

	it("a spend-pace tick restarts the stalled-turn window; another key's tick does not", async () => {
		const held = await spawnTicking(STATUS_KEY, { silenceTimeoutMs: 0 });
		const heldBefore = held.rs.staleTimer;
		expect(heldBefore).not.toBeNull();
		expect(await waitFor(() => held.rs.staleTimer !== heldBefore, 5_000)).toBe(true);

		const other = await spawnTicking("something-else", { silenceTimeoutMs: 0 });
		const otherBefore = other.rs.staleTimer;
		await new Promise((r) => setTimeout(r, 500));
		expect(other.rs.staleTimer).toBe(otherBefore);
	}, 30_000);
});
