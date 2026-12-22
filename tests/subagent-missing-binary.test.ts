/**
 * A missing child binary must not leave a dead subagent in the running set.
 *
 * `spawnSubagent` registers close/error handlers that delete the session from
 * `running`; the tool adds it to `running` only after `await spawnSubagent`.
 * With no pre-spawn await (an empty system prompt), Bun emits the spawn's error
 * and close events before that continuation, so the deletes run first and the
 * later `running.set` re-adds a record no future event will remove.
 *
 * Run: HEAVY_SLOT_HELD=1 bun test tests/subagent-missing-binary.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subagentFactory, { _testRunning, metaPath, resolveRunningSession } from "../extensions/subagent-async/index.ts";
import { removeSpawnArtifacts } from "./helpers/subagent-lifecycle.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { testPi } from "./helpers/fake-pi.ts";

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
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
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

describe("missing child binary", () => {
	it("the dead child does not stay in the running set", async () => {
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

		// The missing binary's close handler has already run by now; the record
		// must be gone, not re-added after it.
		await new Promise((r) => setTimeout(r, 50));
		expect(resolveRunningSession(sid!)).toBeNull();
		expect(_testRunning.has(sid!)).toBe(false);
	}, 30_000);
});
