/**
 * Resumed subagent runs and the work-order record.
 *
 * A reviewer resumed with `subagent_resume` produces a new verdict in its session file, but
 * nothing appends the new review round to the work-order record. A resumed implementer appends
 * its completion after its last commit and leaves the record uncommitted.
 *
 * Both rows drive the registered `subagent_resume` tool against a temp repo holding the stub
 * `scripts/wo_record.py`; the child is a stand-in pi that appends its turn to the session file
 * and emits one final message.
 *
 * Run: bun test tests/resumed-review-record.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import subagentFactory, {
	_testSetLiveSessionCtx,
	completeWorkRecord,
	metaPath,
	openWorkRecord,
	readParentWorkOrder,
	resolveRunningSession,
	writeMetaJson,
} from "../extensions/subagent-async/index.ts";
import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { WO_RECORD_STUB } from "./helpers/wo-record-stub.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { untracked } from "./helpers/subagent-lifecycle.ts";

const WO_FILE = "work-orders/WO-2026-001-demo.md";
const WO_ID = "WO-2026-001";
const MODEL = "opencode-go/deepseek-v4.1-flash";
const ISO = "2026-10-17T10:00:00.000Z";

/** Stand-in pi: answers get_state from the resumed session's header, appends the turn to that
 *  session file, then emits a final text. The text comes from `standin-report.txt` in cwd. */
const STANDIN = `
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv;
const at = args.indexOf("--session");
const sessionFile = at >= 0 ? args[at + 1] : "";
const report = readFileSync("standin-report.txt", "utf8");
const lines = readFileSync(sessionFile, "utf8").trim().split("\\n");
const header = JSON.parse(lines[0]);
let prompted = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
	for (const line of String(d).split("\\n")) {
		if (!line.trim()) continue;
		let msg;
		try { msg = JSON.parse(line); } catch { continue; }
		if (msg.type === "get_state") {
			process.stdout.write(JSON.stringify({
				type: "response", id: msg.id, success: true,
				data: { sessionId: header.id, sessionFile },
			}) + "\\n");
		}
		if (msg.type === "prompt" && !prompted) {
			prompted = true;
			const now = new Date().toISOString();
			appendFileSync(sessionFile, JSON.stringify({
				type: "message", id: "u-" + Date.now(), parentId: null, timestamp: now,
				message: { role: "user", content: String(msg.message) },
			}) + "\\n" + JSON.stringify({
				type: "message", id: "a-" + Date.now(), parentId: null, timestamp: now,
				message: { role: "assistant", content: [{ type: "text", text: report }] },
			}) + "\\n");
			setTimeout(() => {
				process.stdout.write(JSON.stringify({
					type: "message_end",
					message: {
						role: "assistant",
						stopReason: "stop",
						content: [{ type: "text", text: report }],
						usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
					},
				}) + "\\n");
			}, 50);
		}
	}
});
process.stdin.on("end", () => process.exit(0));
setInterval(() => {}, 1 << 30);
`;

let fixtureRoot = "";
let argv1Before: string | undefined;
let restoreSubagentEnv: () => void = () => {};
const tmpDirs: string[] = [];
const tmpFiles: string[] = [];
const spawned: { sid: string; root: string; ctx: any }[] = [];

beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resumed-record-"));
	const fakePi = path.join(fixtureRoot, "stand-in-pi.mjs");
	fs.writeFileSync(fakePi, STANDIN + STANDIN_EPILOGUE);
	argv1Before = process.argv[1];
	process.argv[1] = fakePi;
});

afterAll(() => {
	restoreSubagentEnv();
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
	fs.rmSync(fixtureRoot, { recursive: true, force: true });
});

