/**
 * WO-spend-why stage 3.1 (S3a-S3f): `bin/spend-pace report`. Fixtures are raw ledger lines, because
 * stage 2 (the rows that carry attribution) is not on the tip. The clock and the stored anchor are
 * arguments; no network, no pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emitReport, Ledger, runCli, writeAnchor } from "../extensions/lib/spend-pace/index.ts";
import { buildReport, renderReport } from "../extensions/lib/spend-pace/report.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-report-"));
	roots.push(dir);
	mkdirSync(join(dir, "ledger"), { recursive: true });
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-04T10:00:00Z");
const RENEWAL = Date.parse("2026-12-16T21:19:11Z");
const PACE1 = "2026-12-03T21:19:11.000Z";
const PACE2 = "2026-12-04T21:19:11.000Z";
const SEGMENT = "2026-12-04.jsonl";
const at = (hhmm: string) => Date.parse(`2026-12-04T${hhmm}:00Z`);

/** A ledger line as recordSpend writes it: a leading newline ends any fragment before it. */
const line = (obj: unknown) => `\n${JSON.stringify(obj)}\n`;
const subagent = (t: number, cost: number, seat: string, wo: string | null, role: string, sid = "sub-1") => ({
	t,
	sid,
	cls: "subagent",
	model: "m",
	cost,
	kind: "turn",
	seat,
	role,
	wo,
});

function ledgerWith(lines: string[], { anchor = true } = {}): string {
	const dir = tempDir();
	for (const l of lines) appendFileSync(join(dir, "ledger", SEGMENT), l);
	if (anchor) {
		writeAnchor(dir, {
			at: NOW,
			rolling: { percent: 1, resetsAtMs: NOW + 4 * 3_600_000 },
			weekly: { percent: 10, resetsAtMs: NOW + 3 * 86_400_000 },
			monthly: { percent: 40, resetsAtMs: RENEWAL },
		});
	}
	return dir;
}

function run(dir: string, argv: string[], now = NOW) {
	const out: string[] = [];
	const err: string[] = [];
	const code = runCli(["report", ...argv], {
		dir,
		claudeLimits: join(dir, "rate-limits.json"),
		now,
		out: (l) => out.push(l),
		err: (l) => err.push(l),
	});
	return { code, out, err };
}

const WINDOW = ["--since", "2026-12-03", "--until", "2026-12-04"];

/** Fixture of S3a: two seats, three work orders, four roles, two pace days. */
const S3A_LINES = [
	line(subagent(at("10:00"), 1, "alpha", "WO-a", "implement")),
	line(subagent(at("11:00"), 0.5, "alpha", "WO-a", "review-code")),
	line(subagent(at("12:00"), 0.25, "alpha", "WO-b", "implement")),
	line(subagent(at("22:00"), 2, "alpha", "WO-a", "implement")),
	line(subagent(at("22:30"), 0.2, "alpha", "WO-a", "analysis")),
	line({ t: at("23:00"), sid: "owner-1", cls: "owner", model: "m", cost: 0.75, kind: "turn", seat: "beta", role: "owner", wo: null }),
	line(subagent(at("23:30"), 0.1, "beta", "WO-c", "implement")),
];

describe("S3a: the leaves group by pace day, seat, work order and role", () => {
	it("gives the expected per-leaf dollars over two pace days", () => {
		const { code, out } = run(ledgerWith(S3A_LINES), [...WINDOW, "--json"]);
		expect(code).toBe(0);
		const report = JSON.parse(out[0]!);
		expect(report.leaves.map((l: any) => [l.paceDay, l.seat, l.wo, l.role, l.dollars, l.rows])).toEqual([
			[PACE1, "alpha", "WO-a", "implement", 1, 1],
			[PACE1, "alpha", "WO-a", "review-code", 0.5, 1],
			[PACE1, "alpha", "WO-b", "implement", 0.25, 1],
			[PACE2, "alpha", "WO-a", "analysis", 0.2, 1],
			[PACE2, "alpha", "WO-a", "implement", 2, 1],
			[PACE2, "beta", null, "owner", 0.75, 1],
			[PACE2, "beta", "WO-c", "implement", 0.1, 1],
		]);
		expect(report.reconciled).toBe(true);
	});

	it("with no window flags, the window is the current pace day", () => {
		const { code, out } = run(ledgerWith(S3A_LINES), ["--json"]);
		expect(code).toBe(0);
		const report = JSON.parse(out[0]!);
		expect(report.from).toBe(PACE1);
		expect(report.leaves.map((l: any) => l.paceDay)).toEqual([PACE1, PACE1, PACE1]);
	});
});

