/**
 * The plan's cap: the recorder's registered `message_end` hook writes it, the
 * meter reads it, and the row and `status` show it. Clocks and directories are
 * arguments below the hook; the hook row checks its own `Date.now()` window.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedQuotaSnapshot, refreshQuotaNow } from "../extensions/footer-session-id.ts";
import { renderQuotaSnapshot } from "../extensions/lib/quota.ts";
import { setWarnSink } from "../extensions/lib/safe-notify.ts";
import {
	CAP_MISS_UNDER,
	goFooterSnapshot,
	Ledger,
	METERED_PLANS,
	openaiFooterSnapshot,
	planMeter,
	readCap,
	recordSpend,
	runCli,
	writeAnchor,
	writeCalibration,
	writeCap,
	type Cap,
} from "../extensions/lib/spend-pace/index.ts";
import { installRecorder } from "../extensions/lib/spend-recorder.ts";
import { scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-cap-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-14T10:00:00Z");
const HOUR = 3_600_000;
const DAY = 86_400_000;
const EXCEEDED = "subscription_sharing_usage_limit_exceeded";
const UNAVAILABLE = "subscription_sharing_usage_unavailable";
const plain = { fg: (_color: string, text: string) => text };
const iso = (ms: number) => new Date(ms).toISOString();

function spend(dir: string, t: number, cost: number, plan: "openai" | "opencode-go" = "openai"): void {
	recordSpend(dir, {
		t, sid: "s-1", cls: "seat", model: "astra-1", cost, kind: "turn", plan,
		seat: "fixture-seat", role: "seat", wo: null,
	});
}

function assistant(provider: string, errorMessage?: string, model = "astra-1", stopReason = "error") {
	return {
		role: "assistant", provider, model, stopReason, usage: { cost: { total: 0.25 } },
		...(errorMessage === undefined ? {} : { errorMessage }),
	};
}

/** The recorder as pi registers it, driven through its one `message_end` hook. */
function withHook(dir: string): { emit: (message: unknown) => void; done: () => void } {
	const hooks = new Map<string, (...args: any[]) => unknown>();
	const pi = {
		on: (name: string, fn: (...args: any[]) => unknown) => hooks.set(name, fn),
		events: { on: () => undefined },
		getSessionName: () => "test-seat",
	};
	const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
	const restoreEnv = scrubSubagentEnv();
	installRecorder(pi as any, () => undefined);
	return {
		emit: (message) => hooks.get("message_end")!({ message }, {}),
		done: () => { restoreEnv(); restoreDir(); },
	};
}

function rawCap(dir: string, plan = "openai"): Cap | undefined {
	const file = join(dir, "cap", `${plan}.json`);
	return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Cap : undefined;
}

function capAt(dir: string, at: number, estimates: Partial<Record<"rolling" | "weekly", number>>, miss: Cap["miss"] = null): Cap {
	const cap: Cap = { at, estimates, miss };
	writeCap(dir, "openai", cap);
	return cap;
}

function noFetch(): () => void {
	const real = globalThis.fetch;
	globalThis.fetch = (async () => { throw new Error("unexpected fetch"); }) as typeof fetch;
	return () => { globalThis.fetch = real; };
}

async function refreshOpenai(): Promise<void> {
	await refreshQuotaNow(
		{ model: { provider: "openai", id: "astra-1" }, modelRegistry: { getApiKeyForProvider: async () => "key" } } as any,
		undefined,
	);
}

function statusLines(dir: string, now: number): string[] {
	const out: string[] = [];
	const code = runCli(["status"], {
		dir, claudeLimits: join(dir, "rate-limits.json"), now,
		out: (line) => out.push(line), err: () => undefined,
	});
	expect(code).toBe(0);
	return out;
}

