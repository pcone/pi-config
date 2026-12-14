/**
 * The footer's Go row and the gate share one usage reading per directory (plan § 4 S2,
 * row 7). A fresh stored anchor is rendered with no fetch. A stale anchor is fetched once,
 * however many readers ask at once. A partial payload renders in the footer and stays
 * out of the gate's anchor. No network: the global fetch is stubbed per row.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedQuotaSnapshot, refreshQuotaNow } from "../extensions/footer-session-id.ts";
import { fetchQuotaSnapshot, quotaDescriptorFor, renderQuotaSnapshot } from "../extensions/lib/quota.ts";
import {
	type Anchor,
	goFooterSnapshot,
	readAnchor,
	recordSpend,
	refreshGoAnchor,
	writeAnchor,
	writeCalibration,
} from "../extensions/lib/spend-pace/index.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-footer-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-04T10:00:00Z");
const RESETS = Date.parse("2026-12-16T21:19:11Z");
const WEEKLY = Date.parse("2026-12-10T00:00:00Z");
const ROLLING = Date.parse("2026-12-04T15:00:00Z");

const anchorAt = (at: number): Anchor => ({
	at,
	rolling: { percent: 1, resetsAtMs: ROLLING },
	weekly: { percent: 17, resetsAtMs: WEEKLY },
	monthly: { percent: 52, resetsAtMs: RESETS },
});

const iso = (ms: number) => new Date(ms).toISOString();
const completePayload = {
	usage: {
		rolling: { status: "ok", percent: 1, resetsAt: iso(ROLLING) },
		weekly: { status: "ok", percent: 17, resetsAt: iso(WEEKLY) },
		monthly: { status: "ok", percent: 52, resetsAt: iso(RESETS) },
	},
};
const partialPayload = {
	usage: {
		rolling: { status: "ok", percent: 1, resetsAt: iso(ROLLING) },
		weekly: { status: "ok", percent: 17, resetsAt: iso(WEEKLY) },
	},
};

/** Count the usage fetches; each answers with `reply`, after `delayMs` if given. */
function countFetches(reply: { status: number; body?: unknown }, delayMs = 0): { calls: () => number; restore: () => void } {
	const real = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = (async () => {
		calls += 1;
		if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
		return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
	}) as typeof fetch;
	return { calls: () => calls, restore: () => (globalThis.fetch = real) };
}

describe("S2 row 7: the footer's Go row reads the shared anchor", () => {
	it("a fresh anchor file: no fetch, and the row is the fetch path's row for the same payload", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 30_000));
		const f = countFetches({ status: 200, body: completePayload });
		try {
			const row = await goFooterSnapshot(dir, NOW, "key");
			expect(f.calls()).toBe(0);
			const viaFetch = await fetchQuotaSnapshot(quotaDescriptorFor("opencode-go")!, "key", NOW);
			expect(f.calls()).toBe(1);
			expect(row).toEqual(viaFetch);
		} finally {
			f.restore();
		}
	});

	it("a stale anchor: the footer fetches once and renders the fetched reading", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 120_000));
		const f = countFetches({ status: 200, body: completePayload });
		try {
			const row = await goFooterSnapshot(dir, NOW, "key");
			expect(f.calls()).toBe(1);
			expect(row?.parts.map((p) => (p.kind === "window" ? p.label : p.kind))).toEqual(["5h", "7d", "mo"]);
		} finally {
			f.restore();
		}
	});

	it("a failed fetch leaves the footer no row, and the gate keeps its stored anchor within 5 min", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 120_000));
		const f = countFetches({ status: 500 });
		try {
			expect(await goFooterSnapshot(dir, NOW, "key")).toBeUndefined();
			expect(f.calls()).toBe(1);
			const gate = await refreshGoAnchor(dir, NOW, "key");
			expect(gate.armed).toBe(true);
			expect(readAnchor(dir)?.at).toBe(NOW - 120_000);
		} finally {
			f.restore();
		}
	});

	it("two readers asking at once share one fetch: the footer and the gate", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 120_000));
		const f = countFetches({ status: 200, body: completePayload }, 30);
		try {
			const [row, gate] = await Promise.all([goFooterSnapshot(dir, NOW, "key"), refreshGoAnchor(dir, NOW, "key")]);
			expect(f.calls()).toBe(1);
			expect(row?.provider).toBe("opencode-go");
			expect(gate.armed).toBe(true);
		} finally {
			f.restore();
		}
	});

	it("no key: no row and no fetch, as the footer had it", async () => {
		const dir = tempDir();
		const f = countFetches({ status: 200, body: completePayload });
		try {
			expect(await goFooterSnapshot(dir, NOW, undefined)).toBeUndefined();
			expect(f.calls()).toBe(0);
		} finally {
			f.restore();
		}
	});
});

