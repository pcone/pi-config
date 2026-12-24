/**
 * The lean (docs/design/spend-pace.md § Lean): the table of `leanOf` rows, one per branch
 * and the Opus rule, then the `lean` line through runCli and the entry script. No network;
 * the Claude reading is a temp file and the pi pace is written to a temp SPEND_PACE_DIR.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeSide, leanOf, type LeanInputs, opusAllowedOf, paceDayStart, type PiInput, runCli, writeAnchor } from "../extensions/lib/spend-pace/index.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-lean-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-04T12:00:00Z");
const WEEK_S = 604_800;
const BIN = join(import.meta.dir, "..", "bin", "spend-pace");

/** A seven-day window `elapsed` of the way through at `now`, `used` percent used. */
function week(used: number, elapsed: number, now = NOW) {
	return { used_percentage: used, resets_at: now / 1000 + Math.round((1 - elapsed) * WEEK_S) };
}

/** A reading taken a minute before `now`, with the 7-day window at `used` percent and `elapsed` of the way through. */
function claude(used: number, elapsed: number, extra: { five_hour?: { used_percentage: number; resets_at: number }; at?: number } = {}) {
	return { at: extra.at ?? NOW - 60_000, five_hour: extra.five_hour, seven_day: week(used, elapsed) };
}

/** The pi pace: allowance and today's use, in percent of the month. NOW is half through the UTC day. */
const pi = (allowance: number, todayUse: number): PiInput => ({ armed: true, allowance, todayUse, dayStart: Date.parse("2026-12-04T00:00:00Z") });

interface Row {
	name: string;
	inputs: LeanInputs;
	lean: string;
	opus: boolean;
	/** Whether new Claude workers may start; true unless the row says otherwise. */
	workers?: boolean;
	why?: string;
}

const rows: Row[] = [
	{
		name: "5h at or over 80 is pi and Opus off",
		inputs: { pi: pi(4, 1), claude: claude(10, 0.5, { five_hour: { used_percentage: 85, resets_at: NOW / 1000 + 3600 } }) },
		lean: "pi",
		opus: false,
		workers: false,
		why: "Claude 5h at 85% (stop 80%)",
	},
	{
		name: "5h exactly 80 counts as the stop",
		inputs: { pi: pi(4, 1), claude: claude(10, 0.5, { five_hour: { used_percentage: 80, resets_at: NOW / 1000 + 3600 } }) },
		lean: "pi",
		opus: false,
		workers: false,
	},
	{
		name: "5h at the stop pauses Claude workers while pi is unarmed too",
		inputs: { pi: { armed: false, why: "never fetched" }, claude: claude(10, 0.5, { five_hour: { used_percentage: 90, resets_at: NOW / 1000 + 3600 } }) },
		lean: "even",
		opus: false,
		workers: false,
	},
	{
		name: "5h just under 80 does not stop; Claude under pi by more than the band is claude",
		inputs: { pi: pi(4, 4), claude: claude(20, 0.5, { five_hour: { used_percentage: 79, resets_at: NOW / 1000 + 3600 } }) },
		lean: "claude",
		opus: true,
	},
	{
		name: "a 5h window whose reset has passed is no reading for the stop",
		inputs: { pi: pi(4, 4), claude: claude(20, 0.5, { five_hour: { used_percentage: 90, resets_at: NOW / 1000 - 1 } }) },
		lean: "claude",
		opus: true,
	},
	{
		name: "Claude weekly ratio at 1.15 over pace is pi, Opus off",
		inputs: { pi: pi(4, 1), claude: claude(57.5, 0.5) },
		lean: "pi",
		opus: false,
		why: "Claude over its even pace by more than 0.15",
	},
	{
		name: "Claude weekly ratio at 1.14 is not over the band",
		inputs: { pi: pi(4, 4), claude: claude(57, 0.5) },
		lean: "even",
		opus: false,
	},
	{
		name: "Claude under pi's pace by more than the band is claude, Opus allowed",
		inputs: { pi: pi(4, 4), claude: claude(20, 0.5) },
		lean: "claude",
		opus: true,
		why: "Claude under pi's pace by more than 0.15",
	},
	{
		name: "Claude within the band of pi is even",
		inputs: { pi: pi(4, 1), claude: claude(45, 0.5) },
		lean: "even",
		opus: true,
		why: "within 0.15 of each other",
	},
	{
		name: "Claude 0.15 below pi's pace is inside the band: even",
		inputs: { pi: pi(4, 2), claude: claude(45, 0.5) },
		lean: "even",
		opus: true,
	},
	{
		name: "Claude weekly ratio of exactly 1.0 is not under pace: Opus off, lean even",
		inputs: { pi: pi(4, 1), claude: claude(50, 0.5) },
		lean: "even",
		opus: false,
	},
	{
		name: "Claude at exactly 1.0 is not under pace, even with pi far over its pace",
		inputs: { pi: pi(4, 4), claude: claude(50, 0.5) },
		lean: "even",
		opus: false,
	},
	{
		name: "pi with no allowance left today is an infinite ratio: claude when Claude is under its pace",
		inputs: { pi: pi(0, 0), claude: claude(20, 0.5) },
		lean: "claude",
		opus: true,
		why: "pi has no allowance today (ratio ∞)",
	},
	{
		name: "no Claude reading is even, Opus off",
		inputs: { pi: pi(4, 1), claude: null },
		lean: "even",
		opus: false,
		why: "no Claude reading",
	},
	{
		name: "a Claude reading older than 30 min is no reading",
		inputs: { pi: pi(4, 1), claude: claude(20, 0.5, { at: NOW - 31 * 60_000 }) },
		lean: "even",
		opus: false,
		why: "no Claude reading within 30 min (last 1860s ago)",
	},
	{
		name: "a 7-day window whose reset has passed is no reading",
		inputs: { pi: pi(4, 4), claude: { at: NOW - 60_000, seven_day: { used_percentage: 20, resets_at: NOW / 1000 - 1 } } },
		lean: "even",
		opus: false,
		why: "the Claude 7-day window reset since the reading",
	},
	{
		name: "a reading with no 7-day window is no reading",
		inputs: { pi: pi(4, 4), claude: { at: NOW - 60_000, five_hour: { used_percentage: 20, resets_at: NOW / 1000 + 3600 } } },
		lean: "even",
		opus: false,
		why: "the Claude reading has no 7-day window",
	},
	{
		name: "unarmed pi is even, and Opus still follows the Claude rule",
		inputs: { pi: { armed: false, why: "never fetched" }, claude: claude(60, 0.5) },
		lean: "even",
		opus: false,
		why: "pi pace unarmed (never fetched)",
	},
	{
		name: "unarmed pi with Claude under pace keeps Opus allowed",
		inputs: { pi: { armed: false, why: "never fetched" }, claude: claude(20, 0.5) },
		lean: "even",
		opus: true,
	},
];

