/**
 * One seat-supervisor pass: read `who` and the wake directory, start the seats
 * that must be up, and alert the owner when one cannot start. The pass has no
 * chat session and sends nothing to a seat or a room.
 *
 * Design: `docs/design/seat-supervisor.md`. Ruling:
 * `decisions/sessions/008-seats-are-supervised.md`.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** A start gets this long to come online before the owner is told. */
export const GRACE_MS = 3 * 60_000;
/** How long an unanswered alert is left before it is sent again. */
export const ALERT_REPEAT_MS = 30 * 60_000;
export const SEAT_SUPERVISOR_DIR_ENV = "SEAT_SUPERVISOR_DIR";

/** The one cache root. Every path the pass writes is joined to it. */
export function seatSupervisorDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
	const override = env[SEAT_SUPERVISOR_DIR_ENV];
	if (override === undefined) return join(home, ".cache", "seat-supervisor");
	if (override === "") throw new Error(`${SEAT_SUPERVISOR_DIR_ENV} is empty; name a directory`);
	return override;
}

export const wakeDir = (root: string) => join(root, "wake");
export const statePath = (root: string) => join(root, "state.json");

export interface SeatRow {
	name: string;
	kind: string;
	online: boolean;
	session: string;
	sessionFile?: string;
	cwd: string;
}

export interface SeatState {
	startedAt?: number;
	alertedAt?: number;
	command?: string;
	error?: string;
	noSessionAlerted?: boolean;
}

export interface PassState {
	seats: Record<string, SeatState>;
}

export interface SupervisorIo {
	seats(): Promise<SeatRow[]>;
	wakeFiles(): string[];
	clearWake(name: string): void;
	window(seat: string): { pane: string; command: string; path: string } | undefined;
	ensureWindow(seat: string, cwd: string): void;
	sendText(seat: string, text: string): Promise<void>;
	sessionReadable(session: string, sessionFile: string | undefined): string | undefined;
	alert(text: string): Promise<void>;
	now(): number;
}

/** The one start command: the same string is typed and named in every alert. */
export const seatCommand = (session: string): string => `pi --session ${session}`;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface StateFailure {
	kind: string;
	detail: string;
}

function readState(file: string): { state: PassState; failure?: StateFailure } {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: { seats: {} } };
		return { state: { seats: {} }, failure: { kind: "unreadable", detail: `cannot read ${file}: ${errText(e)}` } };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (e) {
		return { state: { seats: {} }, failure: { kind: "not JSON", detail: `${file} is not JSON: ${errText(e)}` } };
	}
	if (!parsed || typeof parsed !== "object" || typeof (parsed as PassState).seats !== "object" || (parsed as PassState).seats === null || Array.isArray((parsed as PassState).seats)) {
		return { state: { seats: {} }, failure: { kind: "no seats table", detail: `${file} has no seats table` } };
	}
	return { state: parsed as PassState };
}

/** Keep the broken file for diagnosis, then let the pass write a fresh one under the same path. */
function quarantineState(file: string, failure: StateFailure): void {
	const kind = failure.kind.replace(/[^a-z0-9]+/gi, "-");
	renameSync(file, `${file}.bad-${kind}-${Date.now()}`);
}

/** A rejected alert is a journal line, never a failed pass. */
async function notify(io: SupervisorIo, lines: string[], text: string): Promise<void> {
	try {
		await io.alert(text);
		lines.push(`seat-supervisor: alerted the owner: ${text}`);
	} catch (e) {
		lines.push(`seat-supervisor: the owner alert failed: ${errText(e)}`);
	}
}

/** The repeat rule: an alert goes out once, then no sooner than `ALERT_REPEAT_MS`. */
async function repeat(io: SupervisorIo, lines: string[], st: SeatState | undefined, now: number, text: string): Promise<SeatState> {
	if (st?.alertedAt !== undefined && now - st.alertedAt < ALERT_REPEAT_MS) {
		return { ...st, noSessionAlerted: undefined };
	}
	await notify(io, lines, text);
	return { ...st, alertedAt: now, noSessionAlerted: undefined };
}

/** A once-only alert for a seat chatd cannot describe. It repeats only if the seat becomes startable and fails again. */
async function once(io: SupervisorIo, lines: string[], st: SeatState | undefined, text: string): Promise<SeatState> {
	if (st?.noSessionAlerted !== true) await notify(io, lines, text);
	return { ...st, noSessionAlerted: true, alertedAt: undefined };
}

