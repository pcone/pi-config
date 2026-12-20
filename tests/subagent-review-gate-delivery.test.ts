/**
 * Decision subagents/004: a `complete` report requires both reviewer verdicts;
 * a missing review, an unfinished reviewer, or a reviewer failure is not
 * complete. The harness review-gate soft prompt and `subagent_review_status`
 * read only the spawn records in `/tmp/pi-subagent-<parent>.reviewers.json`, so
 * an implementer that has launched both reviewers but has received no verdict
 * can still report `complete` and exit, stranding the running reviewers.
 *
 * This pin drives the real `subagent` boundary with a stand-in implementer:
 * its tracker holds both required spawn records and no delivered report, then
 * it emits a `complete` report. The gate must hold the report and steer the
 * implementer — not deliver it to the parent.
 *
 * Run: bun test tests/subagent-review-gate-delivery.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subagentFactory, {
	_testRunning,
	_testSetLiveSessionCtx,
	metaPath,
	readMetaJson,
	readPersistedSpawns,
	resolveRunningSession,
} from "../extensions/subagent-async/index.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { testPi } from "./helpers/fake-pi.ts";

type RunningSubagent = NonNullable<ReturnType<typeof resolveRunningSession>>;

const PI_SESSION_ID = "standin-review-gate";
const TRACKER = `/tmp/pi-subagent-${PI_SESSION_ID}.reviewers.json`;

/** Stand-in pi child: answer get_state so the harness can find its tracker,
 *  echo stdin so a steer is observable, and emit standin-report.txt as one
 *  assistant message_end. */
const STANDIN_SOURCE = `
import { appendFileSync, readFileSync } from "node:fs";

const PI_SESSION_ID = ${JSON.stringify(PI_SESSION_ID)};

process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
	try { appendFileSync("stdin-echo.txt", d); } catch { /* */ }
	for (const line of String(d).split("\\n")) {
		if (!line.trim()) continue;
		let msg;
		try { msg = JSON.parse(line); } catch { continue; }
		if (msg && msg.type === "get_state") {
			process.stdout.write(JSON.stringify({
				type: "response", id: msg.id, success: true,
				data: { sessionId: PI_SESSION_ID, sessionFile: "/tmp/" + PI_SESSION_ID + ".jsonl" },
			}) + "\\n");
		}
	}
});
process.stdin.on("end", () => process.exit(0));
const emit = (text) => {
	const event = {
		type: "message_end",
		message: {
			role: "assistant",
			content: [{ type: "text", text }],
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
		},
	};
	process.stdout.write(JSON.stringify(event) + "\\n");
};
let last = null;
setInterval(() => {
	let report = "";
	try { report = readFileSync("standin-report.txt", "utf8"); } catch { /* no report */ }
	if (report.length > 0 && report !== last) { last = report; emit(report); }
}, 200);
setInterval(() => {}, 1 << 30);
`;

let fixtureRoot: string;
let argv1Before: string | undefined;
let agentDirBefore: string | undefined;

let restoreSubagentEnv: () => void = () => {};
beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = mkdtempSync(join(tmpdir(), "pi-review-gate-"));
	const fakePi = join(fixtureRoot, "stand-in-pi.mjs");
	writeFileSync(fakePi, STANDIN_SOURCE + STANDIN_EPILOGUE);
	argv1Before = process.argv[1];
	process.argv[1] = fakePi;

	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	writeFileSync(
		join(agentsDir, "gated-implement.md"),
		`---\nname: gated-implement\ndescription: test fixture\nrequires_parent_reviewers: implementation,tests\n---\n\n` +
			"## Completion report\n\n**status:** complete | blocked | partial\n",
	);
	writeFileSync(
		join(agentsDir, "review-code.md"),
		`---\nname: review-code\ndescription: test fixture\nreviewer_kind: implementation\n---\n\nReview the code.\n`,
	);
	writeFileSync(
		join(agentsDir, "review-tests.md"),
		`---\nname: review-tests\ndescription: test fixture\nreviewer_kind: tests\n---\n\nReview the tests.\n`,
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

function createPiStub() {
	const tools = new Map<string, any>();
	const delivered: string[] = [];
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => delivered.push(text),
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	});
	return { pi, tools, delivered };
}

