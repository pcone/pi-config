/**
 * The hold: a request of class `cls` waits while `gateFor` says no, and goes
 * after its class's release delay. Time, sleep and randomness are injected; the
 * pace is read through `pace`, which never touches the network.
 */
import { CLASSES, HOLD_POLL_MS, RELEASE_SPREAD_MS, type ClassName, type PlanName } from "./config.ts";
import { type ArmedPace, type Gate, gateFor, type Pace } from "./compose.ts";
import { DAY_MS, limitsFor, windowResetsAt } from "./pace.ts";
import type { Episode } from "./notice.ts";

/** Owner-ruled clause on every held reply (2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`). */
export const OTHER_PROVIDERS_CLAUSE = "this doesn't affect other providers";

export interface HoldIo {
	now(): number;
	/** Resolves after `ms`, or at once when `signal` aborts. */
	sleep(ms: number, signal: AbortSignal | undefined): Promise<void>;
	random(): number;
}

/** A sleep on the event loop that an abort cuts short. */
export function abortableSleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) return resolve();
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done, { once: true });
	});
}

/** What a holder shows while it waits. */
export interface HoldTick {
	cls: ClassName;
	/** Why the request waits: the verdict's reason. */
	why: Extract<Gate, { held: true }>["why"];
	pace: ArmedPace;
	now: number;
	since: number;
}

export type Admission = "admitted" | "aborted";

/**
 * Wait until the request may go: at once when it is not held. Calls `onTick` on each
 * evaluation that holds, the first one included, so the tick is a heartbeat every
 * HOLD_POLL_MS. Calls `onClear` once when a held request's gate clears, before the release
 * delay; an abort is not a clear. Returns `aborted` as soon as `signal` aborts: the caller's
 * request then fails as aborted through the provider's own path.
 */
export async function awaitAdmission(args: {
	cls: ClassName;
	/** The request's work order, null for none. A task lift on it lets the request go. */
	wo: string | null;
	signal: AbortSignal | undefined;
	io: HoldIo;
	pace: (now: number) => Pace;
	onTick: (tick: HoldTick) => void;
	onClear: (now: number) => void;
}): Promise<Admission> {
	const { cls, wo, signal, io, pace, onTick, onClear } = args;
	const evaluate = (now: number) => gateFor(pace(now), cls, wo, now);
	const since = io.now();
	let gate = evaluate(since);
	if (!gate.held) return "admitted";
	while (gate.held) {
		onTick({ cls, why: gate.why, pace: gate.pace, now: io.now(), since });
		await io.sleep(HOLD_POLL_MS, signal);
		if (signal?.aborted) return "aborted";
		gate = evaluate(io.now());
	}
	onClear(io.now());
	// The owner class (base 0) goes at once. Other classes spread their release over RELEASE_SPREAD_MS.
	const base = CLASSES[cls].releaseDelayMs;
	if (base > 0) {
		await io.sleep(base + RELEASE_SPREAD_MS * io.random(), signal);
		if (signal?.aborted) return "aborted";
	}
	return "admitted";
}

const hhmm = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;

/** What is over its limit, and when the limit stops holding: a window's reset, or the next pace day. */
export function holdReason(
	cls: ClassName,
	gate: Pick<Extract<Gate, { held: true }>, "why" | "pace">,
): { what: string; resumes: string } {
	const { state, anchor } = gate.pace;
	const limit = limitsFor(cls, state.allowance);
	switch (gate.why) {
		case "day":
			return { what: `day ${state.todayUse}% (whole steps) of ${limit.day.toFixed(1)}%`, resumes: hhmm(gate.pace.dayStart + DAY_MS) };
		case "rolling":
			return { what: `5h ${state.usedRolling}% of ${limit.rolling}%`, resumes: hhmm(windowResetsAt("rolling", anchor)) };
		case "weekly":
			return { what: `7d ${state.usedWeekly}% of ${limit.weekly}%`, resumes: hhmm(windowResetsAt("weekly", anchor)) };
	}
}

/** The command a session runs when the owner answers the notice with "lift 6h". */
const liftCommand = (bin: string) => `${bin} lift 6h --owner-event <the owner's event id>`;

/**
 * The refusal message for a mechanical hook hold (e.g. Claude Code `PreToolUse` / `UserPromptSubmit`).
 * Names the provider and states `OTHER_PROVIDERS_CLAUSE`.
 */
export function holdRefusalText(
	cls: ClassName,
	gate: Pick<Extract<Gate, { held: true }>, "why" | "pace">,
): string {
	const r = holdReason(cls, gate);
	return `spend pace: ${gate.pace.plan} ${cls} requests are held (${r.what}), resuming ~${r.resumes} — ${OTHER_PROVIDERS_CLAUSE}.`;
}

/**
 * The hold's status line. The elapsed seconds change on every tick: this line is a held
 * child's heartbeat, on HOLD_STATUS_KEY. Names the provider and states `OTHER_PROVIDERS_CLAUSE`.
 */
export function holdText(t: HoldTick, bin: string): string {
	const r = holdReason(t.cls, t);
	const waited = Math.round((t.now - t.since) / 1000);
	return `held (${t.pace.plan} ${t.cls}): ${r.what} · resumes ~${r.resumes} · ${waited}s · ${OTHER_PROVIDERS_CLAUSE} · the owner replies "lift 6h" to the #peers notice; a session then runs: ${liftCommand(bin)}`;
}

/** The one line a hold episode posts. The command is the lift's only door (owner O4). */
export function holdNotice(t: HoldTick, bin: string): string {
	const r = holdReason(t.cls, t);
	return (
		`spend pace: ${t.pace.plan} ${t.cls} requests are held (${r.what}), resuming ~${r.resumes} (${OTHER_PROVIDERS_CLAUSE}). ` +
		`Owner: reply "lift 6h" to lift. A session that hears it runs ${liftCommand(bin)}.`
	);
}

/** The one line a class posts when its hold in episode `n` ends. The release spreads over RELEASE_SPREAD_MS. */
export function holdEndNotice(cls: ClassName, n: number, episode: Episode, plan: PlanName = "opencode-go"): string {
	const ms = episode.lastSeen - episode.startedAt;
	const held = ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`;
	return (
		`spend pace: ${plan} ${cls} requests are no longer held (episode #${n}, held ${held}). ` +
		`Held sessions resume over up to ${RELEASE_SPREAD_MS / 60_000} minutes.`
	);
}
