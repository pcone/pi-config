/**
 * The `bin/spend-pace` commands. The directory and the clock are arguments; the entry
 * script passes the environment's. Every number comes from the same functions the
 * gate calls, so the CLI and the gate cannot disagree.
 *
 *   status                                    the pace as the gate reads it, the Claude limits reading, and the lean
 *   lean                                      the lean in one line, from stored state only
 *   lift <duration> --owner-event <event id>  hold nothing until then (30m, 6h, 1d; at most 7d)
 *   restore                                   remove the lift
 *   report [--since D --until D] [--json]     the window's spend by seat, work order and role (§ Owner surface)
 */
import { CLASSES, MAX_LIFT_MS, RELEASE_SPREAD_MS, type ClassName } from "./config.ts";
import { readAnchor, readAnchorHistory, storedAnchor } from "./anchor.ts";
import { composePace, type Pace, gateFor } from "./compose.ts";
import { impliedRates, planDollarsPerPercent, skippedPairs } from "./calibrate.ts";
import { Ledger } from "./ledger.ts";
import { buildReport, renderReport, type Report } from "./report.ts";
import { DAY_MS, limitsFor, paceDayStart, utcDay, windowResetsAt } from "./pace.ts";
import { episodeOngoing, latestEpisode } from "./notice.ts";
import { holdReason } from "./hold.ts";
import { type ClaudeReading, leanLine, leanOf, piInputOf, readClaudeLimits } from "./lean.ts";
import { clearLift, readLift, writeLift } from "./state.ts";

export interface CliIo {
	dir: string;
	/** agent-chat's statusline limits file (bin/sibling-couplings); read by `status` only. */
	claudeLimits: string;
	now: number;
	out(line: string): void;
	err(line: string): void;
}

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `6h` to milliseconds. Throws on anything else, or on a lift over MAX_LIFT_MS: a lift's length is never guessed. */
export function parseDuration(text: string): number {
	const m = /^(\d+)([mhd])$/.exec(text);
	const n = m ? Number(m[1]) : 0;
	if (!m || n <= 0) throw new Error(`a duration is a whole number and m, h or d, as 30m, 6h or 1d: got ${JSON.stringify(text)}`);
	const ms = n * UNITS[m[2]!]!;
	if (!(ms <= MAX_LIFT_MS)) throw new Error(`a lift is at most ${MAX_LIFT_MS / UNITS.d!}d: got ${JSON.stringify(text)}`);
	return ms;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The Claude limits lines of `status`. A window whose reset has passed is marked, since its percentage is from before the reset. */
function claudeLines(reading: ClaudeReading | null, now: number): string[] {
	if (!reading) return ["claude: no reading"];
	const lines = [`claude: read ${iso(reading.at)}, ${Math.round((now - reading.at) / 1000)}s ago`];
	for (const [name, label] of [["five_hour", "claude 5h"], ["seven_day", "claude 7d"]] as const) {
		const w = reading[name];
		if (!w) continue;
		const passed = w.resets_at * 1000 <= now ? " (reset since)" : "";
		lines.push(`${label}: ${w.used_percentage}% used, resets ${iso(w.resets_at * 1000)}${passed}`);
	}
	return lines;
}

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
	if (!Number.isSafeInteger(until)) throw new Error(`a lift of ${rest[0]} ends at no valid time`);
	writeLift(io.dir, { until, ownerEvent: event, at: io.now });
	io.out(`lifted until ${iso(until)} on ${event}`);
	return 0;
}

/**
 * `held now`: `none` only when unarmed. Armed, it gives each class's answer from the gate; a held class
 * gives its reason. The answer is the gate's, not the episode's age.
 */
function heldNow(pace: Pace, now: number): string {
	if (!pace.armed) return `held now: none (unarmed: ${pace.why})`;
	const gates = (Object.keys(CLASSES) as ClassName[]).map((cls) => [cls, gateFor(pace, cls, now)] as const);
	const parts = gates.map(([cls, gate]) => {
		if (!gate.held) return `${cls} no`;
		const r = holdReason(cls, gate);
		return `${cls} yes (${r.what}, resumes ~${r.resumes})`;
	});
	return `held now: ${parts.join(", ")}`;
}

