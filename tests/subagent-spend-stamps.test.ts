/**
 * The dispatch carries the child's spend stamps (WO-spend-why stage 1): the env a child is
 * spawned with, the work order its meta persists, and the refusals `spawnSubagent` makes
 * before it starts anything. Each env is passed explicitly, so the suite's depth stamp
 * (.env.test) does not reach the rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BadSessionName, childAttribution } from "../extensions/lib/spend-attribution.ts";
import { buildSpawnMeta } from "../extensions/subagent-async/recovery.ts";
import { buildSubagentEnv, buildSubagentProcessEnv } from "../extensions/subagent-async/rpc.ts";
import { spawnSubagent } from "../extensions/subagent-async/spawn.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { testPi } from "./helpers/fake-pi.ts";

const SID = "0f1e2d3c-4b5a-4968-8777-665544332211";
const CHILD = "subagent-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const base = { sessionId: CHILD, allowlist: undefined, worktreePath: null, parentCwdForCleanup: "", cargoTargetDir: null };

describe("buildSubagentEnv spend stamps", () => {
	it("sets seat, role and work order from the attribution", () => {
		const env = buildSubagentEnv({ ...base, depth: 1, attribution: { seat: "owner-seat", role: "implement", wo: "WO-x" } });
		expect(env.PI_SPEND_SEAT).toBe("owner-seat");
		expect(env.PI_SPEND_ROLE).toBe("implement");
		expect(env.PI_SPEND_WORK_ORDER).toBe("WO-x");
	});

	it("leaves PI_SPEND_WORK_ORDER absent when the work order is null", () => {
		const env = buildSubagentEnv({ ...base, depth: 1, attribution: { seat: "s", role: "scout", wo: null } });
		expect("PI_SPEND_WORK_ORDER" in env).toBe(false);
	});
});

describe("buildSubagentProcessEnv spend stamps", () => {
	it("drops an inherited PI_SPEND_WORK_ORDER when the child has none", () => {
		const env = buildSubagentProcessEnv(
			{ ...base, attribution: { seat: "s", role: "scout", wo: null } },
			{ PI_SPEND_WORK_ORDER: "WO-stale" },
		);
		expect(env.PI_SPEND_WORK_ORDER).toBeUndefined();
	});

	it("gives a grandchild its dispatcher's seat", () => {
		const dispatcher = {
			env: { PI_SPEND_SEAT: "a", PI_SPEND_ROLE: "implement", PI_SUBAGENT_DEPTH: "1" },
			sessionName: undefined,
			sid: CHILD,
		};
		const attribution = childAttribution(dispatcher, "review-code", { kind: "inherit" });
		const env = buildSubagentProcessEnv({ ...base, attribution }, dispatcher.env);
		expect(env.PI_SPEND_SEAT).toBe("a");
		expect(env.PI_SPEND_ROLE).toBe("review-code");
	});
});

describe("buildSpawnMeta work order", () => {
	it("persists the resolved work order", () => {
		const meta = buildSpawnMeta(
			{
				agentName: "implement", task: "t", cwd: "/x", startedAt: 1, worktreePath: null, isolationBranch: null,
				parentHeadCommit: null, parentCwd: "/x", tools: [], model: "m", allowedSubagents: [], excludeTools: [],
				turnCap: 0, workOrder: "WO-inherited",
			},
			{ pid: 1, startToken: null, sessionId: SID },
		);
		expect(meta.workOrder).toBe("WO-inherited");
	});
});

describe("spawnSubagent refuses before it starts", () => {
	// spawnSubagent reads the dispatcher's env from process.env, so the suite's depth stamp is scrubbed here.
	let restore: () => void;
	beforeAll(() => {
		restore = scrubSubagentEnv();
	});
	afterAll(() => restore());

	const agent = { name: "implement", systemPrompt: "", tools: [], excludeTools: [], allowedSubagents: [] } as any;
	const pi = (sessionName: string | undefined) => testPi({ getSessionName: () => sessionName }) as any;
	const ctx = { sessionManager: { getSessionId: () => SID } } as any;
	const spawn = (p: any, c: any, woSource: unknown) =>
		spawnSubagent(p, c, agent, "t", "/", CHILD, "m", null, null, null, "/", null, woSource as any);

	it("rejects without woSource, naming it", async () => {
		const err = await spawn(pi("Owner Seat"), ctx, undefined).catch((e) => e);
		expect((err as Error).message).toContain("spawnSubagent: woSource is required");
	});

	it("rejects without a dispatcher identity, naming it", async () => {
		const err = await spawn({}, {}, { kind: "inherit" }).catch((e) => e);
		expect((err as Error).message).toContain("dispatcher identity");
	});

	it("refuses a subagent dispatcher with no seat stamp, with UnstampedSubagent", async () => {
		process.env.PI_SUBAGENT_DEPTH = "1";
		try {
			const err = await spawn(pi("Owner Seat"), ctx, { kind: "inherit" }).catch((e) => e);
			expect((err as Error).name).toBe("UnstampedSubagent");
		} finally {
			delete process.env.PI_SUBAGENT_DEPTH;
		}
	});

	it("refuses a dispatcher whose session name piPeerName rejects, with BadSessionName", async () => {
		const err = await spawn(pi("!!!"), ctx, { kind: "inherit" }).catch((e) => e);
		expect(err).toBeInstanceOf(BadSessionName);
	});
});

describe("childAttribution has one caller", () => {
	it("is named only by spawn.ts, which calls it once", () => {
		const root = join(import.meta.dir, "..");
		const named: string[] = [];
		let spawnCalls = 0;
		for (const file of new Bun.Glob("extensions/**/*.ts").scanSync({ cwd: root })) {
			if (file === "extensions/lib/spend-attribution.ts") continue;
			const text = readFileSync(join(root, file), "utf8");
			if (/\bchildAttribution\b/.test(text)) named.push(file);
			if (file === "extensions/subagent-async/spawn.ts") spawnCalls = text.match(/childAttribution\(/g)?.length ?? 0;
		}
		expect(named).toEqual(["extensions/subagent-async/spawn.ts"]);
		expect(spawnCalls).toBe(1);
	});
});