describe("S3b: a chain of seat, orchestrator, implementer and reviewer rolls to the seat", () => {
	it("merges the rows of one role under one seat, whatever their sids", () => {
		const lines = [
			line(subagent(at("10:00"), 0.1, "x", "WO-z", "orchestrate", "orch")),
			line(subagent(at("10:05"), 0.3, "x", "WO-z", "implement", "impl-1")),
			line(subagent(at("10:06"), 0.4, "x", "WO-z", "implement", "impl-2")),
			line(subagent(at("10:07"), 0.2, "x", "WO-z", "review-code", "rev")),
		];
		const { code, out } = run(ledgerWith(lines), [...WINDOW, "--json"]);
		expect(code).toBe(0);
		const leaves = JSON.parse(out[0]!).leaves as any[];
		expect(leaves.map((l) => [l.seat, l.role, l.rows])).toEqual([
			["x", "implement", 2],
			["x", "orchestrate", 1],
			["x", "review-code", 1],
		].sort((a, b) => (a[1] as string).localeCompare(b[1] as string)));
		expect(leaves.find((l) => l.role === "implement")!.dollars).toBeCloseTo(0.7, 9);
	});
});

describe("S3c: each bucket shows its dollars, rows and sids; torn is outside the sum", () => {
	it("puts one row of each kind in its own bucket and reconciles with sumBetween", () => {
		const lines = [
			line({ t: at("10:00"), sid: "leg", cls: "seat", model: "m", cost: 0.5, kind: "turn" }),
			line(subagent(at("10:01"), 0.2, "unattributed:unstamped", null, "subagent", "u1")),
			line({ ...subagent(at("10:02"), 0.3, "unattributed:bad-name", null, "seat", "bn"), cls: "seat", role: "seat" }),
			line(subagent(at("10:03"), 0.4, "x", null, "implement", "s-nowo")),
			line({ t: at("10:04"), sid: "m1", cls: "seat", model: "m", cost: 0.6, kind: "turn", seat: "y" }),
			'\n{"t":',
			"\n",
		];
		const dir = ledgerWith(lines);
		const { code, out } = run(dir, [...WINDOW, "--json"]);
		expect(code).toBe(0);
		const report = JSON.parse(out[0]!);
		const bucket = (name: string) => report.buckets.find((b: any) => b.name === name);
		expect(bucket("pre-attribution")).toEqual({ name: "pre-attribution", dollars: 0.5, rows: 1, sids: ["leg"], noSid: 0 });
		expect(bucket("unattributed:unstamped")).toEqual({ name: "unattributed:unstamped", dollars: 0.2, rows: 1, sids: ["u1"], noSid: 0 });
		expect(bucket("unattributed:bad-name")).toEqual({ name: "unattributed:bad-name", dollars: 0.3, rows: 1, sids: ["bn"], noSid: 0 });
		expect(bucket("no work order declared")).toEqual({ name: "no work order declared", dollars: 0.4, rows: 1, sids: ["s-nowo"], noSid: 0 });
		expect(bucket("malformed")).toEqual({ name: "malformed", dollars: 0.6, rows: 1, sids: ["m1"], noSid: 0 });
		expect(report.leaves).toEqual([]);
		expect(report.torn).toBe(1);
		expect(report.malformedLines).toBe(1);
		expect(report.total.rows).toBe(5);
		expect(report.reconciled).toBe(true);
		expect(report.total.dollars).toBeCloseTo(report.ledgerSum, 9);
		expect(report.ledgerSum).toBeCloseTo(2.0, 9);
		// M2: the text lists the sids of every non-empty bucket, as the JSON does.
		const text = run(dir, WINDOW).out;
		for (const b of report.buckets) {
			if (b.sids.length > 0) expect(text).toContain(`    sids: ${b.sids.join(", ")}`);
		}
	});
});

