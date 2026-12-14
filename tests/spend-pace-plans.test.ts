/**
 * WO-jerry-spend-plan-table: one table of metered plans behind the recorder, the ledger
 * row and the footer's row source. The session rows drive real in-process pi sessions;
 * the rest drive the library entry points and the CLI.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedQuotaSnapshot, refreshQuotaNow } from "../extensions/footer-session-id.ts";
import { goSnapshot } from "../extensions/lib/quota.ts";
import { installRecorder } from "../extensions/lib/spend-recorder.ts";
import {
	DAY_MS,
	Ledger,
	planDollarsPerPercent,
	METERED_PLANS,
	planForProvider,
	recordSpend,
	runCli,
	writeAnchor,
} from "../extensions/lib/spend-pace/index.ts";
import { planOf } from "../extensions/lib/spend-pace/ledger.ts";
import { goFooterSnapshot, METERED_FOOTER_ROWS } from "../extensions/lib/spend-pace/source.ts";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { GO, GO_MODEL, OTHER, readRows, startSession, tempDir } from "./helpers/spend-pace-session.ts";

const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);

const roots: string[] = [];
function ledgerDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-plans-"));
	roots.push(dir);
	mkdirSync(join(dir, "ledger"), { recursive: true });
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const DAY0 = Date.parse("2026-12-04T00:00:00Z");
const NOW = Date.parse("2026-12-04T10:00:00Z");
const RENEWAL = Date.parse("2026-12-16T21:19:11Z");
const SEGMENT = "2026-12-04.jsonl";
const line = (obj: unknown) => `\n${JSON.stringify(obj)}\n`;
const attributed = (t: number, plan?: string) => ({
	t,
	sid: "s-1",
	cls: "seat",
	model: "m",
	cost: 0.75,
	kind: "turn",
	...(plan === undefined ? {} : { plan }),
	seat: "fixture-seat",
	role: "seat",
	wo: null,
});

function runReport(dir: string, now = NOW) {
	const out: string[] = [];
	const err: string[] = [];
	const code = runCli(["report", "--since", "2026-12-04", "--until", "2026-12-04", "--json"], {
		dir,
		claudeLimits: join(dir, "rate-limits.json"),
		now,
		out: (l) => out.push(l),
		err: (l) => err.push(l),
	});
	return { code, err, report: JSON.parse(out[0]!) };
}

function seedAnchor(dir: string, at = NOW): void {
	writeAnchor(dir, {
		at,
		rolling: { percent: 1, resetsAtMs: at + 4 * 3_600_000 },
		weekly: { percent: 17, resetsAtMs: at + 3 * 86_400_000 },
		monthly: { percent: 52, resetsAtMs: RENEWAL },
	});
}

describe("the metered-plan table", () => {
	it("the Go row holds its providers, allowance, row source and estimate windows", () => {
		expect(planForProvider(GO)).toEqual({
			name: "opencode-go",
			providers: ["opencode-go"],
			allowance: { rolling: 40, weekly: 100, monthly: 200 },
			rowSource: "anchor",
			estimateWindows: [],
		});
	});

	it("a provider no row names, including no provider, has no plan", () => {
		expect(planForProvider(OTHER)).toBeUndefined();
		expect(planForProvider(undefined)).toBeUndefined();
	});

	it("every provider in every row maps back to that row's plan", () => {
		for (const [name, row] of Object.entries(METERED_PLANS)) {
			for (const provider of row.providers) expect(planForProvider(provider)?.name).toBe(name);
		}
	});
});

describe("the recorder's plan", () => {
	it("a Go turn appends a row with its plan and the same cost, kind and class", async () => {
		const dir = tempDir("spend-pace-plans-go-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["hi"], [0.07]);
		try {
			await h.session.prompt("hello", { source: "rpc" });
			const turns = readRows(dir).filter((r) => r.kind === "turn");
			expect(turns).toMatchObject([{ plan: "opencode-go", cost: 0.07, kind: "turn", cls: "seat" }]);
		} finally {
			await h.dispose();
			restore();
		}
	});

	it("a turn on a non-metered provider records nothing", async () => {
		const dir = tempDir("spend-pace-plans-other-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(OTHER, "faux-other", ["hi"], [0.07]);
		try {
			await h.session.prompt("hello", { source: "rpc" });
			expect(readRows(dir)).toEqual([]);
		} finally {
			await h.dispose();
			restore();
		}
		// A pi session swallows a hook's throw, so the row alone cannot tell an ignored
		// provider from a crashed handler. The hook must also decline the event directly.
		const hooks = new Map<string, (event: unknown, ctx: unknown) => unknown>();
		installRecorder(
			{
				on: (name: string, fn: (event: unknown, ctx: unknown) => unknown) => hooks.set(name, fn),
				events: { on: () => undefined },
				getSessionName: () => "test-seat",
			} as any,
			() => undefined,
		);
		expect(() =>
			hooks.get("message_end")!(
				{ message: { role: "assistant", provider: OTHER, model: "faux-other", usage: { cost: { total: 0.07 } } } },
				{},
			),
		).not.toThrow();
	});

	it("recordSpend refuses a plan the table does not name, including an omitted one", () => {
		const dir = ledgerDir();
		const base = { t: NOW, sid: "s", cls: "seat" as const, model: "m", cost: 0.5, kind: "turn", seat: "x", role: "seat", wo: null };
		expect(() => recordSpend(dir, { ...base, plan: "nope" as never })).toThrow("spend pace: ledger row names no plan (nope)");
		expect(() => recordSpend(dir, base as never)).toThrow("spend pace: ledger row names no plan (undefined)");
		expect(readRows(dir)).toEqual([]);
	});
});

describe("the ledger row's plan", () => {
	it("a pre-table attributed line reads as a Go leaf, not malformed", () => {
		const dir = ledgerDir();
		appendFileSync(join(dir, "ledger", SEGMENT), line(attributed(NOW - 1000)));
		seedAnchor(dir);
		const parsed = new Ledger(dir).parsed(DAY0, DAY0 + DAY_MS);
		expect(parsed[0]?.variant).toBe("attributed");
		expect(planOf(parsed[0]!.row)).toBe("opencode-go");
		const { code, report } = runReport(dir);
		expect(code).toBe(0);
		expect(report.leaves).toMatchObject([{ seat: "fixture-seat", dollars: 0.75 }]);
		expect(report.buckets.find((b: { name: string }) => b.name === "malformed").dollars).toBe(0);
	});

	it("an unknown plan is malformed, and its cost still sums", () => {
		const dir = ledgerDir();
		appendFileSync(join(dir, "ledger", SEGMENT), line(attributed(NOW - 1000, "nope")));
		seedAnchor(dir);
		const parsed = new Ledger(dir).parsed(DAY0, DAY0 + DAY_MS);
		expect(parsed[0]?.variant).toBe("malformed");
		expect(planOf(parsed[0]!.row)).toBeUndefined();
		const { code, report } = runReport(dir);
		expect(code).toBe(0);
		expect(report.buckets.find((b: { name: string }) => b.name === "malformed")).toMatchObject({ dollars: 0.75, rows: 1 });
		expect(report.ledgerSum).toBe(0.75);
		expect(report.reconciled).toBe(true);
	});
});

describe("the footer row source", () => {
	it("the anchor reader is the Go snapshot function", () => {
		expect(METERED_FOOTER_ROWS.anchor).toBe(goFooterSnapshot);
	});

	it("refreshQuotaNow reads a fresh Go anchor with no fetch and renders its parts", async () => {
		const dir = ledgerDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const at = Date.now() - 1000;
		const anchor = {
			at,
			rolling: { percent: 1, resetsAtMs: at + 4 * 3_600_000 },
			weekly: { percent: 17, resetsAtMs: at + 3 * 86_400_000 },
			monthly: { percent: 52, resetsAtMs: at + 30 * 86_400_000 },
		};
		writeAnchor(dir, anchor);
		const real = globalThis.fetch;
		let fetches = 0;
		globalThis.fetch = (async () => {
			fetches += 1;
			throw new Error("unexpected fetch");
		}) as typeof fetch;
		try {
			await refreshQuotaNow(
				{ model: { provider: GO }, modelRegistry: { getApiKeyForProvider: async () => "key" } } as any,
				undefined,
			);
			expect(fetches).toBe(0);
			expect(cachedQuotaSnapshot()).toEqual(goSnapshot(anchor));
		} finally {
			globalThis.fetch = real;
			restore();
		}
	});
});

describe("calibration reads the table", () => {
	it("the Go allowance gives 0.40, 1.00 and 2.00 dollars per percent", () => {
		expect(planDollarsPerPercent("rolling")).toBeCloseTo(0.4, 9);
		expect(planDollarsPerPercent("weekly")).toBeCloseTo(1.0, 9);
		expect(planDollarsPerPercent("monthly")).toBeCloseTo(2.0, 9);
	});

	it("a window the plan does not state throws naming the plan and window", () => {
		// Bun runs files sequentially; restore the shared table in finally.
		const allowance = METERED_PLANS["opencode-go"].allowance as Record<string, number | undefined>;
		const original = allowance.monthly;
		try {
			delete allowance.monthly;
			expect(() => planDollarsPerPercent("monthly")).toThrow("spend pace: the opencode-go plan states no monthly allowance");
		} finally {
			allowance.monthly = original;
		}
	});

	it("the per-percent rate derives from the table, not a second copy of the numbers", () => {
		const allowance = METERED_PLANS["opencode-go"].allowance as Record<string, number | undefined>;
		const original = allowance.weekly;
		try {
			allowance.weekly = 101;
			expect(planDollarsPerPercent("weekly")).toBeCloseTo(1.01, 9);
		} finally {
			allowance.weekly = original;
		}
	});
});

describe("the CLI is unchanged", () => {
	it("status on a fixture prints no plan line and the same rate lines", () => {
		const dir = ledgerDir();
		seedAnchor(dir, NOW - 1000);
		const out: string[] = [];
		const code = runCli(["status"], {
			dir,
			claudeLimits: join(dir, "rate-limits.json"),
			now: NOW,
			out: (l) => out.push(l),
			err: () => undefined,
		});
		expect(code).toBe(0);
		expect(out.join("\n")).not.toMatch(/plan/i);
		expect(out.filter((l) => l.startsWith("implied"))).toEqual(["implied: no ledger rows"]);
	});

	it("the bin's status output carries no plan line either", () => {
		const dir = ledgerDir();
		seedAnchor(dir, NOW - 1000);
		const home = ledgerDir();
		const bin = join(import.meta.dir, "..", "bin", "spend-pace");
		const p = Bun.spawnSync([bin, "status"], { env: { ...childEnv(), SPEND_PACE_DIR: dir, HOME: home } });
		expect(p.exitCode).toBe(0);
		expect(new TextDecoder().decode(p.stdout)).not.toMatch(/plan/i);
	});
});
