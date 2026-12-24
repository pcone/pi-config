/**
 * The `bin/spend-pace` commands. The directory and the clock are arguments; the entry
 * script passes the environment's. Every number comes from the same functions the
 * gate calls, so the CLI and the gate cannot disagree.
 *
 *   status                                    the pace as the gate reads it for all plans, and the lean (read-only)
 *   refresh [plan]                            refresh stale anchors on demand (`opencode-go`, `openai`, `gemini`, `claude`)
 *   lean                                      the lean in one line, from stored state only
 *   lift <duration> --owner-event <event id> [--wo <work order>]  hold nothing until then (30m, 6h, 1d; at most 7d);
 *                                             with --wo, only that work order's requests
 *   restore [--wo <work order>]               remove the lift, or that work order's task lift
 *   report [--since D --until D] [--json]     the window's spend by seat, work order and role (§ Owner surface)
 */
import {
	CLASSES,
	MAX_LIFT_MS,
	METERED_PLAN_NAMES,
	METERED_PLANS,
	planStateDir,
	RELEASE_SPREAD_MS,
	type ClassName,
	type PlanName,
} from "./config.ts";
import { type Anchor, anchorIsStale, readAnchor, readAnchorHistory, storedAnchor } from "./anchor.ts";
import { composePace, composePlanPace, type Pace, gateFor } from "./compose.ts";
import { impliedRates, planDollarsPerPercent, skippedPairs } from "./calibrate.ts";
import { isName, Ledger, planDollars } from "./ledger.ts";
import { buildReport, renderReport, type Report } from "./report.ts";
import { DAY_MS, limitsFor, paceDayStart, utcDay, windowResetsAt } from "./pace.ts";
import { episodeOngoing, latestEpisode } from "./notice.ts";
import { holdReason } from "./hold.ts";
import { type ClaudeReading, leanLine, leanOf, piInputOf, readClaudeLimits } from "./lean.ts";
import { type PlanAuth, readAgy3pAnchor, refreshPlanAnchor, storedPlanAnchor } from "./source.ts";
import {
	clearLift,
	clearTaskLift,
	isCapActive,
	readCap,
	readLift,
	readTaskLifts,
	writeLift,
	writeTaskLift,
} from "./state.ts";

export interface CliIo {
	dir: string;
	/** agent-chat's statusline limits file (bin/sibling-couplings); read by `status` and `lean`. */
	claudeLimits: string;
	now: number;
	out(line: string): void;
	err(line: string): void;
}

