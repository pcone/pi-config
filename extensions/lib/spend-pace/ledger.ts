/**
 * The spend ledger: append-only rows, one segment per UTC day.
 *
 * `recordSpend` is the only writer. A row is one `O_APPEND` write of
 * `\n<json>\n`. The leading newline ends a crashed writer's fragment, so the
 * fragment is counted torn on its own line and cannot glue onto the next row.
 * The reader consumes through the last newline it has seen, so a row still
 * being written waits in the file until its newline arrives.
 */
import { closeSync, mkdirSync, openSync, readdirSync, readSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { ClassName } from "./config.ts";
import { DAY_MS, utcDay, utcDayStart } from "./pace.ts";

/** One row as written. `seat` and `role` are non-empty; `wo` is a work-order stem or null (docs/design/spend-pace.md § Ledger). */
export interface SpendRow {
	t: number;
	sid: string;
	cls: ClassName;
	model: string;
	cost: number;
	kind: string;
	seat: string;
	role: string;
	wo: string | null;
}

/** A row written before attribution: no `seat` key. Read only. */
export type LegacyRow = Omit<SpendRow, "seat" | "role" | "wo">;

/** The seat of a subagent row whose dispatcher sent no seat stamp. */
export const UNSTAMPED_SEAT = "unattributed:unstamped" as const;
/** The seat of a row whose session name the pi naming rule rejects. */
export const BAD_NAME_SEAT = "unattributed:bad-name" as const;

/** A line with the numeric `t` and `cost` every sum needs, whose other fields fail their variant's shape. */
export type MalformedRow = { t: number; cost: number } & Record<string, unknown>;

/** A parsed line. Torn lines (not JSON, or no numeric `t` or `cost`) are not a variant: the reader counts them. */
export type Parsed =
	| { variant: "attributed"; row: SpendRow }
	| { variant: "legacy"; row: LegacyRow }
	| { variant: "malformed"; row: MalformedRow };

const MAX_ROW_BYTES = 4096;
const NEWLINE = 0x0a;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

function segmentPath(dir: string, day: string): string {
	return join(dir, "ledger", `${day}.jsonl`);
}

export function recordSpend(dir: string, row: SpendRow): void {
	if (!Number.isFinite(row.cost)) throw new Error(`spend pace: non-finite ledger cost ${row.cost}`);
	if (!row.seat) throw new Error("spend pace: ledger row has no seat");
	if (!row.role) throw new Error("spend pace: ledger row has no role");
	const buf = Buffer.from(`\n${JSON.stringify(row)}\n`);
	if (buf.length > MAX_ROW_BYTES) throw new Error(`spend pace: ledger row is ${buf.length} bytes`);
	mkdirSync(join(dir, "ledger"), { recursive: true });
	const fd = openSync(segmentPath(dir, utcDay(row.t)), "a");
	try {
		const n = writeSync(fd, buf);
		if (n !== buf.length) throw new Error(`spend pace: short ledger write (${n} of ${buf.length} bytes)`);
	} finally {
		closeSync(fd);
	}
}

interface Segment {
	offset: number;
	parsed: Parsed[];
}

const isText = (v: unknown): v is string => typeof v === "string";
const isName = (v: unknown): v is string => typeof v === "string" && v !== "";

/**
 * The variant of one line. No `seat` key: legacy, if the six fields are strings. A `seat` key:
 * attributed, if every attribution field is valid; otherwise malformed. A line with numeric `t` and
 * `cost` that is neither still counts toward the sums.
 */
function parseRow(line: string): Parsed | undefined {
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(line) as Record<string, unknown>;
		if (typeof raw.t !== "number" || typeof raw.cost !== "number") return undefined;
	} catch {
		return undefined;
	}
	const sixFields = isText(raw.sid) && isText(raw.cls) && isText(raw.model) && isText(raw.kind);
	if (!("seat" in raw)) {
		return sixFields ? { variant: "legacy", row: raw as LegacyRow } : { variant: "malformed", row: raw as MalformedRow };
	}
	const attributed = sixFields && isName(raw.seat) && isName(raw.role) && (raw.wo === null || isName(raw.wo));
	return attributed ? { variant: "attributed", row: raw as SpendRow } : { variant: "malformed", row: raw as MalformedRow };
}

/** A process's view of the ledger. Each segment is read only from its last offset. */
export class Ledger {
	readonly #dir: string;
	readonly #segments = new Map<string, Segment>();
	#torn = 0;
	#malformed = 0;
	#bytesRead = 0;

	constructor(dir: string) {
		this.#dir = dir;
	}

	/** Lines that did not parse, lines of the malformed variant, and bytes consumed from disk, since this reader was made. */
	stats(): { torn: number; malformed: number; bytesRead: number } {
		return { torn: this.#torn, malformed: this.#malformed, bytesRead: this.#bytesRead };
	}

	/** Parsed lines with `from <= t < to`, every variant. */
	parsed(from: number, to: number): Parsed[] {
		const out: Parsed[] = [];
		for (let day = utcDayStart(from); day < to; day += DAY_MS) {
			for (const p of this.#segment(segmentPath(this.#dir, utcDay(day))).parsed) {
				if (p.row.t >= from && p.row.t < to) out.push(p);
			}
		}
		return out;
	}

	/** Rows with `from <= t < to`, every variant as written. */
	rows(from: number, to: number): Parsed["row"][] {
		return this.parsed(from, to).map((p) => p.row);
	}

	sumBetween = (from: number, to: number): number => {
		let total = 0;
		for (const r of this.rows(from, to)) total += r.cost;
		return total;
	};

	/**
	 * UTC midnight of the oldest day segment, or null for an empty ledger. The sweep
	 * (bin/scratch-sweep) removes segments past 90 days, so this moves forward.
	 */
	firstDay(): number | null {
		let names: string[];
		try {
			names = readdirSync(join(this.#dir, "ledger"));
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
			throw err;
		}
		const days = names.flatMap((name) => {
			const m = DAY_FILE.exec(name);
			return m ? [m[1]!] : [];
		});
		if (days.length === 0) return null;
		const first = days.sort()[0]!;
		const t = Date.parse(`${first}T00:00:00Z`);
		if (!Number.isFinite(t)) throw new Error(`spend pace: ledger day file ${first}.jsonl is not a date`);
		return t;
	}

	#segment(file: string): Segment {
		let seg = this.#segments.get(file);
		if (!seg) {
			seg = { offset: 0, parsed: [] };
			this.#segments.set(file, seg);
		}
		let size: number;
		try {
			size = statSync(file).size;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return seg;
			throw err;
		}
		if (size < seg.offset) throw new Error(`spend pace: ledger segment shrank: ${file}`);
		if (size === seg.offset) return seg;
		const buf = Buffer.alloc(size - seg.offset);
		const fd = openSync(file, "r");
		let n: number;
		try {
			n = readSync(fd, buf, 0, buf.length, seg.offset);
		} finally {
			closeSync(fd);
		}
		const text = buf.subarray(0, n);
		const lastNewline = text.lastIndexOf(NEWLINE);
		if (lastNewline === -1) return seg;
		const complete = text.subarray(0, lastNewline + 1);
		seg.offset += complete.length;
		this.#bytesRead += complete.length;
		for (const line of complete.toString("utf8").split("\n")) {
			if (line === "") continue;
			const p = parseRow(line);
			if (!p) {
				this.#torn += 1;
				continue;
			}
			if (p.variant === "malformed") this.#malformed += 1;
			seg.parsed.push(p);
		}
		return seg;
	}
}
