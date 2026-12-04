/**
 * The footer's Go row reads the shared usage anchor (plan § 4 S2, row 7). A fresh
 * anchor file means the footer makes no fetch, and its row is the row the fetch
 * path builds for the same payload. No network: the global fetch is stubbed.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchQuotaSnapshot, quotaDescriptorFor } from "../extensions/lib/quota.ts";
import { goFooterSnapshot, writeAnchor, type Anchor } from "../extensions/lib/spend-pace/index.ts";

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
const payload = {
	usage: {
		rolling: { status: "ok", percent: 1, resetsAt: iso(ROLLING) },
		weekly: { status: "ok", percent: 17, resetsAt: iso(WEEKLY) },
		monthly: { status: "ok", percent: 52, resetsAt: iso(RESETS) },
	},
};

function countFetches(reply: { status: number; body?: unknown }): { calls: () => number; restore: () => void } {
	const real = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = (async () => {
		calls += 1;
		return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
	}) as typeof fetch;
	return { calls: () => calls, restore: () => (globalThis.fetch = real) };
}

describe("S2 row 7: the footer's Go row reads the shared anchor", () => {
	it("a fresh anchor file: no fetch, and the row is the fetch path's row for the same payload", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 30_000));
		const f = countFetches({ status: 200, body: payload });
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

	it("a stale anchor: the footer fetches, and a failed fetch keeps the held row within 5 min", async () => {
		const dir = tempDir();
		writeAnchor(dir, anchorAt(NOW - 120_000));
		const f = countFetches({ status: 500 });
		try {
			const row = await goFooterSnapshot(dir, NOW, "key");
			expect(f.calls()).toBe(1);
			expect(row?.provider).toBe("opencode-go");
		} finally {
			f.restore();
		}
	});

	it("no key: no row and no fetch, as the footer had it", async () => {
		const dir = tempDir();
		const f = countFetches({ status: 200, body: payload });
		try {
			expect(await goFooterSnapshot(dir, NOW, undefined)).toBeUndefined();
			expect(f.calls()).toBe(0);
		} finally {
			f.restore();
		}
	});
});
