/**
 * The spend report (WO-spend-why § Report). Pure: the caller reads the ledger and passes its lines,
 * the window and the renewal. Every line lands in one leaf or one bucket, decided in `bucketOf`'s
 * order. The text and `--json` both render this one `Report`.
 */
import { BAD_NAME_SEAT, type Parsed, UNSTAMPED_SEAT } from "./ledger.ts";
import { paceDayStart } from "./pace.ts";

export const BUCKET_NAMES = ["pre-attribution", UNSTAMPED_SEAT, BAD_NAME_SEAT, "no work order declared", "malformed"] as const;
export type BucketName = (typeof BUCKET_NAMES)[number];

export interface Amount {
	dollars: number;
	rows: number;
}

export interface Leaf extends Amount {
	/** ISO start of the pace day the rows fall in. */
	paceDay: string;
	seat: string;
	/** Null for a seat or owner row: the seat's own turns. */
	wo: string | null;
	role: string;
}

export interface Bucket extends Amount {
	name: BucketName;
	/** Distinct string sids in the bucket, sorted. */
	sids: string[];
	/** Rows in the bucket with no string `sid`. Only malformed lines can have one. */
	noSid: number;
}

export interface Report {
	from: string;
	to: string;
	renewal: string;
	leaves: Leaf[];
	/** Every name of BUCKET_NAMES, in that order, including empty ones. */
	buckets: Bucket[];
	/** Leaves plus buckets. */
	total: Amount;
	/** `Ledger.sumBetween` over the same window. */
	ledgerSum: number;
	reconciled: boolean;
	/** Lines that are not JSON or lack a numeric `t` or `cost`: outside the sums. */
	torn: number;
	/** Malformed lines the reader saw in the day files it read. Their dollars are in `malformed`. */
	malformedLines: number;
}

export interface ReportInput {
	from: number;
	to: number;
	renewal: number;
	parsed: Parsed[];
	torn: number;
	malformedLines: number;
	ledgerSum: number;
}

/**
 * Dollars by which the leaves plus buckets may miss the ledger's sum. The two sums add the same rows in
 * different orders, so their floats differ in the last bits; a row missing from either side is far larger.
 */
const RECONCILE_TOLERANCE = 1e-9;

function bucketOf(p: Parsed): BucketName | undefined {
	if (p.variant === "malformed") return "malformed";
	if (p.variant === "legacy") return "pre-attribution";
	const { seat, cls, wo } = p.row;
	if (seat === UNSTAMPED_SEAT) return UNSTAMPED_SEAT;
	if (seat === BAD_NAME_SEAT) return BAD_NAME_SEAT;
	if (cls === "subagent" && wo === null) return "no work order declared";
	return undefined;
}

export function buildReport(input: ReportInput): Report {
	const leaves = new Map<string, Leaf>();
	const buckets = new Map<BucketName, Bucket>(
		BUCKET_NAMES.map((name) => [name, { name, dollars: 0, rows: 0, sids: [], noSid: 0 }]),
	);
	const sids = new Map<BucketName, Set<string>>(BUCKET_NAMES.map((name) => [name, new Set()]));
	for (const p of input.parsed) {
		const name = bucketOf(p);
		if (name !== undefined) {
			const b = buckets.get(name)!;
			b.dollars += p.row.cost;
			b.rows += 1;
			if (typeof p.row.sid === "string") sids.get(name)!.add(p.row.sid);
			else b.noSid += 1;
			continue;
		}
		if (p.variant !== "attributed") throw new Error(`spend report: a ${p.variant} line has no bucket`);
		const day = paceDayStart(p.row.t, input.renewal);
		const { seat, wo, role } = p.row;
		const key = JSON.stringify([day, seat, wo, role]);
		let leaf = leaves.get(key);
		if (!leaf) {
			leaf = { paceDay: new Date(day).toISOString(), seat, wo, role, dollars: 0, rows: 0 };
			leaves.set(key, leaf);
		}
		leaf.dollars += p.row.cost;
		leaf.rows += 1;
	}
	const leafList = [...leaves.values()].sort(
		(a, b) =>
			a.paceDay.localeCompare(b.paceDay) ||
			a.seat.localeCompare(b.seat) ||
			(a.wo ?? "").localeCompare(b.wo ?? "") ||
			a.role.localeCompare(b.role),
	);
	const bucketList = BUCKET_NAMES.map((name) => ({ ...buckets.get(name)!, sids: [...sids.get(name)!].sort() }));
	const dollars = leafList.reduce((s, l) => s + l.dollars, 0) + bucketList.reduce((s, b) => s + b.dollars, 0);
	const rows = leafList.reduce((s, l) => s + l.rows, 0) + bucketList.reduce((s, b) => s + b.rows, 0);
	return {
		from: new Date(input.from).toISOString(),
		to: new Date(input.to).toISOString(),
		renewal: new Date(input.renewal).toISOString(),
		leaves: leafList,
		buckets: bucketList,
		total: { dollars, rows },
		ledgerSum: input.ledgerSum,
		reconciled: Math.abs(dollars - input.ledgerSum) <= RECONCILE_TOLERANCE,
		torn: input.torn,
		malformedLines: input.malformedLines,
	};
}

const money = (dollars: number) => `$${dollars.toFixed(2)}`;

/** The report as text lines. Numbers come from `report`, never recomputed here. */
export function renderReport(report: Report): string[] {
	const out = [`window ${report.from} .. ${report.to}, renewal ${report.renewal}`];
	for (const l of report.leaves) {
		out.push(
			`pace day ${l.paceDay}  seat ${l.seat}  wo ${l.wo ?? "(the seat's own turns)"}  role ${l.role}  ${money(l.dollars)}  ${l.rows} rows`,
		);
	}
	out.push("buckets:");
	for (const b of report.buckets) {
		out.push(`  ${b.name}  ${money(b.dollars)}  ${b.rows} rows`);
		const listed = b.noSid > 0 ? [...b.sids, `(no sid) ×${b.noSid}`] : b.sids;
		if (listed.length > 0) out.push(`    sids: ${listed.join(", ")}`);
	}
	out.push(`total  ${money(report.total.dollars)}  ${report.total.rows} rows (leaves and buckets)`);
	out.push(`ledger sum  ${money(report.ledgerSum)}  ${report.reconciled ? "reconciled" : "MISMATCH"}`);
	out.push(`torn lines, outside the sums: ${report.torn}`);
	out.push(`malformed lines read: ${report.malformedLines}`);
	return out;
}
