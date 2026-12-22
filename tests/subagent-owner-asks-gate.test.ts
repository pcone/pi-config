/**
 * tfd process-controls R4 (owner, 2026-10-19) through the real `subagent`
 * boundary: a completion report from an agent whose report schema declares
 * `owner_asks` is refused unless the field is present and holds `none` or
 * registry row ids — and the refusal reaches the live reporter as a steer, so
 * the report is never delivered.
 *
 * The child binary is a scripted stand-in with controlled I/O. The test drives
 * it over its RPC stdin and observes it by events, never by polling or timers:
 *   - `{type:"standin_emit", parts}` makes it emit one assistant message_end
 *     whose text parts are `parts`;
 *   - every steer the parent sends it is echoed back as a `standin_received`
 *     line on stdout, which the test queues as an outcome;
 *   - delivery to the parent is the `sendUserMessage` event.
 * Each case's stand-in derives its pi session id from its own cwd, so reviewer
 * trackers never collide across cases.
 *
 * Run: bun test tests/subagent-owner-asks-gate.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import subagentFactory, {
	_testRunning,
	_testSetLiveSessionCtx,
	metaPath,
	reportDeclaresOwnerAsks,
	resolveRunningSession,
} from "../extensions/subagent-async/index.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { testPi } from "./helpers/fake-pi.ts";

type RunningSubagent = NonNullable<ReturnType<typeof resolveRunningSession>>;

/** The stand-in child. Its pi session id is `standin-<its cwd basename>`, so the
 *  tracker the harness reads for it is unique to the case. */
const STANDIN_SOURCE = `
import { appendFileSync } from "node:fs";
import { basename } from "node:path";

const PI_SESSION_ID = "standin-" + basename(process.cwd());

const out = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
const emit = (parts) => {
	out({
		type: "message_end",
		message: {
			role: "assistant",
			content: parts.map((text) => ({ type: "text", text })),
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
		},
	});
};

let pending = "";
const handle = (msg) => {
	if (msg.type === "get_state") {
		out({
			type: "response", id: msg.id, success: true,
			data: { sessionId: PI_SESSION_ID, sessionFile: "/tmp/" + PI_SESSION_ID + ".jsonl" },
		});
	} else if (msg.type === "standin_emit") {
		emit(msg.parts);
	} else if (msg.type === "prompt" && msg.streamingBehavior === "steer") {
		out({ type: "standin_received", message: msg.message });
	}
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
	try { appendFileSync("stdin-echo.txt", d); } catch { /* */ }
	pending += String(d);
	let nl;
	while ((nl = pending.indexOf("\\n")) >= 0) {
		const line = pending.slice(0, nl);
		pending = pending.slice(nl + 1);
		if (!line.trim()) continue;
		let msg;
		try { msg = JSON.parse(line); } catch { continue; }
		handle(msg);
	}
});
process.stdin.on("end", () => process.exit(0));
setInterval(() => {}, 1 << 30);
`;

let fixtureRoot: string;
let argv1Before: string | undefined;
let agentDirBefore: string | undefined;

/** A minimal agent whose report schema declares `owner_asks` (the R4 gate's
 *  trigger is the prompt, so the fixture must carry the field). */
function agentFile(name: string, body: string): string {
	return `---\nname: ${name}\ndescription: test fixture\n---\n\n${body}\n`;
}