interface Child {
	sid: string;
	cwd: string;
	rs: RunningSubagent;
	tools: Map<string, any>;
	ctx: any;
	delivered: string[];
}

const children: Child[] = [];
const extraFiles: string[] = [];

function reviewerTrackerPath(parentKey: string): string {
	const safe = parentKey.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 200) || `pid_${process.pid}`;
	return `/tmp/pi-subagent-${safe}.reviewers.json`;
}

async function spawnWithReport(report: string, extra: Record<string, unknown> = {}): Promise<Child> {
	const cwd = mkdtempSync(join(tmpdir(), "pi-review-gate-case-"));
	writeFileSync(join(cwd, "standin-report.txt"), report);

	const { pi, tools, delivered } = createPiStub();
	subagentFactory(pi);
	const ctx: any = {
		cwd,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		model: { provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" },
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-review-gate" },
	};
	_testSetLiveSessionCtx(ctx, pi);

	const res = await tools
		.get("subagent")
		.execute(
			"tc",
			{ agent: "gated-implement", task: "Reply with: ok", cwd, isolate: false, review_policy: "required", ...extra },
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
	const child: Child = { sid, cwd, rs, tools, ctx, delivered };
	children.push(child);
	return child;
}

async function waitFor(check: () => boolean, ms = 10_000): Promise<boolean> {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		if (check()) return true;
		await new Promise((r) => setTimeout(r, 25));
	}
	return check();
}

function stdinEcho(child: Child): string {
	try {
		return readFileSync(join(child.cwd, "stdin-echo.txt"), "utf8");
	} catch {
		return "";
	}
}

async function waitUntilUntracked(sid: string, ms = 10_000): Promise<boolean> {
	return waitFor(() => !resolveRunningSession(sid), ms);
}

afterEach(async () => {
	await _testSetLiveSessionCtx(undefined);
	for (const child of children.splice(0)) {
		const rs = resolveRunningSession(child.sid);
		try {
			await child.tools
				.get("subagent_kill")
				.execute("tk", { session_id: child.sid }, undefined, undefined, child.ctx);
		} catch { /* best-effort */ }
		if (rs) {
			if (rs.staleTimer) clearTimeout(rs.staleTimer);
			if (rs.silenceTimer) clearTimeout(rs.silenceTimer);
			try { rs.proc?.kill("SIGKILL"); } catch { /* already gone */ }
		}
		await waitUntilUntracked(child.sid, 5_000);
		for (const f of [metaPath(child.sid), `/tmp/pi-subagent-${child.sid}.log`, `/tmp/pi-subagent-${child.sid}.sock`, TRACKER]) {
			try { if (existsSync(f)) unlinkSync(f); } catch { /* best-effort */ }
		}
		rmSync(child.cwd, { recursive: true, force: true });
	}
	for (const f of extraFiles.splice(0)) {
		try { if (existsSync(f)) unlinkSync(f); } catch { /* best-effort */ }
	}
	await _testRunning.clear();
});

/** The tracker record as the current producer writes it on spawn: both
 *  required kinds recorded, with no report delivered by either. */
function spawnedTracker(kinds: string[]): string {
	const spawns = kinds.map((reviewerKind, i) => ({
		reviewerKind,
		childSessionId: `reviewer-${i}`,
		childAgentName: reviewerKind === "implementation" ? "review-code" : "review-tests",
		spawnedAt: Date.now(),
	}));
	return JSON.stringify({
		parentSessionId: PI_SESSION_ID,
		updatedAt: Date.now(),
		spawns,
		reviewRounds: kinds.length,
		reviewCapReached: false,
	});
}

describe("review gate waits for delivered verdicts", () => {
	it("holds a complete report when both reviewers were spawned but neither delivered a report", async () => {
		writeFileSync(TRACKER, spawnedTracker(["implementation", "tests"]));
		const child = await spawnWithReport("**status:** complete\n\n**files_modified:** none\n");

		// Either the report is delivered (the bug) or a steer comes back
		// (the gate holds it). Any steer here is the review gate: this fixture
		// declares no owner_asks schema.
		await waitFor(
			() => child.delivered.length > 0 || stdinEcho(child).includes('"streamingBehavior":"steer"'),
			10_000,
		);

		expect(child.delivered).toEqual([]);
		expect(stdinEcho(child)).toContain('"streamingBehavior":"steer"');
		expect(child.rs.isDone).toBe(false);
	}, 20_000);

	it("a replacement parent that resumes a reviewer records the run under its own tracker", async () => {
		const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
		const originalKey = `original-parent-${stamp}`;
		const replacementKey = `replacement-parent-${stamp}`;
		const cwd = mkdtempSync(join(tmpdir(), "pi-review-gate-replacement-"));
		const originalTracker = reviewerTrackerPath(originalKey);
		const replacementTracker = reviewerTrackerPath(replacementKey);
		const sessionFile = `/tmp/${PI_SESSION_ID}.jsonl`;
		for (const f of [originalTracker, replacementTracker, sessionFile]) {
			try { if (existsSync(f)) unlinkSync(f); } catch { /* none from an earlier run */ }
			extraFiles.push(f);
		}
		const { pi, tools, delivered } = createPiStub();
		subagentFactory(pi);
		const originalCtx: any = {
			cwd,
			ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
			model: { provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" },
			sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => originalKey },
		};
		_testSetLiveSessionCtx(originalCtx, pi);

		const spawned = await tools.get("subagent").execute(
			"tc",
			{ agent: "review-code", task: "Review round 1", cwd, isolate: false },
			undefined,
			undefined,
			originalCtx,
		);
		expect(spawned.isError).toBeFalsy();
		const text = spawned.content[0].text as string;
		const match = /session: (subagent-[0-9a-f-]+)/.exec(text);
		if (!match) throw new Error(`reviewer spawn did not return a session id:\n${text}`);
		const sid = match[1];
		const rs = resolveRunningSession(sid);
		if (!rs) throw new Error(`no in-memory record for ${sid}`);
		children.push({ sid, cwd, rs, tools, ctx: originalCtx, delivered });
		expect(await waitFor(() => Boolean(readMetaJson(sid)?.sessionFile), 10_000)).toBe(true);
		await tools.get("subagent_kill").execute("tk", { session_id: sid }, undefined, undefined, originalCtx);
		expect(await waitUntilUntracked(sid, 5_000)).toBe(true);

		// The resumed child loads this session file; its replacement parent is a new session id.
		writeFileSync(sessionFile, JSON.stringify({ type: "session", version: 3, id: PI_SESSION_ID, cwd }) + "\n");
		const replacementCtx: any = {
			...originalCtx,
			sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => replacementKey },
		};
		_testSetLiveSessionCtx(replacementCtx, pi);
		const resumed = await tools.get("subagent_resume").execute(
			"tr",
			{ session_id: sid, task: "Review round 2" },
			undefined,
			undefined,
			replacementCtx,
		);
		expect(resumed.isError).toBeFalsy();
		expect(resumed.content[0].text).toContain("Subagent resumed: review-code");

		const state = readPersistedSpawns(replacementKey);
		expect(state.spawns.map((s) => ({ kind: s.reviewerKind, child: s.childSessionId, agent: s.childAgentName }))).toEqual([
			{ kind: "implementation", child: sid, agent: "review-code" },
		]);
	}, 30_000);
});