describe("leanOf: one row per branch and the Opus rule", () => {
	for (const row of rows) {
		it(row.name, () => {
			const v = leanOf(row.inputs, NOW);
			expect(v.lean).toBe(row.lean as "claude" | "even" | "pi");
			expect(v.opusAllowed).toBe(row.opus);
			expect(v.claudeWorkers).toBe(row.workers ?? true);
			if (row.why !== undefined) expect(v.why).toContain(row.why);
		});
	}

	it("puts the numbers in why", () => {
		const v = leanOf({ pi: pi(4, 4), claude: claude(20, 0.5) }, NOW);
		expect(v.why).toBe(
			"Claude under pi's pace by more than 0.15; pi 100% of today's allowance used at 50% of the day (ratio 2.00); Claude 7d 20% used at 50% of the week (ratio 0.40)",
		);
	});
});

describe("opusAllowedOf agrees with leanOf on a grid", () => {
	for (const used of [25, 49.5, 50, 75]) {
		for (const fiveHour of [undefined, 79, 80]) {
			it(`week ratio ${used / 50}, 5-hour ${fiveHour ?? "absent"}`, () => {
				const reading = claude(used, 0.5, {
					five_hour: fiveHour === undefined ? undefined : { used_percentage: fiveHour, resets_at: NOW / 1000 + 3600 },
				});
				const side = claudeSide(reading, NOW);
				if (!side.usable) throw new Error(side.why);
				expect(opusAllowedOf(side)).toBe(leanOf({ pi: pi(4, 4), claude: reading }, NOW).opusAllowed);
			});
		}
	}
});

describe("the lean's day runs from the renewal's time of day", () => {
	const RENEWAL = Date.parse("2026-12-17T21:19:00Z");
	/** A fresh Claude reading at `now`, its 7-day window half through. */
	const freshClaude = (now: number) => ({ at: now - 60_000, seven_day: { used_percentage: 20, resets_at: now / 1000 + WEEK_S / 2 } });

	for (const [at, text] of [
		["2026-12-16T21:19:00Z", "pi 100% of today's allowance used at 0% of the day"],
		["2026-12-17T09:19:00Z", "pi 100% of today's allowance used at 50% of the day"],
	] as const) {
		it(`reads the pace day's elapsed at ${at}`, () => {
			const now = Date.parse(at);
			const dayStart = paceDayStart(now, RENEWAL);
			expect(leanOf({ pi: { armed: true, allowance: 4, todayUse: 4, dayStart }, claude: freshClaude(now) }, now).why).toContain(text);
		});
	}
});