describe("the plan table's cap patterns", () => {
	it("the openai row lists both patterns and the Go row lists none; both match error text, not model", () => {
		expect(METERED_PLANS.openai.capErrors.map(String)).toEqual([
			`/subscription_sharing_usage_limit_exceeded/`, `/subscription_sharing_usage_unavailable/`,
		]);
		expect(METERED_PLANS["opencode-go"].capErrors).toEqual([]);
		for (const [i, text] of [EXCEEDED, UNAVAILABLE].entries()) {
			const dir = tempDir();
			const h = withHook(dir);
			try {
				h.emit(assistant("openai", `request failed: ${text}`, `model-${i}`));
				expect(rawCap(dir)?.at).toBeGreaterThan(0);
			} finally {
				h.done();
			}
		}
		const go = tempDir();
		const h = withHook(go);
		try {
			h.emit(assistant("opencode-go", `request failed: ${EXCEEDED}`));
			expect(existsSync(join(go, "cap", "opencode-go.json"))).toBe(false);
			expect(new Ledger(go).rows(Date.now() - HOUR, Date.now() + HOUR)).toHaveLength(1);
		} finally {
			h.done();
		}
	});
});

describe("the recorder's cap write", () => {
	it("a refused openai message records the cap with the windows' estimates and still records its turn row", () => {
		const dir = tempDir();
		const at = Date.now();
		spend(dir, at - HOUR, 6);
		writeCalibration(dir, "openai", "rolling", { at: at - HOUR, percent: 60, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: at - HOUR, percent: 88, allowance: 6 * 100 / 88, ownerEvent: "$w" });
		const before = Date.now();
		const h = withHook(dir);
		try {
			h.emit(assistant("openai", `request failed: ${EXCEEDED}`));
		} finally {
			h.done();
		}
		const after = Date.now();
		const cap = rawCap(dir);
		expect(cap?.at).toBeGreaterThanOrEqual(before);
		expect(cap?.at).toBeLessThanOrEqual(after);
		expect(cap).toEqual({
			at: cap!.at,
			estimates: { rolling: 60, weekly: 88 },
			miss: { window: "weekly", estimate: 88, gap: 12 },
		});
		expect(readCap(dir, "openai")).toEqual(cap);
		const rows = new Ledger(dir).rows(before, after + 1);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ cost: 0.25, kind: "turn", plan: "openai" });
	});

	it("an assistant error with another message writes no cap", () => {
		const dir = tempDir();
		const h = withHook(dir);
		try {
			h.emit(assistant("openai", "rate_limit_exceeded"));
		} finally {
			h.done();
		}
		expect(existsSync(join(dir, "cap"))).toBe(false);
		expect(new Ledger(dir).rows(Date.now() - HOUR, Date.now() + HOUR)).toHaveLength(1);
	});

	it("a non-error assistant message carrying cap text writes no cap", () => {
		const dir = tempDir();
		const h = withHook(dir);
		try {
			h.emit(assistant("openai", `request failed: ${EXCEEDED}`, "astra-1", "aborted"));
		} finally {
			h.done();
		}
		expect(existsSync(join(dir, "cap"))).toBe(false);
		expect(new Ledger(dir).rows(Date.now() - HOUR, Date.now() + HOUR)).toHaveLength(1);
	});

	it("a failed cap write itself warns once as an error and leaves the turn row", () => {
		const dir = tempDir();
		const capDir = join(dir, "cap");
		mkdirSync(capDir);
		const warnings: { text: string; level: string }[] = [];
		setWarnSink((text, level) => warnings.push({ text, level }));
		chmodSync(capDir, 0o500);
		try {
			const h = withHook(dir);
			try {
				h.emit(assistant("openai", `request failed: ${EXCEEDED}`));
			} finally {
				h.done();
			}
		} finally {
			chmodSync(capDir, 0o700);
			setWarnSink(undefined);
		}
		expect(warnings).toHaveLength(1);
		expect(warnings[0]!.level).toBe("error");
		const rows = new Ledger(dir).rows(Date.now() - HOUR, Date.now() + HOUR);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ cost: 0.25, kind: "turn", plan: "openai" });
	});

	it("a failed cap read warns once as an error and leaves the turn row", () => {
		const dir = tempDir();
		writeFileSync(join(dir, "cap"), "blocked");
		const warnings: { text: string; level: string }[] = [];
		setWarnSink((text, level) => warnings.push({ text, level }));
		try {
			const h = withHook(dir);
			try {
				h.emit(assistant("openai", `request failed: ${EXCEEDED}`));
			} finally {
				h.done();
			}
		} finally {
			setWarnSink(undefined);
		}
		expect(warnings).toHaveLength(1);
		expect(warnings[0]!.level).toBe("error");
		const rows = new Ledger(dir).rows(Date.now() - HOUR, Date.now() + HOUR);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ cost: 0.25, kind: "turn", plan: "openai" });
	});
});

