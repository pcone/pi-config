/**
 * The dispatch carries the child's spend stamps (WO-spend-why stage 1): the env a child is
 * spawned with, the work order its meta persists, and the refusals `spawnSubagent` makes
 * before it starts anything. Each env is passed explicitly, so the suite's depth stamp
 * (.env.test) does not reach the rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BadSessionName, childAttribution } from "../extensions/lib/spend-attribution.ts";
import { SUBAGENT_TMP_DIR, subagentMetaDir } from "../extensions/lib/subagent-state.ts";
import { buildSpawnMeta, readWorkOrder } from "../extensions/subagent-async/recovery.ts";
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

	it("writes workOrder null when the subagent has no order", () => {
		const meta = buildSpawnMeta(
			{
				agentName: "implement", task: "t", cwd: "/x", startedAt: 1, worktreePath: null, isolationBranch: null,
				parentHeadCommit: null, parentCwd: "/x", tools: [], model: "m", allowedSubagents: [], excludeTools: [],
				turnCap: 0, workOrder: null,
			},
			{ pid: 1, startToken: null, sessionId: SID },
		);
		expect(meta.workOrder).toBeNull();
	});
});

describe("readWorkOrder reads the one persisted work order", () => {
	const FILE = "/tmp/pi-subagent-x.meta.json";
	it("reads null, and an absent key (a meta from before stage 1), as no order", () => {
		expect(readWorkOrder({ workOrder: null }, FILE)).toBeNull();
		expect(readWorkOrder({}, FILE)).toBeNull();
	});
	it("reads a string as the order", () => {
		expect(readWorkOrder({ workOrder: "WO-x" }, FILE)).toBe("WO-x");
	});
	it.each([5, {}])("refuses a value that is not a string, null or absent: %p, naming the meta file", (value) => {
		expect(() => readWorkOrder({ workOrder: value }, FILE)).toThrow(`meta ${FILE}: workOrder must be a string, null or absent`);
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
		// Log, socket and meta are the files a child start writes; the refusal must leave all three absent.
		const childFiles = () => [
			join(SUBAGENT_TMP_DIR, `pi-subagent-${CHILD}.log`),
			join(SUBAGENT_TMP_DIR, `pi-subagent-${CHILD}.sock`),
			join(subagentMetaDir(), `pi-subagent-${CHILD}.meta.json`),
		];
		expect(childFiles().filter(existsSync)).toEqual([]);
		const err = await spawn(pi("!!!"), ctx, { kind: "inherit" }).catch((e) => e);
		expect(err).toBeInstanceOf(BadSessionName);
		expect(childFiles().filter(existsSync)).toEqual([]);
	});
});

// Names in `text` that the seat-and-work-order composers are reached by. An alias import
// is a reference too, so the match is on the bare name.
const COMPOSER_NAME = /\b(seatWoOf|attributionOf)\b/g;

function extensionSources(): Array<[string, string]> {
	const root = join(import.meta.dir, "..");
	return [...new Bun.Glob("extensions/**/*.ts").scanSync({ cwd: root })].map((f) => [f, readFileSync(join(root, f), "utf8")]);
}

describe("childAttribution has one caller", () => {
	it("is named only by spawn.ts, which calls it once", () => {
		const named: string[] = [];
		let spawnCalls = 0;
		for (const [file, text] of extensionSources()) {
			if (file === "extensions/lib/spend-attribution.ts") continue;
			if (/\bchildAttribution\b/.test(text)) named.push(file);
			if (file === "extensions/subagent-async/spawn.ts") spawnCalls = text.match(/childAttribution\(/g)?.length ?? 0;
		}
		expect(named).toEqual(["extensions/subagent-async/spawn.ts"]);
		expect(spawnCalls).toBe(1);
	});
});

describe("the seat-and-work-order rule has one composer", () => {
	it("is named outside spend-attribution.ts only by the recorder, which calls attributionOf and never seatWoOf", () => {
		const named = extensionSources()
			.filter(([file]) => file !== "extensions/lib/spend-attribution.ts")
			.map(([file, text]) => [file, [...new Set(text.match(COMPOSER_NAME) ?? [])].sort()] as const)
			.filter(([, names]) => names.length > 0);
		expect(named).toEqual([["extensions/lib/spend-recorder.ts", ["attributionOf"]]]);
	});

	it("the name match counts a call and an alias import, so the row above is not vacuous", () => {
		const probe = "import { attributionOf as a } from './x'; const s = seatWoOf({ env });";
		expect(probe.match(COMPOSER_NAME)).toEqual(["attributionOf", "seatWoOf"]);
	});
});
