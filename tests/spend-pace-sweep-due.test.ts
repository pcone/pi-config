/**
 * The Fable sweep's due rule (docs/design/spend-pace.md § Sweep due): the due count, the gate,
 * opensAt, the verdict's kinds, the progress record and the line texts. Pure; no file, no clock.
 */
import { describe, expect, it } from "bun:test";
import {
	type ClaudeReading,
	claudeSide,
	gateOf,
	leanOf,
	opensAtOf,
	opusAllowedOf,
	type StartedRecord,
	type SweepCount,
	sweepDueLine,
	sweepDueOf,
} from "../extensions/lib/spend-pace/index.ts";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const HOUR = 3_600_000;
const WEEK_MS = 604_800_000;

/** A reading taken at `at` (default a minute before NOW), 7-day window at `used` percent, resetting `resetsIn` ms after NOW. */
function reading(p: { used: number; resetsIn: number; at?: number; five?: { used: number; resetsIn: number } }): ClaudeReading {
	return {
		at: p.at ?? NOW - 60_000,
		seven_day: { used_percentage: p.used, resets_at: (NOW + p.resetsIn) / 1000 },
		...(p.five ? { five_hour: { used_percentage: p.five.used, resets_at: (NOW + p.five.resetsIn) / 1000 } } : {}),
	};
}

/** Half the week gone at NOW: the 7-day window resets in half a week. */
const HALF = WEEK_MS / 2;

const count = (unreviewed: number): SweepCount => ({ kind: "count", unreviewed, marker: "m1" });

/** Whether the gate is open for `r` taken at `t`, a copy of the reading with `at = t` so staleness is not what is tested. */
const gateKindAt = (r: ClaudeReading, t: number) => gateOf({ ...r, at: t }, t).kind;

/** A due count of 41 with a fresh open reading and the started record `started`. */
const dueWith = (started: StartedRecord | null, marker = "m1") =>
	sweepDueOf({ count: { kind: "count", unreviewed: 41, marker }, started, reading: reading({ used: 10, resetsIn: HALF }) }, NOW);

describe("due count", () => {
	it("due count 39, 40, 41: not-due, due, due", () => {
		const open = reading({ used: 10, resetsIn: HALF });
		const kinds = [39, 40, 41].map((n) => sweepDueOf({ count: count(n), started: null, reading: open }, NOW).kind);
		expect(kinds).toEqual(["not-due", "due", "due"]);
	});
});

describe("gate", () => {
	it("gate ratio exactly 0.85 is open; one step over is closed", () => {
		// 0.425 is exactly half of 0.85 in binary, and the half week makes the elapsed exactly 0.5.
		expect(gateOf(reading({ used: 42.5, resetsIn: HALF }), NOW).kind).toBe("open");
		expect(gateOf(reading({ used: 42.6, resetsIn: HALF }), NOW).kind).toBe("closed");
	});

	it("gate floor: 29 and 30 quota left (71 and 70 used at 90% of the week elapsed, ratio about 0.78): closed, open", () => {
		const resetsIn = Math.round(0.1 * WEEK_MS);
		expect(gateOf(reading({ used: 71, resetsIn }), NOW).kind).toBe("closed");
		expect(gateOf(reading({ used: 70, resetsIn }), NOW).kind).toBe("open");
	});

	it("gate 5-hour: 79 and 80 at ratio 0.1: open, closed", () => {
		expect(gateOf(reading({ used: 5, resetsIn: HALF, five: { used: 79, resetsIn: HOUR } }), NOW).kind).toBe("open");
		const closed = gateOf(reading({ used: 5, resetsIn: HALF, five: { used: 80, resetsIn: HOUR } }), NOW);
		expect(closed.kind).toBe("closed");
		if (closed.kind === "closed") expect(closed.why).toBe("Claude 5h at 80% (stop 80%)");
	});

	it("gate Opus term is opusAllowedOf: it agrees with leanOf on a grid", () => {
		const cells = [10, 42.5];
		const fives = [undefined, 50, 79, 80];
		for (const used of cells) {
			for (const five of fives) {
				const r = reading({ used, resetsIn: HALF, five: five === undefined ? undefined : { used: five, resetsIn: HOUR } });
				const side = claudeSide(r, NOW);
				if (!side.usable) throw new Error("grid reading is unusable");
				const lean = leanOf({ pi: { armed: false, why: "grid" }, claude: r }, NOW);
				expect(opusAllowedOf(side)).toBe(lean.opusAllowed);
				expect(gateOf(r, NOW).kind === "open").toBe(lean.opusAllowed);
			}
		}
	});

	it("gate unreadable: no file, 31 min old, no 7-day window, window reset: each why; a due count is due, never not-due", () => {
		const none = gateOf(null, NOW);
		expect(none).toEqual({ kind: "unreadable", why: "no Claude reading", opensAt: null });

		const stale = gateOf(reading({ used: 60, resetsIn: HALF, at: NOW - 31 * 60_000 }), NOW);
		expect(stale.kind).toBe("unreadable");
		if (stale.kind === "unreadable") expect(stale.why).toBe("no Claude reading within 30 min (last 1860s ago)");

		const fiveOnly = gateOf({ at: NOW, five_hour: { used_percentage: 10, resets_at: (NOW + HOUR) / 1000 } }, NOW);
		expect(fiveOnly.kind === "unreadable" && fiveOnly.why).toBe("the Claude reading has no 7-day window");

		const reset = gateOf(reading({ used: 10, resetsIn: -1000 }), NOW);
		expect(reset.kind === "unreadable" && reset.why).toBe("the Claude 7-day window reset since the reading");

		const verdict = sweepDueOf({ count: count(41), started: null, reading: null }, NOW);
		expect(verdict.kind).toBe("due");
	});
});