export interface RefreshCliIo extends CliIo {
	/** Resolve usage credentials/runners for a plan during `spend-pace refresh`. */
	resolveAuth(plan: PlanName): Promise<PlanAuth>;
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

function formatWindowReset(resetsAtMs: number | undefined, now: number): string {
	if (resetsAtMs === undefined) return "unused";
	const passed = resetsAtMs <= now ? " (reset since)" : "";
	return `resets ${iso(resetsAtMs)}${passed}`;
}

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

/** A flag and its value, if the flag is present; `rest` is `argv` without both. */
function takeFlag(argv: string[], flag: string): { present: boolean; value: string | undefined; rest: string[] } {
	const i = argv.indexOf(flag);
	if (i < 0) return { present: false, value: undefined, rest: argv };
	return { present: true, value: argv[i + 1], rest: argv.filter((_, k) => k !== i && k !== i + 1) };
}

function lift(argv: string[], io: CliIo): number {
	const owner = takeFlag(argv, "--owner-event");
	const work = takeFlag(owner.rest, "--wo");
	const usage = "usage: spend-pace lift <duration> --owner-event <event id> [--wo <work order>]";
	if (work.rest.length !== 1) {
		io.err(usage);
		return 2;
	}
	const event = owner.value;
	// The CLI cannot verify the id. Requiring one makes a lift without the owner's say-so a visible lie.
	if (event === undefined || !/^\$\S+$/.test(event)) {
		io.err("spend-pace lift: --owner-event <event id> is required: the owner's chat event (it starts with $) that asked for the lift");
		return 2;
	}
	if (work.present && !isName(work.value)) {
		io.err(`spend-pace lift: --wo needs a work order name: got ${JSON.stringify(work.value)}`);
		return 2;
	}
	const until = io.now + parseDuration(work.rest[0]!);
	if (!Number.isSafeInteger(until)) throw new Error(`a lift of ${work.rest[0]} ends at no valid time`);
	if (work.present) {
		writeTaskLift(io.dir, work.value!, { until, ownerEvent: event, at: io.now });
		io.out(`lifted ${work.value} until ${iso(until)} on ${event}`);
		return 0;
	}
	writeLift(io.dir, { until, ownerEvent: event, at: io.now });
	io.out(`lifted until ${iso(until)} on ${event}`);
	return 0;
}

/** `restore`: the global lift, or with `--wo`, that work order's task lift. */
function restore(argv: string[], io: CliIo): number {
	const work = takeFlag(argv, "--wo");
	if (work.rest.length !== 0) {
		io.err("usage: spend-pace restore [--wo <work order>]");
		return 2;
	}
	if (!work.present) {
		io.out(clearLift(io.dir) ? "lift removed" : "no lift on record");
		return 0;
	}
	if (!isName(work.value)) {
		io.err(`spend-pace restore: --wo needs a work order name: got ${JSON.stringify(work.value)}`);
		return 2;
	}
	io.out(clearTaskLift(io.dir, work.value) ? `task lift on ${work.value} removed` : `no task lift on ${work.value} on record`);
	return 0;
}

/**
 * `held now`: `none` only when unarmed. Armed, it gives each class's answer from the gate; a held class
 * gives its reason. The answer is the gate's, not the episode's age.
 */
function heldNow(pace: Pace, now: number, prefix = "held now"): string {
	if (!pace.armed) return `${prefix}: none (unarmed: ${pace.why})`;
	const gates = (Object.keys(CLASSES) as ClassName[]).map((cls) => [cls, gateFor(pace, cls, null, now)] as const);
	const parts = gates.map(([cls, gate]) => {
		if (!gate.held) return `${cls} no`;
		const r = holdReason(cls, gate);
		return `${cls} yes (${r.what}, resumes ~${r.resumes})`;
	});
	return `${prefix}: ${parts.join(", ")}`;
}

/** Status lines for a weekly plan stored under `plans/<plan>` (read-only). */
function storedPlanStatusLines(dir: string, plan: PlanName, now: number): string[] {
	const pdir = planStateDir(dir, plan);
	const raw = readAnchor(pdir);
	const cap = readCap(dir, plan);
	const capped = isCapActive(cap, now);
	if (!raw && !capped) return [`${plan}: no reading`];
	const lines: string[] = [];
	if (raw) {
		lines.push(`${plan}: read ${iso(raw.at)}, ${Math.round((now - raw.at) / 1000)}s ago`);
		if (raw.rolling) lines.push(`${plan} 5h: ${raw.rolling.percent}% used, ${formatWindowReset(raw.rolling.resetsAtMs, now)}`);
		if (raw.weekly) lines.push(`${plan} 7d: ${raw.weekly.percent}% used, ${formatWindowReset(raw.weekly.resetsAtMs, now)}`);
	}
	if (capped && cap) {
		lines.push(`${plan} cap: since ${iso(cap.at)}, ${Math.round((now - cap.at) / 60_000)}m ago`);
	}
	if (raw) {
		const read = storedPlanAnchor(dir, plan, now, undefined, true);
		const pace = composePlanPace(dir, plan, now, read, true);
		if (pace.armed && Number.isFinite(pace.day.allowance)) {
			lines.push(`${plan} day: opened at ${pace.day.openPercent}%, ${pace.state.todayUse}% used today of ${pace.day.allowance.toFixed(2)}% allowed`);
		}
		lines.push(heldNow(pace, now, `${plan} held now`));
	}
	const ep = latestEpisode(pdir);
	if (ep) lines.push(`${plan} episode: ${formatEpisode(ep, now)}`);
	return lines;
}

/** Status lines for `agy`'s private 3P Claude quota (read-only; explicitly marked agy-only). */
function agy3pStatusLines(dir: string, now: number): string[] {
	const raw = readAgy3pAnchor(dir);
	if (!raw) return ["agy-3p: no reading (agy-only)"];
	const lines = [`agy-3p: read ${iso(raw.at)}, ${Math.round((now - raw.at) / 1000)}s ago (agy-only)`];
	if (raw.rolling) lines.push(`agy-3p 5h: ${raw.rolling.percent}% used, ${formatWindowReset(raw.rolling.resetsAtMs, now)}`);
	if (raw.weekly) lines.push(`agy-3p 7d: ${raw.weekly.percent}% used, ${formatWindowReset(raw.weekly.resetsAtMs, now)}`);
	return lines;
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
			if (w) out(`${name}: ${w.percent}% used, ${formatWindowReset(w.resetsAtMs, now)}`);
		}
	} else {
		out("anchor: none usable");
	}
	let claude: ClaudeReading | null = null;
	let claudeErr: string | undefined;
	try {
		claude = readClaudeLimits(io.claudeLimits);
	} catch (err) {
		claudeErr = err instanceof Error ? err.message : String(err);
	}
	if (claudeErr !== undefined) {
		out(`claude: error (${claudeErr})`);
	} else {
		for (const line of claudeLines(claude, now)) out(line);
		if (claude) {
			const claudeRead = storedPlanAnchor(dir, "claude", now, io.claudeLimits, true);
			const claudePace = composePlanPace(dir, "claude", now, claudeRead, true);
			if (claudePace.armed && Number.isFinite(claudePace.day.allowance)) {
				out(`claude day: opened at ${claudePace.day.openPercent}%, ${claudePace.state.todayUse}% used today of ${claudePace.day.allowance.toFixed(2)}% allowed`);
			}
			out(heldNow(claudePace, now, "claude held now"));
		}
	}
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
	if (claudeErr !== undefined) {
		out(`lean: unknown (${claudeErr})`);
	} else {
		const verdict = leanOf({ pi: piInputOf(pace), claude }, now);
		out(`lean: ${verdict.lean} (opus ${verdict.opusAllowed ? "allowed" : "off"}${verdict.claudeWorkers ? "" : "; claude workers paused"}) — ${verdict.why}`);
	}
	const l = readLift(dir);
	out(l ? `lift: until ${iso(l.until)}${l.until <= now ? " (expired)" : ""}, owner event ${l.ownerEvent}, set ${iso(l.at)}` : "lift: none");
	const taskLifts = Object.entries(readTaskLifts(dir));
	out(taskLifts.length === 0
		? "task lifts: none"
		: `task lifts: ${taskLifts.map(([wo, t]) => `${wo} until ${iso(t.until)}${t.until <= now ? " (expired)" : ""}, owner event ${t.ownerEvent}`).join("; ")}`);
	out(`episode: ${lastEpisode(dir, now)}`);
	const ledger = new Ledger(dir);
	const firstDay = ledger.firstDay();
	if (firstDay === null) {
		out("implied: no ledger rows");
	} else {
		const history = readAnchorHistory(dir);
		// The Go reading is calibrated against Go's dollars, not another metered plan's.
		const goDollars = (from: number, to: number) => planDollars(ledger, "opencode-go", from, to);
		const rates = impliedRates(history, goDollars, firstDay);
		for (const window of ["monthly", "rolling"] as const) {
			const rs = rates.filter((r) => r.window === window);
			const dollars = rs.reduce((s, r) => s + r.ledgerDollars, 0);
			const points = rs.reduce((s, r) => s + r.percentPoints, 0);
			const measured = points > 0 ? `$${(dollars / points).toFixed(2)} per percent over ${points} points` : "no data";
			out(`implied ${window}: ${measured}, plan $${planDollarsPerPercent(window).toFixed(2)} per percent`);
		}
		out(`implied skipped: ${skippedPairs(history, firstDay)} reading pairs before ${iso(firstDay)}`);
	}
	for (const plan of METERED_PLAN_NAMES) {
		if (plan === "opencode-go" || plan === "claude") continue;
		for (const line of storedPlanStatusLines(dir, plan, now)) out(line);
	}
	for (const line of agy3pStatusLines(dir, now)) out(line);
	return 0;
}