// The harness injects PI_SUBAGENT_* into every subagent, and the gate reads them
// (an inherited allowlist refuses the fixture spawns) — so the suite scrubs them
// to be green from inside a subagent, where the reviewers run. Snapshot/unset in
// beforeAll, restore in afterAll (tests/helpers/subagent-env.ts).
let restoreSubagentEnv: () => void = () => {};
beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = mkdtempSync(join(tmpdir(), "pi-owner-asks-"));
	const fakePi = join(fixtureRoot, "stand-in-pi.mjs");
	writeFileSync(fakePi, STANDIN_SOURCE + STANDIN_EPILOGUE);
	argv1Before = process.argv[1];
	process.argv[1] = fakePi;

	// The gate keys on the agent's own prompt, so the fixture agent dir (not the
	// user's) decides whether it is live. `getAgentDir` reads the env each call.
	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	writeFileSync(
		join(agentsDir, "implement.md"),
		agentFile(
			"implement",
			"## Completion report\n\n**status:** complete | blocked | partial\n\n**owner_asks:** none, or `<file>#<id>` row ids\n",
		),
	);
	writeFileSync(join(agentsDir, "scout-code.md"), agentFile("scout-code", "Report findings. No completion schema."));
	// Same report schema, plus the reviewer requirement: exercises the ordering
	// between the reviewer soft-prompt gate and the R4 gate.
	writeFileSync(
		join(agentsDir, "gated-implement.md"),
		`---\nname: gated-implement\ndescription: test fixture\nrequires_parent_reviewers: implementation,tests\n---\n\n` +
			"## Completion report\n\n**status:** complete | blocked | partial\n\n**owner_asks:** none, or `<file>#<id>` row ids\n",
	);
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

/** What the parent did with a case's report, in the order it happened. */
type Outcome = { kind: "delivered"; text: string } | { kind: "steer"; message: string };

class OutcomeQueue {
	private items: Outcome[] = [];
	private waiters: Array<(o: Outcome) => void> = [];
	push(o: Outcome): void {
		const waiter = this.waiters.shift();
		if (waiter) waiter(o);
		else this.items.push(o);
	}
	next(): Promise<Outcome> {
		const o = this.items.shift();
		if (o) return Promise.resolve(o);
		return new Promise((resolve) => this.waiters.push(resolve));
	}
}

function createPiStub(delivered: string[], outcomes: OutcomeQueue) {
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => {
			delivered.push(text);
			outcomes.push({ kind: "delivered", text });
		},
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	});
	return { pi, tools };
}

interface Child {
	sid: string;
	cwd: string;
	trackerKey: string;
	rs: RunningSubagent;
	tools: Map<string, any>;
	ctx: any;
	delivered: string[];
	outcomes: OutcomeQueue;
	/** Send the stand-in an emit instruction: one message_end with these text parts. */
	emit(parts: string[]): void;
}

const children: Child[] = [];

function trackerPath(trackerKey: string): string {
	return `/tmp/pi-subagent-${trackerKey}.reviewers.json`;
}

/** The tracker's timestamps. The gate reads spawn kinds, not times, so a fixed value keeps the fixture off the wall clock. */
const FIXTURE_TIME = 1_700_000_000_000;

function reviewerTracker(kinds: string[]): string {
	return JSON.stringify({
		parentSessionId: "standin",
		updatedAt: FIXTURE_TIME,
		spawns: kinds.map((reviewerKind, i) => ({
			reviewerKind,
			childSessionId: `reviewer-${i}`,
			childAgentName: reviewerKind,
			spawnedAt: FIXTURE_TIME,
		})),
		reviewRounds: 1,
		reviewCapReached: false,
	});
}

/** Spawn a case. `report` is one text part, or the parts of one message_end.
 *  `trackerKinds` writes the reviewer tracker the child's harness would write,
 *  before the spawn, so the gate reads it on the first final message. */