describe("verdict kinds", () => {
	it("count none gives no-sweep, reviewed gives not-due, invalid gives unknown; an unlisted kind throws", () => {
		const open = reading({ used: 10, resetsIn: HALF });
		expect(sweepDueOf({ count: { kind: "none" }, started: null, reading: open }, NOW)).toEqual({ kind: "no-sweep" });
		expect(sweepDueOf({ count: { kind: "reviewed", marker: "m1" }, started: null, reading: open }, NOW)).toEqual({ kind: "not-due" });
		expect(sweepDueOf({ count: { kind: "invalid" }, started: null, reading: open }, NOW)).toEqual({
			kind: "unknown",
			why: "tfd's landing count is invalid",
		});
		const bogus = { kind: "bogus" } as unknown as SweepCount;
		expect(() => sweepDueOf({ count: bogus, started: null, reading: open }, NOW)).toThrow("unknown sweep count kind: bogus");
	});
});

describe("opensAtOf", () => {
	it("opensAt by cause: pace opens at NOW; 5-hour at its reset; pace and 5-hour at the later; floor at the 7-day reset", () => {
		// Before the 7-day reset: the gate reads open at opensAt on a copy of the reading, and closed 1 ms before.
		const pace = reading({ used: 42.5, resetsIn: HALF });
		expect(opensAtOf(pace)).toBe(NOW);
		expect(gateKindAt({ ...pace }, NOW)).toBe("open");
		expect(gateKindAt(pace, NOW - 1)).toBe("closed");

		const five = reading({ used: 10, resetsIn: HALF, five: { used: 80, resetsIn: 2 * HOUR } });
		expect(opensAtOf(five)).toBe(NOW + 2 * HOUR);
		expect(gateKindAt(five, NOW + 2 * HOUR)).toBe("open");
		expect(gateKindAt(five, NOW + 2 * HOUR - 1)).toBe("closed");

		const paceAndFive = reading({ used: 42.5, resetsIn: HALF, five: { used: 80, resetsIn: 2 * HOUR } });
		expect(opensAtOf(paceAndFive)).toBe(NOW + 2 * HOUR);
	});

	it("opensAt at or after the 7-day reset: old reading closed 1 ms before the reset and unreadable at it; a fresh reading at the reset is open", () => {
		const resetsMs = NOW + HALF;
		const fresh = (t: number) => reading({ used: 0, resetsIn: HALF + WEEK_MS, at: t });
		const cases: Array<{ name: string; r: ClaudeReading; opensAt: number }> = [
			{ name: "floor (75% used)", r: reading({ used: 75, resetsIn: HALF }), opensAt: resetsMs },
			{ name: "pace beyond the reset (90% used)", r: reading({ used: 90, resetsIn: HALF }), opensAt: resetsMs },
			{
				name: "5-hour later than the reset",
				r: reading({ used: 75, resetsIn: HALF, five: { used: 80, resetsIn: HALF + HOUR } }),
				opensAt: resetsMs + HOUR,
			},
		];
		for (const c of cases) {
			expect(opensAtOf(c.r)).toBe(c.opensAt);
			expect(gateKindAt(c.r, resetsMs - 1)).toBe("closed");
			const atReset = gateOf({ ...c.r, at: resetsMs }, resetsMs);
			expect(atReset.kind).toBe("unreadable");
			expect(gateKindAt(fresh(resetsMs), resetsMs)).toBe("open");
		}
	});

	it("opensAt at use 4 (below 0.05 * 0.85) is the week's start", () => {
		expect(opensAtOf(reading({ used: 4, resetsIn: HALF }))).toBe(NOW - HALF);
	});

	it("opensAt at week used 70 (weekLeft exactly 30) is the pace time: open there, closed 1 ms before", () => {
		// The pace time is the elapsed fraction at which the 7-day ratio reaches SWEEP_PACE_MAX (0.85).
		const pace = Math.ceil(NOW - HALF + WEEK_MS * (0.7 / 0.85));
		const r = reading({ used: 70, resetsIn: HALF });
		expect(opensAtOf(r)).toBe(pace);
		expect(gateKindAt(r, pace)).toBe("open");
		expect(gateKindAt(r, pace - 1)).toBe("closed");
	});

	it("opensAt of a reading past its 7-day reset is at most its resets_at, and a stale reading gets the same opensAt as the same reading fresh", () => {
		const stale: ClaudeReading = { at: NOW - 2 * HOUR, seven_day: { used_percentage: 60, resets_at: (NOW - 1000) / 1000 } };
		const at = opensAtOf(stale);
		expect(at).not.toBeNull();
		expect(at as number).toBeLessThanOrEqual(NOW - 1000);
		expect(at).toBe(opensAtOf({ ...stale, at: NOW }));
		expect(gateOf(stale, NOW)).toEqual({ kind: "unreadable", why: "no Claude reading within 30 min (last 7200s ago)", opensAt: at });
	});

	it("a five-hour-only reading: unreadable, opensAt null, no time is computed", () => {
		const fiveOnly: ClaudeReading = { at: NOW, five_hour: { used_percentage: 90, resets_at: (NOW + HOUR) / 1000 } };
		expect(opensAtOf(fiveOnly)).toBeNull();
		expect(gateOf(fiveOnly, NOW)).toEqual({ kind: "unreadable", why: "the Claude reading has no 7-day window", opensAt: null });
	});
});