afterEach(async () => {
	_testSetLiveSessionCtx(null);
	for (const item of spawned.splice(0)) {
		const rs = resolveRunningSession(item.sid);
		if (rs) {
			if (rs.staleTimer) clearTimeout(rs.staleTimer);
			if (rs.silenceTimer) clearTimeout(rs.silenceTimer);
			try { rs.proc?.kill("SIGKILL"); } catch { /* already gone */ }
			await untracked(item.sid);
		}
	}
	for (const f of tmpFiles.splice(0)) fs.rmSync(f, { force: true });
	for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function makeRepo(): string {
	const holder = fs.mkdtempSync(path.join(os.tmpdir(), "resumed-record-repo-"));
	tmpDirs.push(holder);
	const root = path.join(holder, "repo");
	fs.mkdirSync(root, { recursive: true });
	execFileSync("git", ["init", "-q"], { cwd: root, env: childEnv() });
	execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: root, env: childEnv() });
	execFileSync("git", ["config", "user.name", "T"], { cwd: root, env: childEnv() });
	for (const [key, value] of [["maintenance.auto", "false"], ["gc.auto", "0"]]) {
		execFileSync("git", ["config", key, value], { cwd: root, env: childEnv() });
	}
	fs.mkdirSync(path.join(root, "work-orders"));
	fs.mkdirSync(path.join(root, "scripts"));
	fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
	fs.writeFileSync(path.join(root, "scripts/wo_record.py"), WO_RECORD_STUB);
	fs.writeFileSync(path.join(root, ".gitignore"), "calls.jsonl\nstandin-report.txt\n");
	commitAll(root, "base");
	return root;
}

function commitAll(root: string, message: string): void {
	execFileSync("git", ["add", "-A"], { cwd: root, env: childEnv() });
	execFileSync("git", ["commit", "-q", "-m", message], { cwd: root, env: childEnv() });
}

function gitOut(root: string, args: string[]): string {
	return execFileSync("git", args, { cwd: root, env: childEnv(), encoding: "utf-8" }).trim();
}

function recordFile(root: string): string {
	return path.join(root, "work-orders", "records", `${WO_ID}.md`);
}

function calls(root: string): { argv: string[]; body: string }[] {
	const file = path.join(root, "calls.jsonl");
	if (!fs.existsSync(file)) return [];
	return fs.readFileSync(file, "utf-8").trim().split("\n").map((l) => JSON.parse(l));
}

function message(id: string, body: object) {
	return { type: "message", id, parentId: null, timestamp: ISO, message: body };
}

function seedSession(root: string, sid: string, brief: string, output: string): string {
	const file = path.join(root, `${sid}.jsonl`);
	fs.writeFileSync(file, [
		{ type: "session", version: 3, id: sid, timestamp: ISO, cwd: root },
		message("u-old", { role: "user", content: brief }),
		message("a-old", { role: "assistant", content: [{ type: "text", text: output }] }),
	].map((l) => JSON.stringify(l)).join("\n") + "\n");
	return file;
}

function seedMeta(sid: string, root: string, extra: Record<string, unknown>): void {
	const file = metaPath(sid);
	tmpFiles.push(file);
	writeMetaJson(sid, {
		agentName: "review-code",
		task: "seeded",
		cwd: root,
		startedAt: Date.now(),
		worktreePath: null,
		isolationBranch: null,
		parentHeadCommit: null,
		parentCwd: root,
		tools: [],
		model: MODEL,
		systemPrompt: "You are a reviewer.",
		allowedSubagents: [],
		excludeTools: [],
		turnCap: 0,
		workOrder: "WO-2026-001-demo",
		...extra,
	});
	for (const suffix of [".log", ".sock"]) tmpFiles.push(`/tmp/pi-subagent-${sid}${suffix}`);
}

function registerReviewer(implId: string, revId: string, agent: string): void {
	const regFile = `/tmp/pi-subagent-${implId}.reviewers.json`;
	tmpFiles.push(regFile);
	fs.writeFileSync(regFile, JSON.stringify({
		parentSessionId: implId,
		updatedAt: Date.now(),
		spawns: [{ reviewerKind: "implementation", childSessionId: revId, childAgentName: agent, spawnedAt: 1 }],
		reviewRounds: 1,
		reviewCapReached: false,
	}));
}

function toolKit(root: string) {
	const sent: string[] = [];
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => sent.push(text),
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
	});
	subagentFactory(pi);
	const ctx: any = {
		cwd: root,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		model: undefined,
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "session-parent" },
	};
	_testSetLiveSessionCtx(ctx, pi);
	return { tools, sent, ctx };
}

async function waitForDelivery(sent: string[], marker: string): Promise<void> {
	const deadline = Date.now() + 20_000;
	while (!sent.some((m) => m.includes(marker)) && Date.now() < deadline) {
		await new Promise((r) => setTimeout(r, 25));
	}
	if (!sent.some((m) => m.includes(marker))) {
		throw new Error(`no delivery containing ${JSON.stringify(marker)}; sent=${JSON.stringify(sent)}`);
	}
}

