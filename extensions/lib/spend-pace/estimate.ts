/**
 * The openai plan's estimate: ledger dollars over each window against the
 * allowance the owner's calibration set. The calibration is the only allowance
 * for a window; a window with none has no percent.
 */
import { METERED_PLANS, WINDOW_PERCENT, type PlanName, type WindowName } from "./config.ts";
import { Ledger, planOf } from "./ledger.ts";
import { readCalibrations } from "./state.ts";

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
}

/** The plan's dollar sums and calibrated percents at `now`. Windows follow the table's order. */
export function planMeter(dir: string, plan: PlanName, now: number): PlanMeter {
	const calibrations = readCalibrations(dir, plan);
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
		};
	});
	const times = windows.flatMap((w) => (w.calibratedAtMs === null ? [] : [w.calibratedAtMs]));
	return { plan, windows, calibratedAtMs: times.length > 0 ? Math.max(...times) : null };
}