async function spawnWithReport(
	report: string | string[],
	extra: Record<string, unknown> = {},
	trackerKinds?: string[],
): Promise<Child> {
	const cwd = mkdtempSync(join(tmpdir(), "pi-owner-asks-case-"));
	const trackerKey = `standin-${basename(cwd)}`;
	if (trackerKinds) writeFileSync(trackerPath(trackerKey), reviewerTracker(trackerKinds));

	const delivered: string[] = [];
	const outcomes = new OutcomeQueue();
	const { pi, tools } = createPiStub(delivered, outcomes);
	subagentFactory(pi);
	const ctx: any = {
		cwd,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		model: ({ provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" }),
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-owner-asks" },
	};
	_testSetLiveSessionCtx(ctx, pi);

	const res = await tools
		.get("subagent")
		.execute(
			"tc",
			{ agent: "implement", task: "Reply with: ok", cwd, isolate: false, review_policy: "skip", ...extra },
			undefined,
			undefined,
			ctx,
		);
	const text = res.content[0].text as string;
	const match = /session: (subagent-[0-9a-f-]+)/.exec(text);
	if (!match) throw new Error(`spawn did not return a session id:\n${text}`);
	const sid = match[1];
	const rs = resolveRunningSession(sid);
	if (!rs) throw new Error(`no in-memory record for ${sid}`);

	const emit = (parts: string[]) => {
		rs.stdin?.write(JSON.stringify({ type: "standin_emit", parts }) + "\n");
	};
	const child: Child = { sid, cwd, trackerKey, rs, tools, ctx, delivered, outcomes, emit };

	// The stand-in's marker lines are the only stdout events the test reads; the
	// parent reads the same stream for its own events and ignores these.
	let stdoutBuffer = "";
	rs.proc?.stdout?.on("data", (data: Buffer) => {
		stdoutBuffer += data.toString();
		const lines = stdoutBuffer.split("\n");
		stdoutBuffer = lines.pop() || "";
		for (const line of lines) {
			if (!line.includes('"standin_received"')) continue;
			const event = JSON.parse(line);
			outcomes.push({ kind: "steer", message: event.message });
		}
	});

	children.push(child);
	emit(typeof report === "string" ? [report] : report);
	return child;
}

/** The parent's next decision for a case: a steer or the delivery. Fails on any
 *  other outcome, so a row names the decision it expects. */
async function nextSteer(child: Child, prefix: string): Promise<string> {
	const o = await child.outcomes.next();
	if (o.kind !== "steer" || !o.message.includes(prefix)) {
		throw new Error(`expected a steer containing ${prefix}, got ${JSON.stringify(o)}`);
	}
	return o.message;
}

async function nextDelivery(child: Child): Promise<string> {
	const o = await child.outcomes.next();
	if (o.kind !== "delivered") throw new Error(`expected delivery, got ${JSON.stringify(o)}`);
	return o.text;
}

function stdinEcho(child: Child): string {
	try {
		return readFileSync(join(child.cwd, "stdin-echo.txt"), "utf8");
	} catch {
		return "";
	}
}

/** Resolves when the child process has exited (or already has). */
function processExited(rs: RunningSubagent | undefined): Promise<void> {
	const proc = rs?.proc;
	if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
	return new Promise((resolve) => proc.once("close", () => resolve()));
}

/** Bun's default hook timeout. */
const HOOK_BUDGET_MS = 5_000;
/** An afterEach at or past this logs its step timings, so they precede bun's timeout at the budget. Logging, not failing: a slow hook that finishes is not a failure (#38). */
const HOOK_ALARM_MS = 4_000;

afterEach(async () => {
	const hookStart = Date.now();
	const steps: string[] = [];
	const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
		const t0 = Date.now();
		try {
			return await fn();
		} finally {
			steps.push(`${name} ${Date.now() - t0}`);
		}
	};
	try {
		await timed("setLiveSessionCtx", async () => _testSetLiveSessionCtx(undefined));
		for (const [i, child] of children.splice(0).entries()) {
			const rs = await timed(`resolve[${i}]`, async () => resolveRunningSession(child.sid));
			await timed(`subagent_kill[${i}]`, async () => {
				try {
					await child.tools
						.get("subagent_kill")
						.execute("tk", { session_id: child.sid }, undefined, undefined, child.ctx);
				} catch { /* best-effort */ }
			});
			await timed(`kill_proc[${i}]`, async () => {
				if (rs) {
					if (rs.staleTimer) clearTimeout(rs.staleTimer);
					if (rs.silenceTimer) clearTimeout(rs.silenceTimer);
					try { rs.proc?.kill("SIGKILL"); } catch { /* already gone */ }
				}
			});
			await timed(`processExited[${i}]`, () => processExited(rs));
			await timed(`unlink[${i}]`, async () => {
				for (const f of [
					metaPath(child.sid),
					`/tmp/pi-subagent-${child.sid}.log`,
					`/tmp/pi-subagent-${child.sid}.sock`,
					trackerPath(child.trackerKey),
				]) {
					try { if (existsSync(f)) unlinkSync(f); } catch { /* best-effort */ }
				}
			});
			await timed(`rm_cwd[${i}]`, async () => rmSync(child.cwd, { recursive: true, force: true }));
		}
		await timed("runningClear", async () => _testRunning.clear());
	} catch (e) {
		throw new Error(`afterEach threw: ${(e as Error).message}\nstep ms: ${steps.join(", ")}`, { cause: e });
	}
	const total = Date.now() - hookStart;
	if (total >= HOOK_ALARM_MS) {
		console.error(`afterEach took ${total} ms of a ${HOOK_BUDGET_MS} ms budget\nstep ms: ${steps.join(", ")}`);
	}
});

const CONFORMING_TAIL = "\n\n**files_modified:** none\n\n**tests:** none\n";

describe("owner_asks is accepted when well-formed", () => {
	it("accepts `none` and delivers the report", async () => {
		const child = await spawnWithReport(`**status:** complete\n\n**owner_asks:** none\n${CONFORMING_TAIL}`);

		const delivered = await nextDelivery(child);
		expect(delivered).toContain("**status:** complete");
		expect(delivered).not.toContain("owner-asks");
	}, 20_000);

	it("accepts a single well-formed row id (the owner-asks key shape)", async () => {
		const child = await spawnWithReport(
			`**status:** complete\n\n**owner_asks:** emitir-transport.md#E2\n${CONFORMING_TAIL}`,
		);

		await nextDelivery(child);
	});

	it("accepts a multi-ask report (comma-separated and space-separated ids)", async () => {
		for (const value of [
			"docs/reviews/process-controls.md#R3, emitir-transport.md#E2",
			"emitir-transport.md#E2 array-conversion.md#A1a",
		]) {
			const child = await spawnWithReport(`**status:** complete\n\n**owner_asks:** ${value}\n${CONFORMING_TAIL}`);
			await nextDelivery(child);
		}
	}, 30_000);

	it("accepts ids wrapped in markdown emphasis (the schema's own bold spelling)", async () => {
		const child = await spawnWithReport(
			`**status:** complete\n\n**owner_asks:** **emitir-transport.md#E2** \`array-conversion.md#A1a\`.\n${CONFORMING_TAIL}`,
		);

		const delivered = await nextDelivery(child);
		expect(delivered).not.toContain("owner-asks");
	}, 20_000);

	it("leaves agents whose schema does not declare owner_asks ungated", async () => {
		const child = await spawnWithReport("Findings: nothing to report.", { agent: "scout-code" });

		const delivered = await nextDelivery(child);
		expect(delivered).not.toContain("[owner-asks]");
	}, 20_000);

	// Characterizes the owner-asks text projection at the RPC boundary with the
	// reviewer gate off (`implement` has no required reviewers): parts join with
	// "\n", so a split at a line break is the same report, and a split inside a
	// token is not.
	it("joins split text parts with a newline before the owner-asks check", async () => {
		// The join supplies the only line break: part 2 starts with no newline.
		const child = await spawnWithReport([
			"**status:** complete\n\n**owner_asks:** none",
			"**files_modified:** none\n\n**tests:** none\n",
		]);

		const delivered = await nextDelivery(child);
		expect(delivered).toContain("**owner_asks:** none\n**files_modified:** none");
	}, 20_000);

	it("refuses a split inside the `none` token (the join does not restore it)", async () => {
		const child = await spawnWithReport(["**status:** complete\n\n**owner_asks:** no", `ne\n${CONFORMING_TAIL}`]);

		expect(await nextSteer(child, "[owner-asks]")).toContain("[owner-asks]");
		expect(child.delivered).toEqual([]);
	}, 20_000);
});

describe("a non-conforming report is refused and never delivered", () => {
	it("refuses free text in the ask and steers the reporter to reissue", async () => {
		const child = await spawnWithReport(
			`**status:** blocked\n\n**owner_asks:** should we merge the transport branch?\n${CONFORMING_TAIL}`,
		);

		await nextSteer(child, "[owner-asks]");
		const echo = stdinEcho(child);
		expect(echo).toContain("[owner-asks]");
		expect(echo).toContain("Report refused");
		expect(echo).toContain("owner_asks");
		expect(echo).toContain("free text");
		expect(echo).toContain("should we merge the transport branch?");

		// Not delivered: the child is still tracked, not done.
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
		expect(resolveRunningSession(child.sid)).toBeDefined();
	}, 20_000);

	it("refuses a report with no owner_asks line at all", async () => {
		const child = await spawnWithReport(`**status:** complete\n\n**files_modified:** none\n`);

		await nextSteer(child, "[owner-asks]");
		expect(stdinEcho(child)).toContain("line missing");
		expect(child.delivered).toEqual([]);
	}, 20_000);

	it("refuses an empty owner_asks value", async () => {
		const child = await spawnWithReport(`**status:** complete\n\n**owner_asks:**\n${CONFORMING_TAIL}`);

		await nextSteer(child, "[owner-asks]");
		expect(stdinEcho(child)).toContain("empty");
		expect(child.delivered).toEqual([]);
	}, 20_000);

	it("refuses `none` mixed with row ids", async () => {
		const child = await spawnWithReport(
			`**status:** complete\n\n**owner_asks:** none, emitir-transport.md#E2\n${CONFORMING_TAIL}`,
		);

		await nextSteer(child, "[owner-asks]");
		expect(stdinEcho(child)).toContain("mixes");
		expect(child.delivered).toEqual([]);
	}, 20_000);

	it("a conforming reissue after a refusal is delivered", async () => {
		const child = await spawnWithReport(`**status:** complete\n\n**owner_asks:** tell the owner\n${CONFORMING_TAIL}`);
		await nextSteer(child, "[owner-asks]");
		expect(child.delivered).toEqual([]);

		// The reporter reissues with the ask registered as a row.
		child.emit([`**status:** complete\n\n**owner_asks:** emitir-transport.md#E2\n${CONFORMING_TAIL}`]);

		await nextDelivery(child);
	}, 25_000);
});

describe("under the reviewer flow (requires_parent_reviewers)", () => {
	it("a refused report is neither delivered nor counted, and a conforming reissue is", async () => {
		const freeText = `**status:** complete\n\n**owner_asks:** should we merge the transport branch?\n${CONFORMING_TAIL}`;
		const child = await spawnWithReport(freeText, { agent: "gated-implement", review_policy: "required" });

		// 1. The reviewer gate is live (the child answered get_state, so the
		//    harness can read its tracker) and fires first: still no delivery.
		await nextSteer(child, "[review-gate]");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);

		// The child runs both reviewers (the tracker is what the gate reads).
		writeFileSync(trackerPath(child.trackerKey), reviewerTracker(["implementation", "tests"]));

		// 2. Reviewers satisfied → the R4 gate reaches the same report and
		//    refuses it. Refused is not delivered, and not countable as such.
		child.emit([`${freeText}\n`]);
		await nextSteer(child, "[owner-asks] Report refused");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);

		// 3. The conforming reissue passes both gates and is delivered.
		child.emit([`**status:** complete\n\n**owner_asks:** emitir-transport.md#E2\n${CONFORMING_TAIL}\n`]);
		const delivered = await nextDelivery(child);
		expect(delivered).toContain("emitir-transport.md#E2");
	}, 40_000);

	it("a plan-review spawn does not satisfy an implementation requirement", async () => {
		// WO-2026-074 Q-074-a: a `reviewer_kind: plan` spawn records itself in the
		// tracker like any other reviewer kind (`index.ts:4006`), and the gate compares
		// tokens exactly (`index.ts:2374`) — so a plan entry leaves both post-
		// implementation requirements missing. The tracker is written before the spawn.
		const child = await spawnWithReport(
			`**status:** complete\n\n**owner_asks:** none\n${CONFORMING_TAIL}`,
			{ agent: "gated-implement", review_policy: "required" },
			["plan"],
		);

		const steer = await nextSteer(child, "[review-gate]");
		expect(steer).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 40_000);
});

