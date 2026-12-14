/**
 * The calibrated estimate: one allowance per window, read from the calibration
 * record, over ledger dollars in the table's trailing windows. No network and
 * no clock wait: the directory and `now` are arguments.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedQuotaSnapshot, refreshQuotaNow } from "../extensions/footer-session-id.ts";
import {
	METERED_PLANS,
	planMeter,
	readCalibrations,
	recordSpend,
	writeCalibration,
} from "../extensions/lib/spend-pace/index.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-estimate-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-14T10:00:00Z");
const HOUR = 3_600_000;
const DAY = 86_400_000;

function spend(dir: string, t: number, cost: number, plan: "openai" | "opencode-go" = "openai"): void {
	recordSpend(dir, {
		t, sid: "s-1", cls: "seat", model: "m", cost, kind: "turn", plan,
		seat: "fixture-seat", role: "seat", wo: null,
	});
}

describe("the openai footer row without a sign-in", () => {
	it("no key leaves no row and makes no fetch", async () => {
		const dir = tempDir();
		const real = globalThis.fetch;
		let fetches = 0;
		globalThis.fetch = (async () => {
			fetches += 1;
			throw new Error("unexpected fetch");
		}) as typeof fetch;
		try {
			await refreshQuotaNow(
				{
					model: { provider: "openai", id: "astra-1" },
					modelRegistry: { getApiKeyForProvider: async () => undefined },
				} as any,
				undefined,
			);
			expect(cachedQuotaSnapshot()).toBeUndefined();
			expect(fetches).toBe(0);
		} finally {
			globalThis.fetch = real;
		}
	});
});

describe("the plan's windows", () => {
	it("dollars are the plan's ledger sum over a trailing window, not another plan's or an older row", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 12.30);
		spend(dir, NOW - HOUR, 100, "opencode-go");
		spend(dir, NOW - 6 * HOUR, 4);
		spend(dir, NOW - 6 * DAY, 7); // inside 7d, outside 5h
		const meter = planMeter(dir, "openai", NOW);
		expect(meter.windows.map((w) => [w.name, w.label, w.dollars])).toEqual([
			["rolling", "5h", 12.30],
			["weekly", "7d", 23.30],
		]);
		expect(meter.calibratedAtMs).toBeNull();
	});

	it("an uncalibrated window shows its dollars and no percent or calibration time", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 6.40);
		expect(planMeter(dir, "openai", NOW).windows[0]).toEqual({
			name: "rolling", label: "5h", dollars: 6.40, percent: null, calibratedAtMs: null, capped: false,
		});
		expect(readCalibrations(dir, "openai")).toEqual({});
	});

	it("a second read sees rows appended after the first", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 1);
		expect(planMeter(dir, "openai", NOW).windows[0]!.dollars).toBe(1);
		spend(dir, NOW - HOUR + 1, 2);
		expect(planMeter(dir, "openai", NOW).windows[0]!.dollars).toBe(3);
	});

	it("a calibrated window's percent comes from its own stored allowance, and the newest calibration is the plan's", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 12.30);
		const rollingAt = NOW - 3 * HOUR;
		writeCalibration(dir, "openai", "rolling", {
			at: rollingAt, percent: 47, allowance: 12.30 * 100 / 47, ownerEvent: "$evt",
		});
		expect(planMeter(dir, "openai", NOW).windows).toEqual([
			{
				name: "rolling", label: "5h", dollars: 12.30, percent: 47, calibratedAtMs: rollingAt, capped: false,
			},
			{ name: "weekly", label: "7d", dollars: 12.30, percent: null, calibratedAtMs: null, capped: false },
		]);
		const weeklyAt = NOW - HOUR;
		writeCalibration(dir, "openai", "weekly", {
			at: weeklyAt, percent: 20, allowance: 100, ownerEvent: "$evt2",
		});
		const meter = planMeter(dir, "openai", NOW);
		expect(meter.windows[1]).toMatchObject({ percent: 12, calibratedAtMs: weeklyAt });
		expect(meter.calibratedAtMs).toBe(weeklyAt);
	});

	it("a window's span is read from the table, once", () => {
		const dir = tempDir();
		spend(dir, NOW - 5 * HOUR - 1, 1);
		const meter = planMeter(dir, "openai", NOW);
		expect(meter.windows[0]!.dollars).toBe(0);
		expect(meter.windows[1]!.dollars).toBe(1);
		expect(METERED_PLANS.openai.estimateWindows.map((w) => w.spanMs)).toEqual([5 * HOUR, 7 * DAY]);
	});
});

describe("calibration state", () => {
	it("writeCalibration replaces one window and the file whole", () => {
		const dir = tempDir();
		const a = { at: NOW - 2 * HOUR, percent: 30, allowance: 10, ownerEvent: "$a" };
		const b = { at: NOW - HOUR, percent: 40, allowance: 20, ownerEvent: "$b" };
		writeCalibration(dir, "openai", "rolling", a);
		writeCalibration(dir, "openai", "weekly", b);
		expect(readCalibrations(dir, "openai")).toEqual({ rolling: a, weekly: b });
		const c = { at: NOW, percent: 50, allowance: 30, ownerEvent: "$c" };
		writeCalibration(dir, "openai", "rolling", c);
		expect(readCalibrations(dir, "openai")).toEqual({ rolling: c, weekly: b });
		expect(readCalibrations(dir, "opencode-go")).toEqual({});
	});

	it("a malformed calibration file throws naming it, never reading a zero in its place", () => {
		const dir = tempDir();
		const file = join(dir, "calibration", "openai.json");
		mkdirSync(join(dir, "calibration"), { recursive: true });
		writeFileSync(file, JSON.stringify({ rolling: { at: NOW, percent: 47, allowance: 0, ownerEvent: "$evt" } }));
		expect(() => readCalibrations(dir, "openai")).toThrow(`spend pace: malformed calibration file ${file}`);
		expect(() => planMeter(dir, "openai", NOW)).toThrow(`spend pace: malformed calibration file ${file}`);
		writeFileSync(file, "{not json");
		expect(() => readCalibrations(dir, "openai")).toThrow();
		writeFileSync(file, JSON.stringify({ monthly: { at: NOW, percent: 47, allowance: 10, ownerEvent: "$evt" } }));
		expect(() => readCalibrations(dir, "openai")).toThrow(`spend pace: malformed calibration file ${file}`);
	});
});