describe("gate sequence on a fake clock", () => {
	it("closed fresh; stale 31 min later with opensAt in the future; at opensAt unreadable with opensAt passed; a refresh to open; a refresh to closed with a later opensAt", () => {
		const r1 = reading({ used: 60, resetsIn: HALF });
		const g1 = gateOf(r1, NOW);
		expect(g1.kind).toBe("closed");
		const O = g1.kind === "closed" ? g1.opensAt : Number.NaN;

		const t1 = NOW + 31 * 60_000;
		const g2 = gateOf(r1, t1);
		expect(g2.kind).toBe("unreadable");
		expect(g2.kind === "unreadable" && g2.opensAt).toBe(O);
		expect(O).toBeGreaterThan(t1);

		const g3 = gateOf(r1, O);
		expect(g3.kind === "unreadable" && g3.opensAt).toBe(O);

		const r2 = reading({ used: 10, resetsIn: HALF, at: O });
		expect(gateOf(r2, O).kind).toBe("open");

		const r3 = reading({ used: 62, resetsIn: HALF, at: O });
		const g4 = gateOf(r3, O);
		expect(g4.kind).toBe("closed");
		expect(g4.kind === "closed" && g4.opensAt).toBeGreaterThan(O);
	});
});

describe("progress", () => {
	it("a heartbeat 3 h old for the current marker is inProgress, and the line says start no second sweep", () => {
		const v = dueWith({ marker: "m1", at: NOW - 3 * HOUR });
		expect(v.kind === "due" && v.progress).toEqual({ kind: "inProgress", since: NOW - 3 * HOUR });
		expect(sweepDueLine(v)).toBe("sweep in progress since 2026-12-09T09:00:00.000Z: start no second sweep.");
	});

	it("a moved marker is none", () => {
		const v = dueWith({ marker: "m0", at: NOW });
		expect(v.kind === "due" && v.progress).toEqual({ kind: "none" });
	});

	it("a heartbeat over 6 h old is abandoned, and the line adds the abandoned sentence", () => {
		const v = dueWith({ marker: "m1", at: NOW - 7 * HOUR });
		expect(v.kind === "due" && v.progress).toEqual({ kind: "abandoned", since: NOW - 7 * HOUR });
		expect(sweepDueLine(v)).toBe(
			"sweep due: 41 landings since the last Fable sweep (due at 40); gate open (Claude 7d 10% used at 50% of the week (ratio 0.20)). Run /fable-sweep now and DM the owner that it started. This line is his go-ahead (owner 2026-12-09). The sweep last reported 2026-12-09T05:00:00.000Z and is treated as abandoned.",
		);
	});
});

describe("line texts", () => {
	it("golden text of each line state", () => {
		const open = dueWith(null);
		expect(sweepDueLine(open)).toBe(
			"sweep due: 41 landings since the last Fable sweep (due at 40); gate open (Claude 7d 10% used at 50% of the week (ratio 0.20)). Run /fable-sweep now and DM the owner that it started. This line is his go-ahead (owner 2026-12-09).",
		);
		expect(sweepDueLine({ kind: "no-sweep" })).toBeNull();
		expect(sweepDueLine({ kind: "not-due" })).toBeNull();
		expect(sweepDueLine({ kind: "unknown", why: "tfd's landing count is invalid" })).toBe("sweep due: unknown (tfd's landing count is invalid)");

		const closed = sweepDueOf({ count: count(41), started: null, reading: reading({ used: 60, resetsIn: HALF }) }, NOW);
		expect(sweepDueLine(closed)).toBe(
			"sweep due: 41 landings; gate closed: Claude 7d ratio 1.20 over 0.85; earliest open 2026-12-10T22:35:17.648Z. Start no sweep.",
		);

		const unreadable = sweepDueOf({ count: count(41), started: null, reading: null }, NOW);
		expect(sweepDueLine(unreadable)).toBe("sweep due: 41 landings; gate unreadable: no Claude reading. Start no sweep until the line reads open.");
	});
});