describe("the cap outranks the estimate", () => {
	it("a 96% estimate under a 10-minute-old cap renders 5h:cap while the meter still reads 96", async () => {
		const dir = tempDir();
		const at = Date.now();
		spend(dir, at - HOUR, 9.6);
		writeCalibration(dir, "openai", "rolling", { at: at - HOUR, percent: 96, allowance: 10, ownerEvent: "$evt" });
		capAt(dir, at, { rolling: 96 });
		const meter = planMeter(dir, "openai", at + 10 * 60_000);
		expect(meter.windows[0]).toMatchObject({ percent: 96, capped: true, calibratedAtMs: at - HOUR });

		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		const noNet = noFetch();
		try {
			await refreshOpenai();
			expect(cachedQuotaSnapshot()?.parts).toEqual([
				{ kind: "window", label: "5h", capped: true, dropOrder: 0 },
				{ kind: "window", label: "7d", capped: true, dropOrder: 1 },
				{ kind: "tier", text: "cal 1h ago", dropOrder: 2 },
			]);
			const row = renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "astra-1", 200, plain);
			expect(row).toBe("5h:cap 7d:cap · cal 1h ago");
			expect(row).not.toContain("~");
			expect(row).not.toContain("96%");
		} finally {
			noNet();
			restoreDir();
		}
	});

	it("the 5-hour cap passes with its window while the weekly cap still holds", async () => {
		const dir = tempDir();
		const at = Date.now();
		spend(dir, at + 4 * HOUR, 9.6);
		writeCalibration(dir, "openai", "rolling", { at: at - HOUR, percent: 96, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: at - HOUR, percent: 96, allowance: 10, ownerEvent: "$w" });
		capAt(dir, at, { rolling: 96, weekly: 96 });
		const meter = planMeter(dir, "openai", at + 5 * HOUR);
		expect(meter.windows.map((w) => w.capped)).toEqual([false, true]);
		expect(meter.windows[0]!.percent).toBe(96);
		const snapshot = await openaiFooterSnapshot(dir, at + 5 * HOUR, "key");
		expect(snapshot?.parts).toEqual([
			{ kind: "window", label: "5h", usedPct: 96, estimated: true, dropOrder: 0 },
			{ kind: "window", label: "7d", capped: true, dropOrder: 1 },
			{ kind: "tier", text: "cal 6h ago", dropOrder: 2 },
		]);
		expect(renderQuotaSnapshot(snapshot, "openai", "astra-1", 200, plain)).toBe("5h:~96% 7d:cap · cal 6h ago");
	});

	it("the cached row shows the estimate again through refreshQuotaNow after the 5-hour cap passes", async () => {
		const dir = tempDir();
		const at = Date.now();
		spend(dir, at - HOUR, 9.6);
		writeCalibration(dir, "openai", "rolling", { at: at - HOUR, percent: 96, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: at - HOUR, percent: 96, allowance: 10, ownerEvent: "$w" });
		capAt(dir, at - 5 * HOUR - 1000, { rolling: 96, weekly: 96 });

		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		const noNet = noFetch();
		try {
			await refreshOpenai();
			expect(cachedQuotaSnapshot()?.parts).toEqual([
				{ kind: "window", label: "5h", usedPct: 96, estimated: true, dropOrder: 0 },
				{ kind: "window", label: "7d", capped: true, dropOrder: 1 },
				{ kind: "tier", text: "cal 1h ago", dropOrder: 2 },
			]);
			expect(renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "astra-1", 200, plain)).toBe("5h:~96% 7d:cap · cal 1h ago");
		} finally {
			noNet();
			restoreDir();
		}
	});

	it("an uncalibrated cap has no miss and keeps the dollars in the row and status", async () => {
		const dir = tempDir();
		spend(dir, Date.now() - HOUR, 6.40);
		const h = withHook(dir);
		try {
			h.emit(assistant("openai", `request failed: ${UNAVAILABLE}`));
		} finally {
			h.done();
		}
		const cap = rawCap(dir);
		expect(cap?.estimates).toEqual({});
		expect(cap?.miss).toBeNull();
		const meter = planMeter(dir, "openai", cap!.at + 60_000);
		expect(meter.miss).toBeNull();
		expect(meter.windows[0]!.capped).toBe(true);

		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		const noNet = noFetch();
		try {
			await refreshOpenai();
			expect(cachedQuotaSnapshot()?.parts).toEqual([
				{ kind: "window", label: "5h", capped: true, dropOrder: 0 },
				{ kind: "window", label: "7d", capped: true, dropOrder: 1 },
			]);
			expect(renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "astra-1", 200, plain)).toBe("5h:cap 7d:cap");
		} finally {
			noNet();
			restoreDir();
		}
		const lines = statusLines(dir, cap!.at + 20 * 60_000);
		// The refused turn's own cost is still in the ledger: $6.40 + $0.25.
		expect(lines).toContain(`openai 5h: cap since ${iso(cap!.at)}, 20m ago; uncalibrated, $6.65 spent`);
		expect(lines).toContain(`openai 7d: cap since ${iso(cap!.at)}, 20m ago; uncalibrated, $6.65 spent`);
		expect(lines.some((line) => line.startsWith("miss:"))).toBe(false);
	});
});

