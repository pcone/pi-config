/**
 * WO-spend-why stage 3.0 (S3.0): the ledger's line variants. A line is attributed (its `seat`, `role`
 * and `wo` are valid), legacy (no `seat` key, the six fields), malformed (numeric `t` and `cost`, the
 * rest fails its variant), or torn (no numeric `t` or `cost`). Malformed and legacy lines count toward
 * the sums; torn lines do not. Fixtures are raw lines: stage 2 is not on the tip, so nothing writes
 * the attribution yet.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAY_MS, Ledger } from "../extensions/lib/spend-pace/index.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-variants-"));
	roots.push(dir);
	mkdirSync(join(dir, "ledger"), { recursive: true });
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const DAY0 = Date.parse("2026-12-04T00:00:00Z");
const SEGMENT = "2026-12-04.jsonl";
/** One line as recordSpend writes it: a leading newline ends any fragment before it. */
const line = (obj: unknown) => `\n${JSON.stringify(obj)}\n`;
const six = (t: number, cost: number) => ({ t, sid: "s", cls: "seat", model: "m", cost, kind: "turn" });
const attributed = (t: number, cost: number) => ({ ...six(t, cost), seat: "x", role: "implement", wo: "WO-spend-why" });

describe("S3.0: the ledger's line variants", () => {
	it("a pre-attribution row parses as legacy", () => {
		const dir = tempDir();
		appendFileSync(join(dir, "ledger", SEGMENT), line(six(DAY0 + 1, 0.5)));
		const [p] = new Ledger(dir).parsed(DAY0, DAY0 + DAY_MS);
		expect(p?.variant).toBe("legacy");
		expect(p?.row).toEqual(six(DAY0 + 1, 0.5));
	});

	it("a row with a seat, role and wo parses as attributed, with wo null allowed", () => {
		const dir = tempDir();
		appendFileSync(join(dir, "ledger", SEGMENT), line(attributed(DAY0 + 1, 0.5)));
		appendFileSync(join(dir, "ledger", SEGMENT), line({ ...attributed(DAY0 + 2, 0.25), wo: null }));
		const ledger = new Ledger(dir);
		const parsed = ledger.parsed(DAY0, DAY0 + DAY_MS);
		expect(parsed.map((p) => p.variant)).toEqual(["attributed", "attributed"]);
		expect(parsed[1]?.row).toMatchObject({ seat: "x", role: "implement", wo: null });
		expect(ledger.stats()).toMatchObject({ torn: 0, malformed: 0 });
	});

	it("a row with seat but no role is malformed: counted in stats().malformed, and its cost is in sumBetween", () => {
		const dir = tempDir();
		const { role: _role, ...noRole } = attributed(DAY0 + 1, 0.5);
		appendFileSync(join(dir, "ledger", SEGMENT), line(noRole));
		const ledger = new Ledger(dir);
		expect(ledger.parsed(DAY0, DAY0 + DAY_MS).map((p) => p.variant)).toEqual(["malformed"]);
		expect(ledger.stats()).toMatchObject({ torn: 0, malformed: 1 });
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBeCloseTo(0.5, 9);
	});

	it("a line with a non-numeric cost is torn: counted in stats().torn and outside the sum", () => {
		const dir = tempDir();
		appendFileSync(join(dir, "ledger", SEGMENT), line({ ...six(DAY0 + 1, 0), cost: "0.5" }));
		const ledger = new Ledger(dir);
		expect(ledger.rows(DAY0, DAY0 + DAY_MS)).toEqual([]);
		expect(ledger.stats()).toMatchObject({ torn: 1, malformed: 0 });
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBe(0);
	});
});