describe("the lean line", () => {
	/** Write an armed anchor so the pi pace is armed at NOW; the day's allowance is whatever the gate computes. */
	function seedArmed(dir: string): void {
		writeAnchor(dir, {
			at: NOW,
			rolling: { percent: 1, resetsAtMs: NOW + 4 * 3_600_000 },
			weekly: { percent: 10, resetsAtMs: NOW + 3 * 86_400_000 },
			monthly: { percent: 55, resetsAtMs: Date.parse("2026-12-16T21:19:11Z") },
		});
	}

	function run(dir: string, argv: string[], claudeFile: string) {
		const out: string[] = [];
		const err: string[] = [];
		const code = runCli(argv, { dir, claudeLimits: claudeFile, now: NOW, out: (l) => out.push(l), err: (l) => err.push(l) });
		return { code, out, err };
	}

	it("`lean` prints one line and exits 0 with no reading", () => {
		const dir = tempDir();
		const r = run(dir, ["lean"], join(dir, "rate-limits.json"));
		expect(r.code).toBe(0);
		expect(r.out).toEqual(["pace lean: even; opus off (no Claude reading)"]);
	});

	it("`lean` prints the verdict from the stored pace and the statusline's file", () => {
		const dir = tempDir();
		seedArmed(dir);
		const file = join(dir, "rate-limits.json");
		writeFileSync(file, JSON.stringify({ at: NOW - 60_000, seven_day: { used_percentage: 20, resets_at: NOW / 1000 + 302_400 } }));
		const r = run(dir, ["lean"], file);
		expect(r.code).toBe(0);
		expect(r.out).toHaveLength(1);
		expect(r.out[0]).toMatch(/^pace lean: (claude|even|pi); opus (allowed|off) \(.+\)$/);
	});

	it("`lean` drops the superseded claude workers paused text (enforced by hooks instead)", () => {
		const dir = tempDir();
		seedArmed(dir);
		const file = join(dir, "rate-limits.json");
		writeFileSync(
			file,
			JSON.stringify({ at: NOW - 60_000, five_hour: { used_percentage: 85, resets_at: NOW / 1000 + 3600 }, seven_day: { used_percentage: 20, resets_at: NOW / 1000 + 302_400 } }),
		);
		const r = run(dir, ["lean"], file);
		expect(r.out[0]).toMatch(/^pace lean: pi; opus off \(Claude 5h at 85%/);
		expect(r.out[0]).not.toContain("claude workers paused");
	});

	it("`lean` prints unknown and exits 0 when the stored pace cannot be computed", () => {
		const dir = tempDir();
		// A reading with no monthly window: the pace has no renewal to compute from.
		writeAnchor(dir, {
			at: NOW,
			rolling: { percent: 1, resetsAtMs: NOW + 4 * 3_600_000 },
			weekly: { percent: 10, resetsAtMs: NOW + 3 * 86_400_000 },
		} as never);
		const r = run(dir, ["lean"], join(dir, "rate-limits.json"));
		expect(r.code).toBe(0);
		expect(r.out).toHaveLength(1);
		expect(r.out[0]).toMatch(/^pace lean: unknown \(.+\)$/);
	});

	it("`status` carries a lean line after the armed line", () => {
		const dir = tempDir();
		seedArmed(dir);
		const r = run(dir, ["status"], join(dir, "rate-limits.json"));
		const line = r.out.find((l) => l.startsWith("lean: "));
		expect(line).toBeDefined();
		expect(line).toMatch(/^lean: (claude|even|pi) \(opus (allowed|off)\) — .+/);
	});

	it("bin/spend-pace lean spawns with no network and one line on stdout", async () => {
		const dir = tempDir();
		const proc = Bun.spawn([process.execPath, BIN, "lean"], {
			env: { ...childEnv(), SPEND_PACE_DIR: dir, HOME: dir },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [code, stdout] = [await proc.exited, await new Response(proc.stdout).text()];
		expect(code).toBe(0);
		expect(stdout).toBe("pace lean: even; opus off (no Claude reading)\n");
	});
});