describe("the openai footer row reads stored state", () => {
	const plain = { fg: (_color: string, text: string) => text };
	const HOUR = 3_600_000;

	function pricedSpend(dir: string, dollars: number, at: number): void {
		recordSpend(dir, {
			t: at - HOUR, sid: "s-1", cls: "seat", model: "astra-1", cost: dollars, kind: "turn",
			plan: "openai", seat: "fixture-seat", role: "seat", wo: null,
		});
	}

	async function openaiRow(dir: string): Promise<void> {
		await refreshQuotaNow(
			{ model: { provider: "openai", id: "astra-1" }, modelRegistry: { getApiKeyForProvider: async () => "key" } } as any,
			undefined,
		);
	}

	it("a calibrated window shows an estimated percent, its age, and the other window's dollars, with no fetch", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const at = Date.now();
		pricedSpend(dir, 6.40, at);
		// The whole 5h spend is 6.40, so the owner's 47% reading implies this allowance.
		writeCalibration(dir, "openai", "rolling", {
			at: at - 3 * HOUR, percent: 47, allowance: 6.40 * 100 / 47, ownerEvent: "$evt",
		});
		const real = globalThis.fetch;
		let fetches = 0;
		globalThis.fetch = (async () => {
			fetches += 1;
			throw new Error("unexpected fetch");
		}) as typeof fetch;
		try {
			await openaiRow(dir);
			expect(fetches).toBe(0);
			expect(cachedQuotaSnapshot()).toEqual({
				provider: "openai",
				overflow: "truncate",
				parts: [
					{ kind: "window", label: "5h", usedPct: 47, estimated: true, dropOrder: 0 },
					{ kind: "spend", label: "7d", dollars: 6.40, dropOrder: 1 },
					{ kind: "tier", text: "cal 3h ago", dropOrder: 2 },
				],
			});
		} finally {
			globalThis.fetch = real;
			restore();
		}
	});

	it("the row a reader sees prints 5h:~47%, 7d:$6.40 and the calibration's age", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const at = Date.now();
		pricedSpend(dir, 6.40, at);
		writeCalibration(dir, "openai", "rolling", {
			at: at - 3 * HOUR, percent: 47, allowance: 6.40 * 100 / 47, ownerEvent: "$evt",
		});
		try {
			await openaiRow(dir);
			const row = renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "astra-1", 200, plain);
			expect(row).toBe("5h:~47% 7d:$6.40 · cal 3h ago");
			expect(row).not.toContain("5h:47%");
		} finally {
			restore();
		}
	});

	it("a malformed calibration keeps the last row and resolves the cycle", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const at = Date.now();
		pricedSpend(dir, 6.40, at);
		writeCalibration(dir, "openai", "rolling", {
			at: at - 3 * HOUR, percent: 47, allowance: 6.40 * 100 / 47, ownerEvent: "$evt",
		});
		try {
			await openaiRow(dir);
			const before = cachedQuotaSnapshot();
			writeFileSync(join(dir, "calibration", "openai.json"), "{not json");
			await openaiRow(dir);
			expect(cachedQuotaSnapshot()).toEqual(before);
		} finally {
			restore();
		}
	});

	it("an uncalibrated window shows its dollars and no percent", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		pricedSpend(dir, 6.40, Date.now());
		try {
			await openaiRow(dir);
			expect(cachedQuotaSnapshot()?.parts).toEqual([
				{ kind: "spend", label: "5h", dollars: 6.40, dropOrder: 0 },
				{ kind: "spend", label: "7d", dollars: 6.40, dropOrder: 1 },
			]);
			const row = renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "astra-1", 200, plain);
			expect(row).toBe("5h:$6.40 7d:$6.40");
			expect(row).not.toContain("%");
		} finally {
			restore();
		}
	});
});

describe("S2 row 5: the footer's Go branch renders a partial payload; the gate does not", () => {
	it("refreshQuotaNow with a partial payload renders the windows it has and leaves the gate unarmed", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const f = countFetches({ status: 200, body: partialPayload });
		try {
			await refreshQuotaNow(
				{ model: { provider: "opencode-go" }, modelRegistry: { getApiKeyForProvider: async () => "key" } } as any,
				undefined,
			);
			const row = cachedQuotaSnapshot();
			expect(row?.parts.map((p) => (p.kind === "window" ? p.label : p.kind))).toEqual(["5h", "7d"]);
			expect(f.calls()).toBe(1);
			expect(await refreshGoAnchor(dir, Date.now(), "key")).toEqual({ armed: false, why: "incomplete reading" });
			expect(readAnchor(dir)).toBeUndefined();
		} finally {
			f.restore();
			restore();
		}
	});
});