function status(io: CliIo): number {
	const { dir, now, out } = io;
	const read = storedAnchor(dir, now);
	const pace = composePace(dir, now, read, true);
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
	const claude = readClaudeLimits(io.claudeLimits);
	for (const line of claudeLines(claude, now)) out(line);
	out(heldNow(pace, now));
	if (pace.armed) {
		out("armed: yes");
		out(`day: opened at ${pace.day.openPercent}%, ${pace.state.todayUse}% used today of ${pace.day.allowance.toFixed(2)}% allowed`);
		out(`use: day ${pace.state.todayUse}%, 5h ${pace.state.usedRolling}%, 7d ${pace.state.usedWeekly}%`);
		for (const cls of Object.keys(CLASSES) as ClassName[]) {
			const limit = limitsFor(cls, pace.day.allowance);
			const { releaseDelayMs } = CLASSES[cls];
			const release = releaseDelayMs > 0 ? `${releaseDelayMs / 1000}s plus up to ${RELEASE_SPREAD_MS / 1000}s spread` : "0s";
			out(`held above (${cls}): day ${limit.day.toFixed(2)}%, 5h ${limit.rolling}%, 7d ${limit.weekly}%, release delay ${release}`);
		}
	} else {
		out(`armed: no (${pace.why}); nothing is held`);
	}
	const verdict = leanOf({ pi: piInputOf(pace), claude }, now);
	out(`lean: ${verdict.lean} (opus ${verdict.opusAllowed ? "allowed" : "off"}${verdict.claudeWorkers ? "" : "; claude workers paused"}) — ${verdict.why}`);
	const l = readLift(dir);
	out(l ? `lift: until ${iso(l.until)}${l.until <= now ? " (expired)" : ""}, owner event ${l.ownerEvent}, set ${iso(l.at)}` : "lift: none");
	out(`episode: ${lastEpisode(dir, now)}`);
	const ledger = new Ledger(dir);
	const firstDay = ledger.firstDay();
	if (firstDay === null) {
		out("implied: no ledger rows");
		return 0;
	}
	const history = readAnchorHistory(dir);
	const rates = impliedRates(history, ledger.sumBetween, firstDay);
	for (const window of ["monthly", "rolling"] as const) {
		const rs = rates.filter((r) => r.window === window);
		const dollars = rs.reduce((s, r) => s + r.ledgerDollars, 0);
		const points = rs.reduce((s, r) => s + r.percentPoints, 0);
		const measured = points > 0 ? `$${(dollars / points).toFixed(2)} per percent over ${points} points` : "no data";
		out(`implied ${window}: ${measured}, plan $${planDollarsPerPercent(window).toFixed(2)} per percent`);
	}
	out(`implied skipped: ${skippedPairs(history, firstDay)} reading pairs before ${iso(firstDay)}`);
	return 0;
}

function lastEpisode(dir: string, now: number): string {
	const latest = latestEpisode(dir);
	if (!latest) return "none";
	const { n, episode } = latest;
	const state = episodeOngoing(episode, now) ? "ongoing" : "ended";
	return `#${n} began ${iso(episode.startedAt)}, last held ${Math.round((now - episode.lastSeen) / 1000)}s ago, ${state}`;
}

/** `lean`: one line, exit 0 always (a failure is `unknown` inside the line). */
function leanCmd(io: CliIo): number {
	io.out(leanLine(io.dir, io.claudeLimits, io.now));
	return 0;
}

/** `YYYY-MM-DD` as UTC midnight. Throws on anything else, including a day the calendar does not have. */
function utcDateMs(text: string): number {
	const ms = Date.parse(`${text}T00:00:00Z`);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(ms) || utcDay(ms) !== text) {
		throw new Error(`a date is YYYY-MM-DD: got ${JSON.stringify(text)}`);
	}
	return ms;
}

/**
 * `report`: the window's spend (§ Owner surface). The default window is the current pace day; with
 * `--since` and `--until` both, it is those UTC days, both included. Exit 1 when the leaves and buckets
 * miss the ledger's sum.
 */
function reportCmd(argv: string[], io: CliIo): number {
	const usage = "usage: spend-pace report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]  (both dates or neither; --until is included)";
	const flags: Record<string, string | undefined> = {};
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--json" && !json) json = true;
		else if ((arg === "--since" || arg === "--until") && flags[arg] === undefined && argv[i + 1] !== undefined) {
			flags[arg] = argv[++i];
		} else {
			io.err(usage);
			return 2;
		}
	}
	const since = flags["--since"];
	const until = flags["--until"];
	if ((since === undefined) !== (until === undefined)) {
		io.err(usage);
		return 2;
	}
	const anchor = readAnchor(io.dir);
	if (!anchor) throw new Error("spend pace: no stored anchor (anchor.json), so the pace day is not computable");
	const renewal = windowResetsAt("monthly", anchor);
	const from = since === undefined ? paceDayStart(io.now, renewal) : utcDateMs(since);
	const to = until === undefined ? from + DAY_MS : utcDateMs(until) + DAY_MS;
	if (from >= to) {
		io.err("spend-pace report: --since is after --until");
		return 2;
	}
	const ledger = new Ledger(io.dir);
	const parsed = ledger.parsed(from, to);
	const ledgerSum = ledger.sumBetween(from, to);
	const { torn, malformed } = ledger.stats();
	return emitReport(buildReport({ from, to, renewal, parsed, torn, malformedLines: malformed, ledgerSum }), io, json);
}

/** Print a report as text or JSON. Exit 1 when it does not reconcile with the ledger sum. */
export function emitReport(report: Report, io: CliIo, json: boolean): number {
	if (json) io.out(JSON.stringify(report));
	else for (const line of renderReport(report)) io.out(line);
	if (!report.reconciled) {
		io.err("spend-pace report: the leaves and buckets do not equal the ledger sum");
		return 1;
	}
	return 0;
}

/** Run one command. Returns the exit code. */
export function runCli(argv: string[], io: CliIo): number {
	const [cmd, ...rest] = argv;
	try {
		if (cmd === "status" && rest.length === 0) return status(io);
		if (cmd === "lean" && rest.length === 0) return leanCmd(io);
		if (cmd === "lift") return lift(rest, io);
		if (cmd === "restore" && rest.length === 0) {
			io.out(clearLift(io.dir) ? "lift removed" : "no lift on record");
			return 0;
		}
		if (cmd === "report") return reportCmd(rest, io);
		io.err("usage: spend-pace status | lean | lift <duration> --owner-event <event id> | restore | report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]");
		return 2;
	} catch (err) {
		io.err(`spend-pace: ${err instanceof Error ? err.message : String(err)}`);
		return 1;
	}
}