function formatEpisode(latest: { n: number; episode: { startedAt: number; lastSeen: number } }, now: number): string {
	const { n, episode } = latest;
	const state = episodeOngoing(episode, now) ? "ongoing" : "ended";
	return `#${n} began ${iso(episode.startedAt)}, last held ${Math.round((now - episode.lastSeen) / 1000)}s ago, ${state}`;
}

function lastEpisode(dir: string, now: number): string {
	const latest = latestEpisode(dir);
	return latest ? formatEpisode(latest, now) : "none";
}

function summarizeAnchor(anchor: Anchor): string {
	const parts: string[] = [];
	if (anchor.rolling) parts.push(`5h ${anchor.rolling.percent}%`);
	if (anchor.weekly) parts.push(`7d ${anchor.weekly.percent}%`);
	if (anchor.monthly) parts.push(`mo ${anchor.monthly.percent}%`);
	return parts.join(", ");
}

/**
 * `refresh [plan]`: refresh stale anchors on demand under each plan's shared lock.
 * Skips any plan whose anchor is fresh (`<= ANCHOR_REFRESH_MS`).
 */
export async function runRefreshCli(argv: string[], io: RefreshCliIo): Promise<number> {
	if (argv.length > 1) {
		io.err(`usage: spend-pace refresh [${METERED_PLAN_NAMES.join("|")}]`);
		return 2;
	}
	const target = argv[0];
	if (target !== undefined && !Object.hasOwn(METERED_PLANS, target)) {
		io.err(`spend-pace refresh: unknown plan ${JSON.stringify(target)}; plans: ${METERED_PLAN_NAMES.join(", ")}`);
		return 2;
	}
	const plans: readonly PlanName[] = target ? [target as PlanName] : METERED_PLAN_NAMES;
	let armedCount = 0;
	let failed = false;
	for (const plan of plans) {
		const pdir = planStateDir(io.dir, plan);
		const before = plan === "claude" ? undefined : readAnchor(pdir);
		const wasFresh = before !== undefined && !anchorIsStale(before, io.now);
		try {
			const auth = await io.resolveAuth(plan);
			const read = await refreshPlanAnchor(io.dir, plan, io.now, { claudeLimits: io.claudeLimits, ...auth });
			if (read.armed) {
				armedCount += 1;
				const verb = wasFresh ? "cached" : plan === "claude" ? "read" : "refreshed";
				io.out(`${plan}: ${verb} (${summarizeAnchor(read.anchor)})`);
			} else {
				if (target !== undefined) failed = true;
				io.out(`${plan}: unarmed (${read.why})`);
			}
			if (plan === "gemini") {
				const p3 = readAgy3pAnchor(io.dir);
				if (p3) io.out(`agy-3p: ${wasFresh ? "cached" : "refreshed"} (${summarizeAnchor(p3)}, agy-only)`);
			}
		} catch (err) {
			failed = true;
			io.err(`${plan}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return failed || (target === undefined && armedCount === 0) ? 1 : 0;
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

/** Run one synchronous command. Returns the exit code. (`refresh` is async: `runRefreshCli`.) */
export function runCli(argv: string[], io: CliIo): number {
	const [cmd, ...rest] = argv;
	try {
		if (cmd === "status" && rest.length === 0) return status(io);
		if (cmd === "lean" && rest.length === 0) return leanCmd(io);
		if (cmd === "lift") return lift(rest, io);
		if (cmd === "restore") return restore(rest, io);
		if (cmd === "report") return reportCmd(rest, io);
		io.err("usage: spend-pace status | refresh [plan] | lean | lift <duration> --owner-event <event id> [--wo <work order>] | restore [--wo <work order>] | report [--since <YYYY-MM-DD> --until <YYYY-MM-DD>] [--json]");
		return 2;
	} catch (err) {
		io.err(`spend-pace: ${err instanceof Error ? err.message : String(err)}`);
		return 1;
	}
}
