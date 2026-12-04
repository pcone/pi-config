/**
 * Spend pace, measure only (plan § 4 S2, rows 1 to 6). Real in-process pi sessions
 * with the real extension, on a faux provider named `opencode-go`: no network and
 * no model call. Faux reports cost 0, so tests/helpers/faux-priced.ts prices each
 * assistant message from a queue. The concurrency row spawns `bun -e` children,
 * never pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { disposeSessionLikeTheRuntime } from "./helpers/session-teardown.ts";

const EXTENSION = join(import.meta.dir, "..", "extensions", "spend-pace.ts");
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

function stubUI(notes: { level: string; text: string }[]): any {
	const recorder = {
		notify(text: string, level: string = "info") {
			notes.push({ level, text });
		},
	};
	return new Proxy(recorder, {
		get: (target: any, prop) => (prop in target ? target[prop] : () => undefined),
	});
}

interface Harness {
	session: AgentSession;
	dispose(): Promise<void>;
}

/**
 * A root pi session on a faux `provider`/`modelId`. `texts` are the scripted
 * replies in order; `costs` are the dollars each finalized assistant message is
 * priced at, in order.
 */
async function startSession(
	provider: string,
	modelId: string,
	texts: string[],
	costs: number[],
	settings: Record<string, unknown> = {},
): Promise<Harness> {
	const agentDir = tempDir("spend-pace-agent-");
	const cwd = tempDir("spend-pace-cwd-");
	const handle = fauxProvider({ provider, models: [{ id: modelId, reasoning: false }] });
	handle.setResponses(texts.map((t) => fauxAssistantMessage(t)));
	const modelRuntime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: join(agentDir, "models.json"),
	});
	modelRuntime.registerNativeProvider(handle.provider);
	const model = modelRuntime.getModel(provider, modelId);
	if (!model) throw new Error(`faux model ${provider}/${modelId} not registered`);
	(globalThis as { __fauxCosts?: number[] }).__fauxCosts = [...costs];
	const settingsManager = SettingsManager.inMemory(settings);
	const loader = new DefaultResourceLoader({
		cwd,
		agentDir,
		additionalExtensionPaths: [PRICER, EXTENSION],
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
	await created.session.bindExtensions({ uiContext: stubUI([]), mode: "tui" });
	return {
		session: created.session,
		async dispose() {
			await disposeSessionLikeTheRuntime(created.session);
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

describe("S2 row 5: compaction and cache-warm usage each record one row", () => {
	it("a compaction records one row, kind compaction, at the compaction entry's own cost", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		// keepRecentTokens lowered so a short session has a cut point. The compaction itself
		// comes from tests/helpers/faux-priced.ts with cost 0.02: pi's default summary can
		// split a turn into two calls, and only one of them carries usage.
		const h = await startSession(GO, GO_MODEL, ["one", "two"], [0.01, 0.01], {
			compaction: { keepRecentTokens: 1000 },
		});
		(globalThis as { __fauxCompactionCost?: number }).__fauxCompactionCost = 0.02;
		try {
			await h.session.prompt("x".repeat(8_000), { source: "rpc" });
			await h.session.prompt("y".repeat(8_000), { source: "rpc" });
			await h.session.compact();
			const entry = h.session.sessionManager.getEntries().find((e) => e.type === "compaction") as any;
			expect(entry).toBeDefined();
			expect(entry.usage.cost.total).toBe(0.02);
			const compactions = readRows(dir).filter((r) => r.kind === "compaction");
			expect(compactions.map((r) => r.cost)).toEqual([0.02]);
		} finally {
			delete (globalThis as { __fauxCompactionCost?: number }).__fauxCompactionCost;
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