describe("the calibration miss", () => {
	it("the highest estimate at cap time names the miss and its gap, and a later calibration does not rewrite it", () => {
		const dir = tempDir();
		const at = Date.now();
		spend(dir, at - HOUR, 6);
		writeCalibration(dir, "openai", "rolling", { at: at - HOUR, percent: 60, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: at - HOUR, percent: 88, allowance: 6 * 100 / 88, ownerEvent: "$w" });
		const h = withHook(dir);
		try {
			h.emit(assistant("openai", `request failed: ${EXCEEDED}`));
		} finally {
			h.done();
		}
		const cap = rawCap(dir);
		expect(cap?.estimates).toEqual({ rolling: 60, weekly: 88 });
		expect(cap?.miss).toEqual({ window: "weekly", estimate: 88, gap: 12 });
		writeCalibration(dir, "openai", "rolling", { at: Date.now(), percent: 100, allowance: 6, ownerEvent: "$later" });
		expect(readCap(dir, "openai")).toEqual(cap);
	});

	it("no miss at or above 90, including exactly 90", () => {
		expect(CAP_MISS_UNDER).toBe(90);
		for (const [percent, dollars] of [[90, 9], [92, 9.2]] as const) {
			const dir = tempDir();
			const at = Date.now();
			spend(dir, at - HOUR, dollars);
			writeCalibration(dir, "openai", "rolling", {
				at: at - HOUR, percent, allowance: dollars * 100 / percent, ownerEvent: "$evt",
			});
			const h = withHook(dir);
			try {
				h.emit(assistant("openai", `request failed: ${EXCEEDED}`));
			} finally {
				h.done();
			}
			expect(rawCap(dir)?.miss).toBeNull();
		}
	});
});

