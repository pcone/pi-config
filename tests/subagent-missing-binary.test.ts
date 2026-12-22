/**
 * A missing child binary must not leave a dead subagent in the running set.
 *
 * Pre-fix, `spawnSubagent` registered close/error handlers that delete the
 * session from `running`, while the callers added it only after
 * `await spawnSubagent`. With no pre-spawn await (an empty system prompt), Bun
 * delivered the spawn's error and close events before the caller's continuation,
 * so the deletes ran first and the later `running.set` re-added a record no
 * future event would remove. The spawn function now registers the record itself
 * before returning, covering both spawn and resume.
 *
 * Run: HEAVY_SLOT_HELD=1 bun test tests/subagent-missing-binary.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subagentFactory, { _testRunning, resolveRunningSession, writeMetaJson } from "../extensions/subagent-async/index.ts";
import { removeSpawnArtifacts } from "./helpers/subagent-lifecycle.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { testPi } from "./helpers/fake-pi.ts";

const CLOSE_FOOTER = "── Stopped (0 turns, exit -2) ──";

let fixtureRoot: string;
let argv1Before: string | undefined;
let execPathBefore: string;
let agentDirBefore: string | undefined;
let restoreSubagentEnv: () => void = () => {};

beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = mkdtempSync(join(tmpdir(), "pi-missing-binary-"));
	const agentsDir = join(fixtureRoot, "agent", "agents");
	mkdirSync(agentsDir, { recursive: true });
	// Empty body: no writeTempFile await before spawn (see header).
	writeFileSync(join(agentsDir, "worker.md"), "---\nname: worker\ndescription: missing-binary fixture\n---\n");
	agentDirBefore = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(fixtureRoot, "agent");
	argv1Before = process.argv[1];
	execPathBefore = process.execPath;
	process.argv[1] = join(fixtureRoot, "no-such-entry.mjs");
	process.execPath = join(fixtureRoot, "no-such-pi-binary");
});

afterAll(() => {
	process.execPath = execPathBefore;
	if (argv1Before === undefined) delete process.argv[1];
	else process.argv[1] = argv1Before;
	restoreSubagentEnv();
	if (agentDirBefore === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = agentDirBefore;
	rmSync(fixtureRoot, { recursive: true, force: true });
});

const sidsToClean: string[] = [];
afterEach(() => {
	for (const sid of sidsToClean) {
		_testRunning.delete(sid);
		removeSpawnArtifacts(sid);
	}
	sidsToClean.length = 0;
});

function logPathFor(sid: string): string {
	return `/tmp/pi-subagent-${sid}.log`;
}

function closeFooterSeen(sid: string): boolean {
	try {
		return existsSync(logPathFor(sid)) && readFileSync(logPathFor(sid), "utf8").includes(CLOSE_FOOTER);
	} catch {
		return false;
	}
}

/**
 * Wait for the spawn's close handler without a wall-clock sleep: if its footer
 * is not in the log yet, the still-registered child's `close` event resolves
 * after the handler has deleted the record.
 */
async function waitForCloseHandler(sid: string): Promise<void> {
	if (closeFooterSeen(sid)) return;
	const rs = _testRunning.get(sid);
	if (rs?.proc) {
		await new Promise<void>((resolve) => rs.proc.once("close", () => resolve()));
	}
}

function toolsAndCtx(): { tools: Map<string, any>; ctx: any } {
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: () => {},
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
	});
	subagentFactory(pi);
	const ctx: any = {
		cwd: fixtureRoot,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		getModel: () => ({ provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" }),
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "sess-missing-binary" },
	};
	return { tools, ctx };
}

describe("missing child binary", () => {
	it("the dead child does not stay in the running set after spawn", async () => {
		const { tools, ctx } = toolsAndCtx();
		const res = await tools.get("subagent").execute(
			"tc",
			{ agent: "worker", task: "noop", cwd: fixtureRoot, isolate: false, review_policy: "skip" },
			undefined,
			undefined,
			ctx,
		);
		const sid = /session: (subagent-[0-9a-f-]+)/.exec(String(res.content[0].text))?.[1];
		expect(sid).toBeTruthy();
		sidsToClean.push(sid!);

		await waitForCloseHandler(sid!);
		expect(readFileSync(logPathFor(sid!), "utf8")).toContain(CLOSE_FOOTER);
		expect(resolveRunningSession(sid!)).toBeNull();
	}, 30_000);

	it("the dead child does not stay in the running set after resume", async () => {
		const sid = `subagent-${randomUUID()}`;
		sidsToClean.push(sid);
		const sessionFile = join(fixtureRoot, "resume.jsonl");
		writeFileSync(
			sessionFile,
			JSON.stringify({ type: "session", version: 3, id: "abc", cwd: fixtureRoot }) + "\n" +
				JSON.stringify({ type: "model_change" }) + "\n",
		);
		writeMetaJson(sid, {
			sessionFile,
			agentName: "worker",
			systemPrompt: "",
			model: "opencode-go/deepseek-v4.1-flash",
			parentCwd: fixtureRoot,
		});

		const { tools, ctx } = toolsAndCtx();
		const res = await tools.get("subagent_resume").execute(
			"tr",
			{ session_id: sid, task: "continue" },
			undefined,
			undefined,
			ctx,
		);
		expect(res.isError).toBeFalsy();
		expect(String(res.content[0].text)).toContain("Subagent resumed");

		await waitForCloseHandler(sid);
		expect(readFileSync(logPathFor(sid), "utf8")).toContain(CLOSE_FOOTER);
		expect(resolveRunningSession(sid)).toBeNull();
	}, 30_000);
});