// WO-2026-117 (#92): a stop report is a finished state, so the reviewer gate
// does not prompt for reviewers. Ported from 791f8cc, 9aa522f and the order's case table.
describe("a stop report under the reviewer flow (WO-2026-117)", () => {
	const REFACTOR_FIRST = "**REFACTOR FIRST:** required before code; no implementation to review.";
	const stopReport = (statusEvidence: string) =>
		`**Completion Report**\n\n${statusEvidence}\n\n**owner_asks:** none\n\n${REFACTOR_FIRST}`;

	// 791f8cc: partial, then blocked, each its own run.
	for (const status of ["partial", "blocked"]) {
		it(`a ${status} stop report before reviewers is delivered without the review-gate prompt`, async () => {
			const child = await spawnWithReport(stopReport(`**status:** ${status}`), {
				agent: "gated-implement",
				review_policy: "required",
			});

			const delivered = await nextDelivery(child);
			expect(stdinEcho(child)).not.toContain("[review-gate]");
			expect(delivered).toContain(`**status:** ${status}`);
			expect(delivered).toContain("REFACTOR FIRST");
		}, 20_000);
	}

	// 9aa522f: a replacement implementer; its reviewers are recorded under the
	// original parent, so its own tracker is absent. The tracker is inert setup.
	it("a replacement implementer whose reviewers live under the original parent is not re-prompted", async () => {
		const originalKey = `original-parent-${Math.random().toString(16).slice(2)}`;
		const originalTracker = `/tmp/pi-subagent-${originalKey}.reviewers.json`;
		writeFileSync(originalTracker, JSON.stringify({
			parentSessionId: originalKey,
			updatedAt: FIXTURE_TIME,
			spawns: [
				{ reviewerKind: "implementation", childSessionId: "reviewer-code", childAgentName: "review-code", spawnedAt: FIXTURE_TIME },
				{ reviewerKind: "tests", childSessionId: "reviewer-tests", childAgentName: "review-tests", spawnedAt: FIXTURE_TIME },
			],
			reviewRounds: 2,
			reviewCapReached: false,
		}, null, 2));
		try {
			const stop = `**Completion Report**\n\n**status:** blocked — review exhausted (round 3 of 3)\n\n**owner_asks:** none\n\n**notes_for_orchestrator:** review loop did not converge; both original reviewers resumed and rejected.`;
			const child = await spawnWithReport(stop, { agent: "gated-implement", review_policy: "required" });

			const delivered = await nextDelivery(child);
			expect(stdinEcho(child)).not.toContain("[review-gate]");
			expect(delivered).toContain("**status:** blocked — review exhausted (round 3 of 3)");
		} finally {
			try { unlinkSync(originalTracker); } catch { /* best-effort */ }
		}
	}, 20_000);

	// Premise control: the same blocked report from an ungated agent is delivered.
	it("a blocked stop report from an agent without required reviewers is delivered", async () => {
		const child = await spawnWithReport(stopReport("**status:** blocked"), { review_policy: "skip" });

		const delivered = await nextDelivery(child);
		expect(stdinEcho(child)).not.toContain("[review-gate]");
		expect(delivered).toContain("**status:** blocked");
	}, 20_000);

	it("a complete report with no reviewer entries is steered to the review gate and not delivered", async () => {
		const child = await spawnWithReport(stopReport("**status:** complete"), {
			agent: "gated-implement",
			review_policy: "required",
		});

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 20_000);

	it("a complete stop-shaped report with only a plan reviewer keeps the review-gate steer", async () => {
		const child = await spawnWithReport(
			stopReport("**status:** complete"),
			{ agent: "gated-implement", review_policy: "required" },
			["plan"],
		);

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 20_000);

	// The stop must be under the top-level heading and before the status line.
	it("a valid blocked status with no Completion Report heading keeps the review-gate steer", async () => {
		const child = await spawnWithReport(`**status:** blocked\n\n**owner_asks:** none\n\n${REFACTOR_FIRST}`, {
			agent: "gated-implement",
			review_policy: "required",
		});

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
	}, 20_000);

	it("a valid blocked status before the Completion Report heading keeps the review-gate steer", async () => {
		const child = await spawnWithReport(`**status:** blocked\n\n**Completion Report**\n\n**owner_asks:** none\n\n${REFACTOR_FIRST}`, {
			agent: "gated-implement",
			review_policy: "required",
		});

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
	}, 20_000);

	// CommonMark: a closing fence uses the opening fence's character, at least as
	// long, and fence lines and field lines may be indented up to three spaces.
	// Each probe is not a stop, so it keeps the review-gate steer.
	const statusProbes: Array<[string, string]> = [
		["a status inside a four-backtick fence with an inner three-backtick line", "````\n```\n**status:** partial\n````"],
		["a status after a backtick fence closed by a tilde line", "```\n~~~\n**status:** partial"],
		["a status inside a fence indented two spaces", "  ```\n**status:** partial\n  ```"],
		["a second top-level status indented two spaces", "**status:** partial\n  **status:** complete"],
	];
	for (const [label, evidence] of statusProbes) {
		it(`${label} keeps the review-gate steer`, async () => {
			const child = await spawnWithReport(stopReport(evidence), {
				agent: "gated-implement",
				review_policy: "required",
			});

			expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
			expect(child.delivered).toEqual([]);
			expect(child.rs.isDone).toBe(false);
		}, 20_000);
	}

	it("a status indented three spaces is a top-level field and is delivered", async () => {
		const child = await spawnWithReport(stopReport("   **status:** blocked"), {
			agent: "gated-implement",
			review_policy: "required",
		});

		const delivered = await nextDelivery(child);
		expect(delivered).toContain("**status:** blocked");
	}, 20_000);

	// The fence closer ends in CR. Line endings are normalized at the reader's entry,
	// so the closer closes the fence and the second status is a second top-level field.
	it("a CRLF report whose fence closer ends in CR keeps the review-gate steer", async () => {
		const child = await spawnWithReport(
			"**Completion Report**\r\n\r\n**status:** partial\r\n```\r\nx\r\n```\r\n**status:** complete\r\n",
			{ agent: "gated-implement", review_policy: "required" },
		);

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 20_000);

	// A fence closer carries nothing after its backticks, so "``` x" is content.
	it("a fence line with text after its backticks does not close the fence", async () => {
		const child = await spawnWithReport(
			"**Completion Report**\n\n```\n``` x\n**status:** partial\n```\n\n**owner_asks:** none\n\n" + REFACTOR_FIRST,
			{ agent: "gated-implement", review_policy: "required" },
		);

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 20_000);

	// Status evidence that does not declare a stop: each row varies only the status
	// lines, and each keeps the missing-reviewer steer and no delivery.
	const nonStatusEvidence: Array<[string, string]> = [
		["missing", ""],
		["empty", "**status:**"],
		["unknown", "**status:** done"],
		["non-token prefix", "**status:** blockedness"],
		["duplicate", "**status:** partial\n\n**status:** blocked"],
		["conflicting", "**status:** partial\n\n**status:** complete"],
		["quoted", "> **status:** partial"],
		["fenced", "```\n**status:** partial\n```"],
	];
	for (const [label, evidence] of nonStatusEvidence) {
		it(`a report whose status is ${label} keeps the review-gate steer`, async () => {
			const child = await spawnWithReport(stopReport(evidence), {
				agent: "gated-implement",
				review_policy: "required",
			});

			expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
			expect(child.delivered).toEqual([]);
			expect(child.rs.isDone).toBe(false);
		}, 20_000);
	}

	it("a valid stop with free-text owner_asks is refused by owner-asks alone, then the reissue is delivered", async () => {
		const child = await spawnWithReport(
			`**Completion Report**\n\n**status:** partial\n\n**owner_asks:** should we merge?\n\n${REFACTOR_FIRST}`,
			{ agent: "gated-implement", review_policy: "required" },
		);

		// The first decision is the owner-asks steer: the stop never reached the review gate.
		expect(await nextSteer(child, "[owner-asks]")).toContain("Report refused");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);

		child.emit([stopReport("**status:** partial")]);
		const delivered = await nextDelivery(child);
		expect(child.delivered).toHaveLength(1);
		expect(delivered).toContain("**status:** partial");
	}, 20_000);

	it("a stop split at one line break is delivered as the unsplit stop report", async () => {
		const child = await spawnWithReport(
			["**Completion Report**\n\n**status:** partial", `**owner_asks:** none\n\n${REFACTOR_FIRST}`],
			{ agent: "gated-implement", review_policy: "required" },
		);

		const delivered = await nextDelivery(child);
		expect(stdinEcho(child)).not.toContain("[review-gate]");
		expect(delivered).toContain("**status:** partial\n**owner_asks:** none");
	}, 20_000);

	it("a stop split inside the blocked token is not a stop: review-gate steer, no delivery", async () => {
		const child = await spawnWithReport(
			["**Completion Report**\n\n**status:** blo", `cked\n\n**owner_asks:** none\n\n${REFACTOR_FIRST}`],
			{ agent: "gated-implement", review_policy: "required" },
		);

		expect(await nextSteer(child, "[review-gate]")).toContain("Missing: implementation, tests");
		expect(child.delivered).toEqual([]);
		expect(child.rs.isDone).toBe(false);
	}, 20_000);
});

// ── Gate scope ─────────────────────────────────────────────────────────────

describe("reportDeclaresOwnerAsks — which prompts declare the field", () => {
	const agentBody = (file: string) => readFileSync(join(import.meta.dir, "..", "agents", file), "utf8");

	it("is exactly the two report schemas, read from the real agent files", () => {
		const declared = ["bug-triage.md", "implement.md", "math-algo-oracle.md", "orchestrator.md",
			"review-code.md", "review-plan.md", "review-tests.md", "scout-code.md", "scout-web.md"]
			.filter((f) => reportDeclaresOwnerAsks(agentBody(f)));
		expect(declared).toEqual(["implement.md", "orchestrator.md"]);
	});

	it("accepts the schema spellings and rejects prose and absent prompts", () => {
		expect(reportDeclaresOwnerAsks("**owner_asks:** none")).toBe(true);
		expect(reportDeclaresOwnerAsks("- **owner_asks:** `<file>#<id>`")).toBe(true);
		expect(reportDeclaresOwnerAsks("**OWNER_ASKS:** none")).toBe(true);
		expect(reportDeclaresOwnerAsks("- **owner_asks** — the asks this report raises")).toBe(false);
		expect(reportDeclaresOwnerAsks("Report findings. No completion schema.")).toBe(false);
		expect(reportDeclaresOwnerAsks(undefined)).toBe(false);
		expect(reportDeclaresOwnerAsks(null)).toBe(false);
	});
});