describe("status", () => {
	it("prints the cap line and miss, then drops the miss once the window's cap has passed", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 9.6);
		writeCalibration(dir, "openai", "rolling", { at: NOW - HOUR, percent: 96, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: NOW - HOUR, percent: 88, allowance: 9.6 * 100 / 88, ownerEvent: "$w" });
		capAt(dir, NOW, { rolling: 96, weekly: 88 }, { window: "weekly", estimate: 88, gap: 12 });

		const lines = statusLines(dir, NOW + 20 * 60_000);
		expect(lines).toContain(`openai 5h: cap since ${iso(NOW)}, 20m ago`);
		expect(lines).toContain(`openai 7d: cap since ${iso(NOW)}, 20m ago`);
		expect(lines).toContain("miss: openai weekly at 88%, 12 points under 100 (calibration miss)");

		const passedAt = NOW + 7 * DAY + 1000;
		const after = statusLines(dir, passedAt);
		expect(after.some((line) => line.startsWith("miss:"))).toBe(false);
		expect(after.some((line) => line.includes("cap since"))).toBe(false);
		expect(planMeter(dir, "openai", passedAt).miss).toBeNull();
	});

	it("keeps the weekly miss after the 5-hour cap has passed", () => {
		const dir = tempDir();
		spend(dir, NOW - HOUR, 9.6);
		writeCalibration(dir, "openai", "rolling", { at: NOW - HOUR, percent: 96, allowance: 10, ownerEvent: "$r" });
		writeCalibration(dir, "openai", "weekly", { at: NOW - HOUR, percent: 88, allowance: 9.6 * 100 / 88, ownerEvent: "$w" });
		capAt(dir, NOW, { rolling: 96, weekly: 88 }, { window: "weekly", estimate: 88, gap: 12 });

		const lines = statusLines(dir, NOW + 6 * HOUR);
		expect(planMeter(dir, "openai", NOW + 6 * HOUR).windows.map((w) => w.capped)).toEqual([false, true]);
		expect(lines).toContain("openai 5h: ~0%, calibrated 7h ago (owner event $r), $0.00 over the window");
		expect(lines).toContain(`openai 7d: cap since ${iso(NOW)}, 6h ago`);
		expect(lines).toContain("miss: openai weekly at 88%, 12 points under 100 (calibration miss)");
	});
});

describe("cap state and the Go row", () => {
	it("a cap file holds the latest cap whole, and a malformed one throws naming it", () => {
		const dir = tempDir();
		expect(readCap(dir, "openai")).toBeUndefined();
		writeCap(dir, "openai", { at: NOW, estimates: { rolling: 60 }, miss: null });
		const latest = { at: NOW + HOUR, estimates: { weekly: 88 }, miss: { window: "weekly" as const, estimate: 88, gap: 12 } };
		writeCap(dir, "openai", latest);
		expect(readCap(dir, "openai")).toEqual(latest);
		const file = join(dir, "cap", "openai.json");
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(latest);
		writeFileSync(file, "{not json");
		expect(() => readCap(dir, "openai")).toThrow(`spend pace: malformed cap file ${file}`);
		expect(() => planMeter(dir, "openai", NOW)).toThrow(`spend pace: malformed cap file ${file}`);
		writeFileSync(file, JSON.stringify({ ...latest, estimates: { monthly: 50 } }));
		expect(() => readCap(dir, "openai")).toThrow(`spend pace: malformed cap file ${file}`);
	});

	it("an openai cap changes nothing for the Go row", async () => {
		const dir = tempDir();
		writeAnchor(dir, {
			at: NOW,
			rolling: { percent: 1, resetsAtMs: NOW + HOUR },
			weekly: { percent: 2, resetsAtMs: NOW + DAY },
			monthly: { percent: 3, resetsAtMs: NOW + 30 * DAY },
		});
		const goMeter = () => planMeter(dir, "opencode-go", NOW);
		const before = goMeter();
		const rowBefore = await goFooterSnapshot(dir, NOW, "key");
		capAt(dir, NOW, { rolling: 96, weekly: 88 }, { window: "weekly", estimate: 88, gap: 12 });
		expect(goMeter()).toEqual(before);
		expect(goMeter().miss).toBeNull();
		// A malformed openai cap is not the Go plan's state to read.
		writeFileSync(join(dir, "cap", "openai.json"), "{not json");
		expect(goMeter()).toEqual(before);
		capAt(dir, NOW, { rolling: 96, weekly: 88 }, { window: "weekly", estimate: 88, gap: 12 });
		expect(await goFooterSnapshot(dir, NOW, "key")).toEqual(rowBefore);
	});
});
