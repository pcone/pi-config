/**
 * Spend pace, measure only (plan § 4 S2). Real in-process pi sessions with the
 * real extension, on a faux provider named `opencode-go`. The usage endpoint is
 * stubbed on the global fetch: a complete reading by default, and a request that
 * never answers in the hang row. Any other fetch throws. Faux reports cost 0, so
 * tests/helpers/faux-priced.ts prices each assistant message from a queue. The
 * concurrency row spawns `bun -e` children, never pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { HOLD_IO_KEY } from "../extensions/spend-pace.ts";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import {
	GO,
	GO_MODEL,
	OTHER,
	readRows,
	removeTempDirs,
	startSession,
	tempDir,
	USAGE_PAYLOAD,
	withinMs,
} from "./helpers/spend-pace-session.ts";

const LEDGER_MODULE = join(import.meta.dir, "..", "extensions", "lib", "spend-pace", "ledger.ts");

// `.env.test` sets PI_SUBAGENT_DEPTH=1 for every run; these rows need the root session.
const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);
afterAll(removeTempDirs);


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

describe("an openai turn is recorded under its own plan", () => {
	it("one Astra turn priced 0.07 appends one openai ledger row of 0.07, kind turn", async () => {
		const dir = tempDir("spend-pace-ledger-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession("openai", "astra-1", ["hi"], [0.07]);
		try {
			await h.session.prompt("hello", { source: "rpc" });
			const turns = readRows(dir).filter((r) => r.kind === "turn");
			expect(turns).toMatchObject([{ plan: "openai", cost: 0.07, kind: "turn", model: "astra-1" }]);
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
			for (let i = 0; i < 20; i++) recordSpend(${JSON.stringify(dir)}, { t: ${base} + ${idx} * 100 + i, sid: "00000000-0000-4000-8000-${String(idx).padStart(12, "0")}", seat: "fixture-seat", role: "seat", wo: null, cls: "seat", model: "m", cost: ${idx === 0 ? 0.01 : 0.02}, kind: "turn", plan: "opencode-go" });`;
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
		// The clock sits inside USAGE_PAYLOAD's billing period, so the reading arms the pace whatever the date.
		const at = Date.parse(USAGE_PAYLOAD.usage.monthly.resetsAt) - 5 * 86_400_000;
		(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = {
			now: () => at,
			sleep: () => Promise.reject(new Error("row 7b: no hold expected")),
			random: () => 0,
		};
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
			expect(lastGo?.text?.startsWith("day ")).toBe(true);
		} finally {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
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
