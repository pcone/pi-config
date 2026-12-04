/**
 * Spend pace, measure only (plan § 4 S2). Real in-process pi sessions with the
 * real extension, on a faux provider named `opencode-go`. The usage endpoint is
 * stubbed on the global fetch: a complete reading by default, and a request that
 * never answers in the hang row. Any other fetch throws. Faux reports cost 0, so
 * tests/helpers/faux-priced.ts prices each assistant message from a queue. The
 * concurrency row spawns `bun -e` children, never pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
// Compaction runs on pi-ai's global API registry; the faux API is registered there for the session.
import { registerApiProvider, unregisterApiProviders } from "../node_modules/@earendil-works/pi-ai/dist/compat.js";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { disposeSessionLikeTheRuntime } from "./helpers/session-teardown.ts";

const EXTENSION = join(import.meta.dir, "..", "extensions", "spend-pace.ts");
const COMPACTION_MODEL = join(import.meta.dir, "..", "extensions", "compaction-model.ts");
const PRICER = join(import.meta.dir, "helpers", "faux-priced.ts");
const LEDGER_MODULE = join(import.meta.dir, "..", "extensions", "lib", "spend-pace", "ledger.ts");
const GO = "opencode-go";
const GO_MODEL = "deepseek-v4.1-flash";
const OTHER = "faux-other";

// `.env.test` sets PI_SUBAGENT_DEPTH=1 for every run; these rows need the root session.
const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);

const roots: string[] = [];
function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

interface Row {
	t: number;
	sid: string;
	cls: string;
	model: string;
	cost: number;
	kind: string;
}

/** Every ledger row in `dir`, read straight from the segments. */
function readRows(dir: string): Row[] {
	const ledger = join(dir, "ledger");
	if (!existsSync(ledger)) return [];
	return readdirSync(ledger)
		.flatMap((file) => readFileSync(join(ledger, file), "utf8").split("\n"))
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as Row);
}

/** A complete usage reading in the endpoint's JSON shape. */
const USAGE_PAYLOAD = {
	usage: {
		rolling: { status: "ok", percent: 1, resetsAt: "2026-12-04T15:00:00.000Z" },
		weekly: { status: "ok", percent: 17, resetsAt: "2026-12-10T00:00:00.000Z" },
		monthly: { status: "ok", percent: 52, resetsAt: "2026-12-16T21:19:11.000Z" },
	},
};

/** Route the usage endpoint; a hang never answers. Installed for one session; the returned restore puts fetch back. */
function stubUsageFetch(hang: boolean): () => void {
	const real = globalThis.fetch;
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input instanceof Request ? input.url : input);
		if (!url.includes("/zen/go/v1/usage")) throw new Error(`test: unexpected fetch ${url}`);
		if (hang) return new Promise<Response>(() => {});
		return new Response(JSON.stringify(USAGE_PAYLOAD), { status: 200 });
	}) as typeof fetch;
	return () => {
		globalThis.fetch = real;
	};
}