function uniqueSid(tag: string): string {
	return `subagent-${tag}-${randomUUID()}`;
}

describe("resumed subagent runs record their work-order entries", () => {
	it("appends the resumed reviewer's new review round to the record", async () => {
		const root = makeRepo();
		const implId = uniqueSid("impl");
		const revId = uniqueSid("review");
		const oldFile = seedSession(root, revId, "Review round 1 brief.", "Round-1 verdict: APPROVED");
		seedMeta(revId, root, { agentName: "review-code", sessionFile: oldFile, parentSessionId: implId });
		seedMeta(implId, root, { agentName: "implement", workRecord: { cwd: root, woId: WO_ID } });
		registerReviewer(implId, revId, "review-code");

		const order = readParentWorkOrder(root, WO_FILE);
		expect(order.ok).toBe(true);
		if (!order.ok) return;
		const opened = openWorkRecord(root, order.order, implId, "Dispatch the work.");
		expect(opened.failures).toEqual([]);
		const first = completeWorkRecord(opened.record!, implId, () => "");
		expect(first.failures).toEqual([]);
		commitAll(root, "seed dispatch and round 1");
		expect(calls(root).filter((c) => c.argv[2] === "review")).toHaveLength(1);

		const newBrief = "Round 5 review of the reworked tree. Return APPROVED or REJECT_AND_REWORK.";
		const report = "Round-5 verdict marker: APPROVED";
		fs.writeFileSync(path.join(root, "standin-report.txt"), report);
		const { tools, sent, ctx } = toolKit(root);
		spawned.push({ sid: revId, root, ctx });
		const res = await tools.get("subagent_resume").execute("tc", {
			session_id: revId, task: newBrief,
		}, undefined, undefined, ctx);
		expect(res.isError).toBeFalsy();
		await waitForDelivery(sent, "Round-5 verdict marker");

		const reviews = calls(root).filter((c) => c.argv[2] === "review");
		expect(reviews).toHaveLength(2);
		expect(reviews[1].argv[reviews[1].argv.indexOf("--round") + 1]).toBe("2");
		const sessionAt = reviews[1].argv.indexOf("--session") + 1;
		expect(reviews[1].argv[sessionAt].startsWith(revId)).toBe(true);
		expect(reviews[1].body).toContain(newBrief);
		expect(reviews[1].body).toContain(report);
	}, 30_000);

	it("commits the completion a resumed implementer appends", async () => {
		const root = makeRepo();
		const implId = uniqueSid("impl");
		const oldFile = seedSession(root, implId, "Implement the order.", "First completion.");
		seedMeta(implId, root, {
			agentName: "implement",
			sessionFile: oldFile,
			parentSessionId: "session-parent",
			workRecord: { cwd: root, woId: WO_ID },
		});

		const order = readParentWorkOrder(root, WO_FILE);
		expect(order.ok).toBe(true);
		if (!order.ok) return;
		const opened = openWorkRecord(root, order.order, implId, "Dispatch the work.");
		expect(opened.failures).toEqual([]);
		commitAll(root, "seed dispatch");

		const report = "Resumed implementer marker: completion after the last commit.";
		fs.writeFileSync(path.join(root, "standin-report.txt"), report);
		const { tools, sent, ctx } = toolKit(root);
		spawned.push({ sid: implId, root, ctx });
		const res = await tools.get("subagent_resume").execute("tc", {
			session_id: implId, task: "Send the corrected completion report.",
		}, undefined, undefined, ctx);
		expect(res.isError).toBeFalsy();
		await waitForDelivery(sent, "Resumed implementer marker");

		const record = fs.readFileSync(recordFile(root), "utf-8");
		expect(record).toContain("## completion");
		expect(record).toContain("Resumed implementer marker");
		expect(sent.join("\n")).not.toContain("RECORD FAILURE");
		expect(gitOut(root, ["status", "--porcelain", "--", `work-orders/records/${WO_ID}.md`])).toBe("");
		expect(gitOut(root, ["show", `HEAD:work-orders/records/${WO_ID}.md`])).toContain("## completion");
	}, 30_000);
});
