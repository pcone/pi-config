// Monte Carlo of the pi month under the spend-pace day rule (pace.ts dayAllowance, imported, not copied).
// Usage: bun docs/data/spend_pace_sim.ts [runs]. Findings: docs/investigations/spend-pace-rounding-2026-12.md
import { dayAllowance } from "../../extensions/lib/spend-pace/pace.ts";

type Gate = "exact" | "up" | "down" | "est" | "carry"; // exact: true fractional reading; up: hold at first whole step at/over (current); down: hold at last whole step at/under
type Page = "floor" | "round";
const L = 30, RUNS = Number(process.argv[2] ?? 4000);
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

// Demand: what the seats would spend today with no hold, in % of month.
const DEMANDS: Record<string, () => number> = {
	"always hungry (wants 8%/day)": () => 8,
	"variable (mean 3.5%, 1 in 7 days idle)": () => (rand() < 1 / 7 ? 0.2 : Math.max(0, 3.5 * Math.exp(0.5 * normal() - 0.125))),
	"light (mean 2.5%)": () => Math.max(0, 2.5 * Math.exp(0.5 * normal() - 0.125)),
};
const OVERRUN = () => 0.3 * rand(); // in-flight work finishing after the trip, % of month

function shown(t: number, page: Page) { return page === "floor" ? Math.floor(t + 1e-9) : Math.round(t); }

function month(gate: Gate, page: Page, demand: () => number) {
	let T = 0, debt = 0; const days: number[] = []; const allow: number[] = []; let capDay = 0;
	for (let day = 1; day <= L; day++) {
		const d = L - day + 1;
		const open = gate === "exact" ? T : shown(T, page);
		const a = dayAllowance({ periodDays: L, daysLeft: d, remaining: 100 - open });
		allow.push(a);
		const want = demand(); const start = T;
		// Today's use as the hold sees it, against T after spending x.
		// est: whole page steps plus a local estimate of the fraction since the last step, off by up to ±20%.
		const err = 1 + 0.4 * (rand() - 0.5);
		const seen = (x: number) =>
			gate === "exact" ? start + x - open
			: gate === "est" ? shown(start + x, page) - open + Math.min(0.999, Math.max(0, (start + x - shown(start + x, page)) * err))
			: shown(start + x, page) - open;
		// carry: stop at a whole step, choosing the one that keeps the running sum of (step - allowance) nearest 0.
		const limit = gate === "down" ? Math.floor(a + 1e-9) : gate === "carry" ? Math.max(0, Math.round(a - debt)) : a;
		let used: number;
		if (seen(0) >= limit) used = 0;
		else {
			// Smallest x in (0, want] where seen(x) >= limit; spend continuously, then the overrun.
			let x = 0; const step = 0.001;
			while (x < want && seen(x) < limit) x += step;
			used = x >= want ? want : x + OVERRUN();
		}
		used = Math.min(used, 100 - T); // the provider stops at 100
		if (T + used >= 100 - 1e-9 && !capDay) capDay = day;
		if (gate === "carry") debt += shown(T + used, page) - open - a;
		T += used; days.push(used);
	}
	return { total: T, days, allow, capDay };
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))];
const f = (x: number) => x.toFixed(1);
for (const [name, demand] of Object.entries(DEMANDS)) {
	console.log(`\n== demand: ${name}`);
	console.log("gate              page   | month used p10/p50/p90 | hit 100% early | day use p10/p50/p90 | worst day | lowest allowance");
	for (const gate of ["exact", "up", "down", "est", "carry"] as Gate[]) for (const page of (gate === "exact" ? ["floor"] : ["floor", "round"]) as Page[]) {
		const totals: number[] = [], all: number[] = [], allows: number[] = []; let early = 0;
		for (let r = 0; r < RUNS; r++) { const m = month(gate, page, demand); totals.push(m.total); all.push(...m.days); allows.push(Math.min(...m.allow)); if (m.capDay && m.capDay < L) early++; }
		const label = { exact: "exact (reference)", up: "up: 3.4→stop at 4", down: "down: 3.4→stop at 3", est: "est: step + local", carry: "carry: alternate 3/4" }[gate];
		console.log(`${label.padEnd(18)}${(gate === "exact" ? "-" : page).padEnd(7)}| ${f(pct(totals, .1))}/${f(pct(totals, .5))}/${f(pct(totals, .9))}`.padEnd(51) +
			`| ${(100 * early / RUNS).toFixed(0)}% of months`.padEnd(17) + `| ${f(pct(all, .1))}/${f(pct(all, .5))}/${f(pct(all, .9))}`.padEnd(21) + `| ${f(Math.max(...all))}`.padEnd(12) + `| ${f(pct(allows, .5))}`);
	}
}