/** Resolve with `p`, or reject after `ms`: a hook that waits on the network fails the row, not the run. */
function withinMs<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} did not return within ${ms} ms`)), ms);
	});
	return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

interface Notice {
	level: string;
	text: string;
}

interface Harness {
	session: AgentSession;
	notes: Notice[];
	statuses: { key: string; text: string | undefined }[];
	dispose(): Promise<void>;
}

/** A UI stub that records notifications and status updates. Other UI methods are no-ops. */
function stubUI(notes: Notice[], statuses: { key: string; text: string | undefined }[]): any {
	const recorder = {
		notify(text: string, level: string = "info") {
			notes.push({ level, text });
		},
		setStatus(key: string, text: string | undefined) {
			statuses.push({ key, text });
		},
	};
	return new Proxy(recorder, {
		get: (target: any, prop) => (prop in target ? target[prop] : () => undefined),
	});
}

interface SessionOptions {
	settings?: Record<string, unknown>;
	/** Load tests/helpers/faux-priced.ts's prices and compaction-model.ts, in that order, before the extension. */
	compactionModel?: boolean;
	/** The usage endpoint never answers. */
	hangUsage?: boolean;
}

/**
 * A root pi session on a faux `provider`/`modelId`. `texts` are the scripted replies in
 * order; `costs` the dollars each finalized assistant message is priced at, in order.
 */
async function startSession(
	provider: string,
	modelId: string,
	texts: string[],
	costs: number[],
	options: SessionOptions = {},
): Promise<Harness> {
	const agentDir = tempDir("spend-pace-agent-");
	const cwd = tempDir("spend-pace-cwd-");
	const restoreFetch = stubUsageFetch(options.hangUsage === true);

	const handle = fauxProvider({ provider, models: [{ id: modelId, reasoning: false }] });
	handle.setResponses(texts.map((t) => fauxAssistantMessage(t)));
	const modelRuntime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: join(agentDir, "models.json"),
	});
	// The faux provider declares a fake API key, so the extension's usage refresh runs (against the stub).
	const keyed = { ...handle.provider, auth: { apiKey: { name: "test key", resolve: async () => ({ auth: { apiKey: "test-key" } }) } } };
	modelRuntime.registerNativeProvider(keyed as typeof handle.provider);
	const apiId = (handle as unknown as { api: string }).api;
	registerApiProvider({
		api: apiId,
		stream: (handle.provider as any).stream,
		streamSimple: (handle.provider as any).streamSimple,
	} as any, apiId);
	const model = modelRuntime.getModel(provider, modelId);
	if (!model) throw new Error(`faux model ${provider}/${modelId} not registered`);
	(globalThis as { __fauxCosts?: number[] }).__fauxCosts = [...costs];
	const settingsManager = SettingsManager.inMemory(options.settings ?? {});
	const extensions = [PRICER, ...(options.compactionModel ? [COMPACTION_MODEL] : []), EXTENSION];
	const loader = new DefaultResourceLoader({
		cwd,
		agentDir,
		additionalExtensionPaths: extensions,
		noSkills: true,
		noThemes: true,
		noPromptTemplates: true,
		noContextFiles: true,
		settingsManager,
	});
	await loader.reload();
	const created = await createAgentSession({
		cwd,
		model,
		thinkingLevel: "off",
		modelRuntime,
		resourceLoader: loader,
		tools: [],
		sessionManager: SessionManager.inMemory(cwd),
		settingsManager,
	});
	const notes: Notice[] = [];
	const statuses: { key: string; text: string | undefined }[] = [];
	await created.session.bindExtensions({ uiContext: stubUI(notes, statuses), mode: "tui" });
	return {
		session: created.session,
		notes,
		statuses,
		async dispose() {
			try {
				await disposeSessionLikeTheRuntime(created.session);
			} finally {
				unregisterApiProviders(apiId);
				restoreFetch();
			}
		},
	};
}

describe("S2 row 1: a turn records its cost once, as seat", () => {
	it("one opencode-go turn priced 0.01 appends one ledger row of 0.01, class seat", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["hi"], [0.01]);
		try {
			await h.session.prompt("hello", { source: "rpc" });
			const turns = readRows(dir).filter((r) => r.kind === "turn");
			expect(turns.map((r) => ({ cost: r.cost, cls: r.cls, model: r.model }))).toEqual([
				{ cost: 0.01, cls: "seat", model: GO_MODEL },
			]);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 2: typed and owner-mail input are owner; the next idle input is seat", () => {
	it("interactive and [owner, mail give owner; a later rpc prompt gives seat", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["a", "b", "c"], [0.01, 0.01, 0.01]);
		try {
			await h.session.prompt("typed at the terminal", { source: "interactive" });
			await h.session.prompt("[owner, $e] reply from chat", { source: "rpc" });
			await h.session.prompt("idle follow-up", { source: "rpc" });
			expect(readRows(dir).filter((r) => r.kind === "turn").map((r) => r.cls)).toEqual(["owner", "owner", "seat"]);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 3: PI_SUBAGENT_DEPTH of 1 or more is subagent", () => {
	it("a turn at depth 1 is recorded as subagent", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		const restoreDepth = setEnvForRow("PI_SUBAGENT_DEPTH", "1");
		const h = await startSession(GO, GO_MODEL, ["sub"], [0.01]);
		try {
			await h.session.prompt("from a parent", { source: "rpc" });
			expect(readRows(dir).filter((r) => r.kind === "turn").map((r) => r.cls)).toEqual(["subagent"]);
		} finally {
			await h.dispose();
			restoreDepth();
			restoreDir();
		}
	});
});

describe("S2 row 4: a provider other than opencode-go writes no row", () => {
	it("a turn on a faux-other provider leaves the ledger empty", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(OTHER, "other-1", ["elsewhere"], [0.5]);
		try {
			await h.session.prompt("hello", { source: "rpc" });
			expect(readRows(dir)).toEqual([]);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 5: compaction and cache-warm usage", () => {
	it("a fleet compaction's usage, emitted for this session, records one row of kind compaction", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["one"], [0.01]);
		try {
			// compaction-model.ts emits this after a fleet summary; the emission is driven here, since
			// pi's compact() is mocked process-wide by summary-ownership.test.ts.
			const pi = (globalThis as { __fauxPi?: { events: { emit(name: string, data: unknown): void } } }).__fauxPi!;
			pi.events.emit(FLEET_COMPACTION_EVENT, { sessionId: h.session.sessionManager.getSessionId(), usage: { cost: { total: 0.02 } } });
			const compactions = readRows(dir).filter((r) => r.kind === "compaction");
			expect(compactions.map((r) => r.cost)).toEqual([0.02]);
		} finally {
			await h.dispose();
			restore();
		}
	});

	it("a fleet compaction emitted for another session records nothing", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["one"], [0.01]);
		try {
			const pi = (globalThis as { __fauxPi?: { events: { emit(name: string, data: unknown): void } } }).__fauxPi!;
			pi.events.emit(FLEET_COMPACTION_EVENT, { sessionId: "some-other-session", usage: { cost: { total: 0.02 } } });
			expect(readRows(dir).filter((r) => r.kind === "compaction")).toEqual([]);
		} finally {
			await h.dispose();
			restore();
		}
	});

	it("a compaction that fell back to the session's own model records nothing", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		// The fleet seat is not registered in this runtime, so compaction-model.ts returns
		// unrunnable and pi compacts on the session's model (faux-other).
		const h = await startSession(OTHER, "other-1", ["one", "two", "summary of the session"], [0.5, 0.5], {
			settings: { compaction: { keepRecentTokens: 1000 } },
			compactionModel: true,
		});
		try {
			await h.session.prompt("x".repeat(8_000), { source: "rpc" });
			await h.session.prompt("y".repeat(8_000), { source: "rpc" });
			await h.session.compact();
			expect(h.session.sessionManager.getEntries().some((e) => e.type === "compaction")).toBe(true);
			expect(readRows(dir)).toEqual([]);
		} finally {
			await h.dispose();
			restore();
		}
	});

	it("a cache_warm usage entry records one row, kind cache_warm, once", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["first", "second", "third"], [0.01, 0.01, 0.01]);
		try {
			await h.session.prompt("one", { source: "rpc" });
			h.session.sessionManager.appendUsage("cache_warm", GO, GO_MODEL, {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03 },
			} as any);
			await h.session.prompt("two", { source: "rpc" });
			await h.session.prompt("three", { source: "rpc" });
			const warm = readRows(dir).filter((r) => r.kind === "cache_warm");
			expect(warm.map((r) => r.cost)).toEqual([0.03]);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 4b: a branch summary that ran on opencode-go records one row", () => {
	it("navigating the tree with a summary on opencode-go records the summary's cost", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["one", "two", "branch summary"], [0.01, 0.01]);
		try {
			await h.session.prompt("first", { source: "rpc" });
			await h.session.prompt("second", { source: "rpc" });
			const target = h.session.sessionManager.getEntries().find((e) => e.type === "message")!.id;
			await h.session.navigateTree(target, { summarize: true });
			const summary = h.session.sessionManager.getEntries().find((e) => e.type === "branch_summary") as any;
			expect(summary).toBeDefined();
			const branch = readRows(dir).filter((r) => r.kind === "branch_summary");
			expect(branch.map((r) => r.cost)).toEqual([summary.usage.cost.total]);
		} finally {
			await h.dispose();
			restore();
		}
	});

	it("a branch summary on another provider records nothing", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(OTHER, "other-1", ["one", "two", "branch summary"], [0.5, 0.5]);
		try {
			await h.session.prompt("first", { source: "rpc" });
			await h.session.prompt("second", { source: "rpc" });
			const target = h.session.sessionManager.getEntries().find((e) => e.type === "message")!.id;
			await h.session.navigateTree(target, { summarize: true });
			expect(h.session.sessionManager.getEntries().some((e) => e.type === "branch_summary")).toBe(true);
			expect(readRows(dir).filter((r) => r.kind === "branch_summary")).toEqual([]);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 6: two processes writing sum to the parts", () => {
	it("two bun -e children append 40 rows total; the sum is the sum of the parts", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const base = Date.parse("2026-12-04T12:00:00Z");
		const code = (idx: number) =>
			`const { recordSpend } = await import(${JSON.stringify(LEDGER_MODULE)});
			for (let i = 0; i < 20; i++) recordSpend(${JSON.stringify(dir)}, { t: ${base} + ${idx} * 100 + i, sid: "p${idx}", cls: "seat", model: "m", cost: ${idx === 0 ? 0.01 : 0.02}, kind: "turn" });`;
		const child = (idx: number) => Bun.spawn([process.execPath, "-e", code(idx)], { env: childEnv(), stdout: "ignore", stderr: "pipe" });
		const procs = [child(0), child(1)];
		const codes = await Promise.all(procs.map((p) => p.exited));
		expect(codes).toEqual([0, 0]);
		const rows = readRows(dir);
		expect(rows.length).toBe(40);
		const total = rows.reduce((sum, r) => sum + r.cost, 0);
		expect(total).toBeCloseTo(20 * 0.01 + 20 * 0.02, 9);
	});
});

describe("S2 row 1b: the usage refresh never holds a session start or a settle", () => {
	it("a usage fetch that never answers does not hold session start or a prompt", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await withinMs(startSession(GO, GO_MODEL, ["hi"], [0.01], { hangUsage: true }), 5_000, "session start");
		try {
			await withinMs(h.session.prompt("hello", { source: "rpc" }), 5_000, "a prompt's settle");
			expect(readRows(dir).filter((r) => r.kind === "turn").length).toBe(1);
		} finally {
			await h.dispose();
			restore();
		}
	});
});

describe("S2 row 7b: the status line follows the model", () => {
	it("off opencode-go the status is cleared; on it the status is the pace", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const other = await startSession(OTHER, "other-1", ["hi"], [0.5]);
		const go = await startSession(GO, GO_MODEL, ["hi"], [0.01]);
		try {
			const lastOther = other.statuses.filter((s) => s.key === "spend-pace").at(-1);
			expect(lastOther).toEqual({ key: "spend-pace", text: undefined });
			// The first reading is asynchronous: wait for the pace to replace the cleared status.
			const deadline = Date.now() + 3_000;
			while (!go.statuses.some((s) => s.key === "spend-pace" && typeof s.text === "string") && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 20));
			}
			const lastGo = go.statuses.filter((s) => s.key === "spend-pace").at(-1);
			expect(typeof lastGo?.text).toBe("string");
			expect(lastGo?.text?.startsWith("day $")).toBe(true);
		} finally {
			await other.dispose();
			await go.dispose();
			restore();
		}
	});
});

describe("S2 row 8: a bad anchor is reported once per episode, and the session runs", () => {
	it("a corrupt anchor.json gives one error notice across several settles", async () => {
		const dir = tempDir("spend-pace-ledger-");
		writeFileSync(join(dir, "anchor.json"), "{");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["one", "two"], [0.01, 0.01]);
		try {
			await h.session.prompt("first", { source: "rpc" });
			await h.session.prompt("second", { source: "rpc" });
			await new Promise((r) => setTimeout(r, 100));
			const errors = h.notes.filter((n) => n.text.startsWith("spend pace:"));
			expect(errors.map((n) => n.level)).toEqual(["error"]);
			expect(readRows(dir).filter((r) => r.kind === "turn").length).toBe(2);
		} finally {
			await h.dispose();
			restore();
		}
	});
});
