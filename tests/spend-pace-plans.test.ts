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
import { goFooterSnapshot, openaiFooterSnapshot, planFooterSnapshot } from "../extensions/lib/spend-pace/source.ts";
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

function fakeRecorder() {
	const hooks = new Map<string, (event: any, ctx: any) => unknown>();
	const recorder = installRecorder(
		{
			on: (name: string, fn: (event: any, ctx: any) => unknown) => hooks.set(name, fn),
			events: { on: () => undefined },
			getSessionName: () => "test-seat",
		} as any,
		() => undefined,
	);
	return { hooks, recorder };
}

describe("the metered-plan table", () => {
	it("the Go row holds its providers, usage auth, allowance, reading source and windows", () => {
		expect(planForProvider(GO)).toEqual({
			name: "opencode-go",
			providers: ["opencode-go"],
			usageAuthProvider: "opencode-go",
			allowance: { rolling: 40, weekly: 100, monthly: 200 },
			readingSource: "opencode-go",
			paceWindow: "monthly",
			requiredWindows: ["rolling", "weekly", "monthly"],
			maxAgeMs: 5 * 60_000,
			hasFooterRow: true,
			capErrors: [],
		});
	});

	it("the table holds opencode-go, openai (via openai-codex usage), claude and gemini — never agy-3p", () => {
		expect(Object.keys(METERED_PLANS)).toEqual(["opencode-go", "openai", "claude", "gemini"]);
		expect(planForProvider("openai")).toEqual({
			name: "openai",
			providers: ["openai"],
			usageAuthProvider: "openai-codex",
			allowance: {},
			readingSource: "openai-codex",
			paceWindow: "weekly",
			requiredWindows: ["weekly"],
			maxAgeMs: 30 * 60_000,
			hasFooterRow: true,
			capErrors: [/subscription_sharing_usage_limit_exceeded/, /subscription_sharing_usage_unavailable/],
			sweepLabel: "GPT",
		});
		expect("agy-3p" in METERED_PLANS).toBe(false);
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
		const { hooks } = fakeRecorder();
		expect(() =>
			hooks.get("message_end")!(
				{ message: { role: "assistant", provider: OTHER, model: "faux-other", usage: { cost: { total: 0.07 } } } },
				{},
			),
		).not.toThrow();
	});

	it("a non-metered cache refresh and branch summary write nothing", () => {
		const dir = tempDir("spend-pace-plans-warm-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		try {
			const { hooks, recorder } = fakeRecorder();
			const entries: unknown[] = [];
			const ctx = { sessionManager: { getSessionId: () => "s", getEntries: () => entries } };
			hooks.get("session_start")!({}, ctx);
			entries.push({
				type: "usage",
				kind: "cache_warm",
				provider: OTHER,
				model: "faux-other",
				timestamp: new Date(NOW).toISOString(),
				usage: { cost: { total: 0.07 } },
			});
			recorder.scanWarm(ctx as any);
			hooks.get("session_tree")!(
				{ summaryEntry: { usage: { cost: { total: 0.07 } } }, fromExtension: false },
				{ model: { provider: OTHER, id: "faux-other" } },
			);
			expect(readRows(dir)).toEqual([]);
		} finally {
			restore();
		}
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

	it("planOf reads a named plan and the plan of a plan-less row", () => {
		expect(planOf(attributed(NOW - 1000, "opencode-go"))).toBe("opencode-go");
		const { plan: _plan, ...planless } = attributed(NOW - 1000);
		expect(planOf(planless)).toBe("opencode-go");
	});
});

describe("the footer row source", () => {
	it("planFooterSnapshot dispatches Go and openai rows from stored anchors, and returns undefined for non-footer plans", async () => {
		const dir = ledgerDir();
		seedAnchor(dir, NOW - 1000);
		writeAnchor(join(dir, "plans", "openai"), {
			at: NOW - 1000,
			weekly: { percent: 67, resetsAtMs: NOW + 4 * DAY_MS },
		});
		const goSnap = await planFooterSnapshot(dir, "opencode-go", NOW, "go-key");
		expect(goSnap?.provider).toBe("opencode-go");
		expect(goSnap?.parts).toMatchObject([
			{ kind: "window", label: "5h", usedPct: 1 },
			{ kind: "window", label: "7d", usedPct: 17 },
			{ kind: "window", label: "mo", usedPct: 52 },
		]);
		const oaSnap = await planFooterSnapshot(dir, "openai", NOW, "codex-key");
		expect(oaSnap?.provider).toBe("openai");
		expect(oaSnap?.parts).toMatchObject([{ kind: "window", label: "7d", usedPct: 67 }]);
		expect(await planFooterSnapshot(dir, "claude", NOW, "k")).toBeUndefined();
		expect(await planFooterSnapshot(dir, "gemini", NOW, "k")).toBeUndefined();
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

	it("refreshQuotaNow still fetches for a descriptor no plan names", async () => {
		const dir = ledgerDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const real = globalThis.fetch;
		let fetches = 0;
		globalThis.fetch = (async () => {
			fetches += 1;
			return new Response(
				JSON.stringify({
					limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: "100", used: "18", remaining: "82", resetTime: "2030-01-01T00:00:00Z" } }],
					usages: { limit_5h: { used_ratio: 0.18, reset_time: "2030-01-01T00:00:00Z" }, limit_month_total: { used_ratio: 0.11, reset_time: "2030-02-01T00:00:00Z" }, limit_month_code: { used_ratio: 0.11, reset_time: "2030-02-01T00:00:00Z" } },
				}),
				{ status: 200 },
			);
		}) as typeof fetch;
		try {
			await refreshQuotaNow(
				{ model: { provider: "kimi-coding" }, modelRegistry: { getApiKeyForProvider: async () => "kimi-key" } } as any,
				undefined,
			);
			expect(fetches).toBe(1);
			expect(cachedQuotaSnapshot()?.provider).toBe("kimi-coding");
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

	it("a table with no Go row fails by name, not with a TypeError", () => {
		const table = METERED_PLANS as Record<string, unknown>;
		const row = table["opencode-go"];
		try {
			delete table["opencode-go"];
			expect(() => planDollarsPerPercent("rolling")).toThrow("spend pace: no plan for opencode-go");
		} finally {
			table["opencode-go"] = row;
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
		recordSpend(dir, { t: NOW - 1000, sid: "s", cls: "seat", model: "m", cost: 1, kind: "turn", plan: "opencode-go", seat: "x", role: "seat", wo: null });
		const out: string[] = [];
		const code = runCli(["status"], {
			dir,
			claudeLimits: join(dir, "rate-limits.json"),
			now: NOW,
			out: (l) => out.push(l),
			err: () => undefined,
		});
		expect(code).toBe(0);
		expect(out.some((l) => /^plan\b/i.test(l))).toBe(false);
		expect(out.filter((l) => l.startsWith("implied"))).toEqual([
			"implied monthly: no data, plan $2.00 per percent",
			"implied rolling: no data, plan $0.40 per percent",
			"implied skipped: 0 reading pairs before 2026-12-04T00:00:00.000Z",
		]);
	});

	it("the bin's status output carries no plan line either", () => {
		const dir = ledgerDir();
		seedAnchor(dir, NOW - 1000);
		recordSpend(dir, { t: NOW - 1000, sid: "s", cls: "seat", model: "m", cost: 1, kind: "turn", plan: "opencode-go", seat: "x", role: "seat", wo: null });
		const home = ledgerDir();
		const bin = join(import.meta.dir, "..", "bin", "spend-pace");
		const p = Bun.spawnSync([bin, "status"], { env: { ...childEnv(), SPEND_PACE_DIR: dir, HOME: home } });
		expect(p.exitCode).toBe(0);
		const text = new TextDecoder().decode(p.stdout);
		expect(text.split("\n").some((l) => /^plan\b/i.test(l))).toBe(false);
		expect(text).toContain("implied rolling: no data, plan $0.40 per percent");
	});
});