/** The once-only flags say chatd had no facts; a startable seat no longer carries them. */
function startableState(st: SeatState | undefined): SeatState {
	return { ...st, noSessionAlerted: undefined };
}

/** A started seat that is still down gets one alert after the grace, then the repeat rule. */
async function startedAlert(
	io: SupervisorIo,
	lines: string[],
	name: string,
	st: SeatState | undefined,
	row: SeatRow,
	now: number,
	hasWake: boolean,
): Promise<SeatState> {
	const command = seatCommand(row.session);
	if (st?.error !== undefined) return repeat(io, lines, st, now, `${name} could not start: ${command}: ${st.error}`);
	if (st?.startedAt !== undefined && now - st.startedAt >= GRACE_MS) {
		const wakeText = hasWake ? "its wake file is still present" : "no wake file";
		return repeat(io, lines, st, now, `${name} did not come online after ${command} (${wakeText})`);
	}
	return startableState(st);
}

/**
 * One pass. Returns the lines the entry point prints. The state is written once
 * after every alert was attempted, so a failed write exits 1 without unsending
 * an alert.
 */
export async function superviseOnce(io: SupervisorIo, opts: { root: string; permanent: readonly string[] }): Promise<string[]> {
	const file = statePath(opts.root);
	const { state, failure } = readState(file);
	const lines: string[] = [];
	if (failure !== undefined) {
		// State is an optimization: one alert names the broken file, and a fresh state prevents
		// a repeat on every timer tick. A quarantine that fails is named by the journal.
		await notify(io, lines, `seat-supervisor cannot read its state: ${failure.detail}; starting with an empty state`);
		quarantineState(file, failure);
	}
	const rows = await io.seats();
	const byName = new Map(rows.map((row) => [row.name, row]));
	const wake = io.wakeFiles();
	const now = io.now();

	// The iteration set is exactly permanent ∪ wake, so every name below needs a decision.
	for (const name of [...new Set([...opts.permanent, ...wake])]) {
		const row = byName.get(name);
		const st = state.seats[name];
		const hasWake = wake.includes(name);

		if (row?.online === true) {
			if (st !== undefined || hasWake) {
				if (hasWake) io.clearWake(name);
				delete state.seats[name];
				lines.push(`seat-supervisor: ${name} is online`);
			}
			continue;
		}
		if (row === undefined) {
			state.seats[name] = await once(io, lines, st, `${name} is down and chatd has no session row for it; start it yourself`);
			continue;
		}
		if (row.kind !== "pi") {
			state.seats[name] = await repeat(io, lines, st, now, `${name} is down; it is a ${row.kind} seat, so start it yourself`);
			continue;
		}
		const command = seatCommand(row.session);
		if (row.session === "") {
			state.seats[name] = await once(io, lines, st, `${name} is down with no session id; start it yourself`);
			continue;
		}
		if (row.cwd === "") {
			state.seats[name] = await repeat(io, lines, st, now, `${name} is down with no cwd for ${command}; start it yourself`);
			continue;
		}
		// A window already running pi is a seat on its way up: no second start.
		const window = io.window(name);
		if (window?.command === "pi" || (st?.startedAt !== undefined && now - st.startedAt < GRACE_MS && st.error === undefined)) {
			if (st !== undefined) state.seats[name] = await startedAlert(io, lines, name, st, row, now, hasWake);
			continue;
		}

		let error: string | undefined;
		try {
			io.ensureWindow(name, row.cwd);
			error = io.sessionReadable(row.session, row.sessionFile);
			if (error === undefined) await io.sendText(name, command);
		} catch (e) {
			error = errText(e);
		}
		if (error !== undefined) {
			const alerted = await repeat(io, lines, st, now, `${name} could not start: ${command}: ${error}`);
			state.seats[name] = { ...alerted, startedAt: now, command, error };
			continue;
		}
		state.seats[name] = { startedAt: now, command };
		if (hasWake) await notify(io, lines, `${name} was down, starting it with ${command}`);
		continue;
	}

	mkdirSync(opts.root, { recursive: true });
	// A reader never sees a half-written state: an interruption between the write and
	// the rename leaves the previous state intact, so the next pass can still read it.
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
	renameSync(temp, file);
	return lines;
}