describe("L1: a malformed row with no sid is listed as a count", () => {
	it("the text shows (no sid) ×2 for two such rows", () => {
		const noSid = (t: number, cost: number) => ({ t, cls: "seat", model: "m", cost, kind: "turn", seat: "y" });
		const lines = [line(noSid(at("10:00"), 0.1)), line(noSid(at("10:01"), 0.2))];
		const { out } = run(ledgerWith(lines), WINDOW);
		expect(out).toContain("    sids: (no sid) ×2");
	});
});

describe("M3: a ledger sum the lines do not reach is a MISMATCH", () => {
	it("reconciled is false and the text says MISMATCH when the ledger sum is one dollar off", () => {
		const dir = ledgerWith(S3A_LINES);
		const from = Date.parse("2026-12-03T00:00:00Z");
		const to = Date.parse("2026-12-05T00:00:00Z");
		const ledger = new Ledger(dir);
		const parsed = ledger.parsed(from, to);
		const sum = ledger.sumBetween(from, to);
		const input = { from, to, renewal: RENEWAL, parsed, torn: 0, malformedLines: 0 };
		const agree = buildReport({ ...input, ledgerSum: sum });
		expect(agree.reconciled).toBe(true);
		expect(renderReport(agree)).toContain(`ledger sum  $${sum.toFixed(2)}  reconciled`);
		const off = buildReport({ ...input, ledgerSum: sum + 1 });
		expect(off.reconciled).toBe(false);
		expect(renderReport(off)).toContain(`ledger sum  $${(sum + 1).toFixed(2)}  MISMATCH`);
	});
	it("emitReport exits 1 and says so on stderr for a report that does not reconcile", () => {
		const dir = ledgerWith(S3A_LINES);
		const from = Date.parse("2026-12-03T00:00:00Z");
		const to = Date.parse("2026-12-05T00:00:00Z");
		const ledger = new Ledger(dir);
		const sum = ledger.sumBetween(from, to);
		const input = { from, to, renewal: RENEWAL, parsed: ledger.parsed(from, to), torn: 0, malformedLines: 0 };
		const run = (ledgerSum: number) => {
			const out: string[] = [];
			const err: string[] = [];
			const io = { dir, claudeLimits: "/nonexistent", now: to, out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
			return { code: emitReport(buildReport({ ...input, ledgerSum }), io, false), out, err };
		};
		const ok = run(sum);
		expect(ok.code).toBe(0);
		expect(ok.err).toEqual([]);
		const off = run(sum + 1);
		expect(off.code).toBe(1);
		expect(off.err).toEqual(["spend-pace report: the leaves and buckets do not equal the ledger sum"]);
		expect(off.out.join("\n")).toContain("MISMATCH");
	});
});

describe("S3d: no stored anchor", () => {
	it("exits 1 and names the anchor", () => {
		const { code, err } = run(ledgerWith(S3A_LINES, { anchor: false }), WINDOW);
		expect(code).toBe(1);
		expect(err.join("\n")).toContain("anchor");
	});
});

describe("S3e: --json and the text carry the same numbers", () => {
	it("the text's total and leaf lines are the JSON's numbers", () => {
		const dir = ledgerWith(S3A_LINES);
		const text = run(dir, WINDOW).out;
		const report = JSON.parse(run(dir, [...WINDOW, "--json"]).out[0]!);
		expect(text).toContain(
			`total  $${report.total.dollars.toFixed(2)}  ${report.total.rows} rows (leaves and buckets)`,
		);
		for (const l of report.leaves) {
			expect(text).toContain(
				`pace day ${l.paceDay}  seat ${l.seat}  wo ${l.wo ?? "(the seat's own turns)"}  role ${l.role}  $${l.dollars.toFixed(2)}  ${l.rows} rows`,
			);
		}
	});
});

describe("S3f: an unattributed:unstamped row with wo null lands in its unattributed bucket only", () => {
	it("is not counted under no work order declared", () => {
		const lines = [line(subagent(at("10:00"), 0.9, "unattributed:unstamped", null, "subagent", "u"))];
		const { code, out } = run(ledgerWith(lines), [...WINDOW, "--json"]);
		expect(code).toBe(0);
		const report = JSON.parse(out[0]!);
		expect(report.buckets.find((b: any) => b.name === "unattributed:unstamped")).toMatchObject({ dollars: 0.9, rows: 1 });
		expect(report.buckets.find((b: any) => b.name === "no work order declared")).toMatchObject({ dollars: 0, rows: 0 });
		expect(report.reconciled).toBe(true);
	});
});
