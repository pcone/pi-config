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
	openaiFooterSnapshot,
	planStateDir,
	readAnchor,
	refreshGoAnchor,
	writeAnchor,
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

describe("the openai footer row reads Codex usage via openai-codex auth", () => {
	const plain = { fg: (_color: string, text: string) => text };
	const DAY = 86_400_000;
	const HOUR = 3_600_000;

	it("a fresh stored openai anchor renders 7d percent, thru-% and reset without fetching", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const now = Date.now();
		writeAnchor(planStateDir(dir, "openai"), {
			at: now - 10_000,
			weekly: { percent: 67, resetsAtMs: now + 4.7 * DAY },
		});
		const queriedProviders: string[] = [];
		const f = countFetches({ status: 200, body: {} });
		try {
			await refreshQuotaNow(
				{
					model: { provider: "openai", id: "gpt-6.2-sol" },
					modelRegistry: {
						getApiKeyForProvider: async (p: string) => {
							queriedProviders.push(p);
							return p === "openai-codex" ? "codex-token" : undefined;
						},
					},
				} as any,
				undefined,
			);
			expect(queriedProviders).toEqual(["openai-codex"]);
			expect(f.calls()).toBe(0);
			const row = renderQuotaSnapshot(cachedQuotaSnapshot(), "openai", "gpt-6.2-sol", 200, plain, { now: new Date(now) });
			expect(row).toBe("7d:67% thru33% 4.7d");
		} finally {
			f.restore();
			restore();
		}
	});

	it("a stale openai anchor fetches Codex usage once and renders 5h + 7d when both windows exist", async () => {
		const dir = tempDir();
		const now = NOW;
		const f = countFetches({
			status: 200,
			body: {
				plan_type: "plus",
				rate_limit: {
					primary_window: { used_percent: 25, limit_window_seconds: 18_000, reset_at: (now + 2 * HOUR) / 1000 },
					secondary_window: { used_percent: 67, limit_window_seconds: 604_800, reset_at: (now + 4.7 * DAY) / 1000 },
				},
			},
		});
		try {
			const snap = await openaiFooterSnapshot(dir, now, "codex-token");
			expect(f.calls()).toBe(1);
			const row = renderQuotaSnapshot(snap, "openai", "gpt-6.2-sol", 200, plain, { now: new Date(now) });
			expect(row).toBe("5h:25% 2.0h 7d:67% thru33% 4.7d");
		} finally {
			f.restore();
		}
	});

	it("a malformed openai anchor keeps the last row and resolves the cycle", async () => {
		const dir = tempDir();
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const now = Date.now();
		writeAnchor(planStateDir(dir, "openai"), {
			at: now,
			weekly: { percent: 50, resetsAtMs: now + 3 * DAY },
		});
		const fc = {
			model: { provider: "openai", id: "gpt-6.2-sol" },
			modelRegistry: { getApiKeyForProvider: async () => "codex-token" },
		} as any;
		try {
			await refreshQuotaNow(fc, undefined);
			const before = cachedQuotaSnapshot();
			expect(before?.provider).toBe("openai");
			writeFileSync(join(planStateDir(dir, "openai"), "anchor.json"), "{not json");
			await refreshQuotaNow(fc, undefined);
			expect(cachedQuotaSnapshot()).toEqual(before);
		} finally {
			restore();
		}
	});

	it("no openai-codex key leaves no row and makes no fetch", async () => {
		const dir = tempDir();
		const f = countFetches({ status: 200, body: {} });
		try {
			expect(await openaiFooterSnapshot(dir, NOW, undefined)).toBeUndefined();
			expect(f.calls()).toBe(0);
		} finally {
			f.restore();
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
