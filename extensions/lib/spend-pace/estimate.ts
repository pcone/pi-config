/**
 * The openai plan's estimate: ledger dollars over each window against the
 * allowance the owner's calibration set. The calibration is the only allowance
 * for a window; a window with none has no percent.
 */
import { CAP_MISS_UNDER, METERED_PLANS, WINDOW_PERCENT, type PlanName, type WindowName } from "./config.ts";
import { Ledger, planOf } from "./ledger.ts";
import { readCalibrations, readCap, writeCap, type Cap, type CapMiss } from "./state.ts";

/** One reader per directory: the footer's 60 s cycle then reads only appended bytes. */
const ledgers = new Map<string, Ledger>();

function ledgerFor(dir: string): Ledger {
	let ledger = ledgers.get(dir);
	if (!ledger) {
		ledger = new Ledger(dir);
		ledgers.set(dir, ledger);
	}
	return ledger;
}

export interface WindowMeter {
	name: WindowName;
	label: string;
	/** Ledger dollars this plan recorded over the window. */
	dollars: number;
	/** The calibrated estimate in whole percent, or null when the owner has stated no allowance for it. */
	percent: number | null;
	/** When the calibration behind `percent` was recorded; null while uncalibrated. */
	calibratedAtMs: number | null;
	/** Whether the plan's recorded cap still covers this window at the meter's `now`. */
	capped: boolean;
}

/** Dollars this plan recorded in `[from, to)`, every ledger variant included. */
export function planDollars(ledger: Ledger, plan: PlanName, from: number, to: number): number {
	let total = 0;
	for (const row of ledger.parsed(from, to)) {
		if (planOf(row.row) === plan) total += row.row.cost;
	}
	return total;
}

export interface PlanMeter {
	plan: PlanName;
	windows: WindowMeter[];
	/** The newest calibration across the plan's windows, or null. */
	calibratedAtMs: number | null;
	/** The cap's time while any window is still capped, else null. */
	capAtMs: number | null;
	/** The recorded calibration miss while any window is still capped, else null. */
	miss: CapMiss | null;
}

/** The plan's dollar sums and calibrated percents at `now`. Windows follow the table's order. */
export function planMeter(dir: string, plan: PlanName, now: number): PlanMeter {
	const calibrations = readCalibrations(dir, plan);
	const cap = readCap(dir, plan);
	const ledger = ledgerFor(dir);
	const windows = METERED_PLANS[plan].estimateWindows.map((w): WindowMeter => {
		const dollars = planDollars(ledger, plan, now - w.spanMs, now);
		const calibration = calibrations[w.name];
		return {
			name: w.name,
			label: w.label,
			dollars,
			percent: calibration ? Math.round(dollars / calibration.allowance * WINDOW_PERCENT) : null,
			calibratedAtMs: calibration ? calibration.at : null,
			capped: cap !== undefined && now - cap.at < w.spanMs,
		};
	});
	const times = windows.flatMap((w) => (w.calibratedAtMs === null ? [] : [w.calibratedAtMs]));
	let capAtMs: number | null = null;
	let miss: CapMiss | null = null;
	if (cap && windows.some((w) => w.capped)) {
		capAtMs = cap.at;
		miss = cap.miss;
	}
	return { plan, windows, calibratedAtMs: times.length > 0 ? Math.max(...times) : null, capAtMs, miss };
}

/** Record the plan's cap from the meter at that instant, replacing any earlier cap. */
export function recordCap(dir: string, plan: PlanName, now: number): Cap {
	const { windows } = planMeter(dir, plan, now);
	const estimates: Partial<Record<WindowName, number>> = {};
	let highest: CapMiss | undefined;
	for (const w of windows) {
		if (w.percent === null) continue;
		estimates[w.name] = w.percent;
		if (highest === undefined || w.percent > highest.estimate) {
			highest = { window: w.name, estimate: w.percent, gap: WINDOW_PERCENT - w.percent };
		}
	}
	const cap: Cap = {
		at: now,
		estimates,
		miss: highest === undefined || highest.estimate >= CAP_MISS_UNDER ? null : highest,
	};
	writeCap(dir, plan, cap);
	return cap;
}
