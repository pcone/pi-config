/**
 * The `bin/spend-pace` commands. The directory and the clock are arguments; the entry
 * script passes the environment's. Every number comes from the same functions the
 * gate calls, so the CLI and the gate cannot disagree.
 *
 *   status                                    the pace as the gate reads it
 *   lift <duration> --owner-event <event id>  hold nothing until then (30m, 6h, 1d)
 *   restore                                   remove the lift
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CLASSES, WINDOW_PERCENT, type ClassName } from "./config.ts";
import { readAnchorHistory, storedAnchor } from "./anchor.ts";
import { composePace } from "./compose.ts";
import { impliedRates, planDollarsPerPercent } from "./calibrate.ts";
import { Ledger } from "./ledger.ts";
import { clearLift, readLift, writeLift } from "./state.ts";

export interface CliIo {
	dir: string;
	now: number;
	out(line: string): void;
	err(line: string): void;
}

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `6h` to milliseconds. Throws on anything else: a lift's length is never guessed. */
export function parseDuration(text: string): number {
	const m = /^(\d+)([mhd])$/.exec(text);
	const n = m ? Number(m[1]) : 0;
	if (!m || n <= 0) throw new Error(`a duration is a whole number and m, h or d, as 30m, 6h or 1d: got ${JSON.stringify(text)}`);
	return n * UNITS[m[2]!]!;
}

const iso = (ms: number) => new Date(ms).toISOString();

function lift(argv: string[], io: CliIo): number {
	const i = argv.indexOf("--owner-event");
	const event = i < 0 ? undefined : argv[i + 1];
	const rest = argv.filter((_, k) => k !== i && k !== i + 1);
	if (rest.length !== 1) {
		io.err("usage: spend-pace lift <duration> --owner-event <event id>");
		return 2;
	}
	// The CLI cannot verify the id. Requiring one makes a lift without the owner's say-so a visible lie.
	if (event === undefined || !/^\$\S+$/.test(event)) {
		io.err("spend-pace lift: --owner-event <event id> is required: the owner's chat event (it starts with $) that asked for the lift");
		return 2;
	}
	const until = io.now + parseDuration(rest[0]!);
	writeLift(io.dir, { until, ownerEvent: event, at: io.now });
	io.out(`lifted until ${iso(until)} on ${event}`);
	return 0;
}

function status(io: CliIo): number {
	const { dir, now, out } = io;
	const read = storedAnchor(dir, now);
	const pace = composePace(dir, now, read);
	if (read.armed) {
		const { anchor } = read;
		out(`anchor: read ${iso(anchor.at)}, ${Math.round((now - anchor.at) / 1000)}s ago`);
		for (const name of ["monthly", "rolling", "weekly"] as const) {
			const w = anchor[name];
			if (w) out(`${name}: ${w.percent}% used, resets ${iso(w.resetsAtMs)}`);
		}
	} else {
		out("anchor: none usable");
	}
	if (pace.armed) {
		out("armed: yes");
		out(`day: opened at ${pace.day.openPercent}%, ${pace.state.todayUse}% used today of ${pace.day.allowance.toFixed(2)}% allowed`);
		for (const cls of Object.keys(CLASSES) as ClassName[]) {
			const c = CLASSES[cls];
			out(`limit ${cls}: day ${(pace.day.allowance * c.dayFactor).toFixed(2)}%, 5h and 7d ${WINDOW_PERCENT * c.capFraction}%, release delay ${c.releaseDelayMs / 1000}s`);
		}
	} else {
		out(`armed: no (${pace.why}); nothing is held`);
	}
	const l = readLift(dir);
	out(l ? `lift: until ${iso(l.until)}${l.until <= now ? " (expired)" : ""}, owner event ${l.ownerEvent}, set ${iso(l.at)}` : "lift: none");
	out(`episode: ${lastEpisode(dir, now)}`);
	const rates = impliedRates(readAnchorHistory(dir), new Ledger(dir).sumBetween);
	for (const window of ["monthly", "rolling"] as const) {
		const rs = rates.filter((r) => r.window === window);
		const dollars = rs.reduce((s, r) => s + r.ledgerDollars, 0);
		const points = rs.reduce((s, r) => s + r.percentPoints, 0);
		const measured = points > 0 ? `$${(dollars / points).toFixed(2)} per percent over ${points} points` : "no data";
		out(`implied ${window}: ${measured}, plan $${planDollarsPerPercent(window).toFixed(2)} per percent`);
	}
	return 0;
}

function lastEpisode(dir: string, now: number): string {
	let files: string[];
	try {
		files = readdirSync(join(dir, "episode"));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return "none";
		throw err;
	}
	const numbers = files.map((f) => /^(\d+)\.json$/.exec(f)?.[1]).filter((n): n is string => n !== undefined).map(Number);
	if (numbers.length === 0) return "none";
	const n = Math.max(...numbers);
	const ep = JSON.parse(readFileSync(join(dir, "episode", `${n}.json`), "utf8")) as { startedAt: number; lastSeen: number };
	return `#${n} began ${iso(ep.startedAt)}, last held ${Math.round((now - ep.lastSeen) / 1000)}s ago`;
}

/** Run one command. Returns the exit code. */
export function runCli(argv: string[], io: CliIo): number {
	const [cmd, ...rest] = argv;
	try {
		if (cmd === "status" && rest.length === 0) return status(io);
		if (cmd === "lift") return lift(rest, io);
		if (cmd === "restore" && rest.length === 0) {
			io.out(clearLift(io.dir) ? "lift removed" : "no lift on record");
			return 0;
		}
		io.err("usage: spend-pace status | lift <duration> --owner-event <event id> | restore");
		return 2;
	} catch (err) {
		io.err(`spend-pace: ${err instanceof Error ? err.message : String(err)}`);
		return 1;
	}
}
