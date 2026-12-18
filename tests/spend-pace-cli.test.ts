/**
 * `bin/spend-pace` (WO-rate-gate § Spend pace, S4): the owner's lift. The command logic runs
 * in process over a temp `SPEND_PACE_DIR`, with the clock an argument; one row spawns the
 * real script to pin the entry. No network, no pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	composePace,
	gateFor,
	parseDuration,
	planMeter,
	readCalibrations,
	readLift,
	readTaskLifts,
	recordSpend,
	runCli,
	storedAnchor,
	touchEpisode,
	writeAnchor,
	writeCalibration,
} from "../extensions/lib/spend-pace/index.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-cli-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-04T10:00:00Z");
const RENEWAL = Date.parse("2026-12-16T21:19:11Z");
const BIN = join(import.meta.dir, "..", "bin", "spend-pace");

function run(dir: string, argv: string[], now = NOW) {
	const out: string[] = [];
	const err: string[] = [];
	const claudeLimits = join(dir, "rate-limits.json");
	const code = runCli(argv, { dir, claudeLimits, now, out: (l) => out.push(l), err: (l) => err.push(l) });
	return { code, out, err };
}

/** An anchor at `now` with the monthly percent at `monthly`; the day opened at 50, allowance 4 once composed. */
function seed(dir: string, monthly: number, at = NOW): void {
	writeAnchor(dir, {
		at,
		rolling: { percent: 1, resetsAtMs: at + 4 * 3_600_000 },
		weekly: { percent: 10, resetsAtMs: at + 3 * 86_400_000 },
		monthly: { percent: monthly, resetsAtMs: RENEWAL },
	});
}

/** A UUID-shaped session id, as a pi session has (docs/design/spend-pace.md § Ledger). */
const SID = "5f1c9b2e-7a3d-4c8e-9b1f-0a2d3e4f5a6b";
const SEAT = "fixture-seat";

describe("S4 lift: the owner's say-so is required", () => {
	it("without --owner-event it refuses, writes nothing, and exits 2", () => {
		const dir = tempDir();
		const r = run(dir, ["lift", "6h"]);
		expect(r.code).toBe(2);
		expect(r.err.join("\n")).toContain("--owner-event");
		expect(existsSync(join(dir, "override.json"))).toBe(false);
	});

	it("an event id that is not a chat event id (no leading $) or is missing after the flag is refused", () => {
		const dir = tempDir();
		for (const argv of [
			["lift", "6h", "--owner-event", "scott said so"],
			["lift", "6h", "--owner-event", "abc"],
			["lift", "6h", "--owner-event"],
			["lift", "--owner-event", "$e"],
		]) {
			const r = run(dir, argv);
			expect(r.code).toBe(2);
		}
		expect(existsSync(join(dir, "override.json"))).toBe(false);
	});

	it("a duration is whole minutes, hours or days, and nothing is guessed", () => {
		expect(parseDuration("30m")).toBe(1_800_000);
		expect(parseDuration("6h")).toBe(21_600_000);
		expect(parseDuration("1d")).toBe(86_400_000);
		for (const bad of ["6", "h6", "0h", "-1h", "1.5h", "6 h", "6w", ""]) expect(() => parseDuration(bad)).toThrow("a duration is");
		const dir = tempDir();
		const r = run(dir, ["lift", "soon", "--owner-event", "$e"]);
		expect(r.code).toBe(1);
		expect(r.err.join("\n")).toContain("a duration is");
		expect(existsSync(join(dir, "override.json"))).toBe(false);
	});
});

describe("S4 lift: a lift has a longest length", () => {
	it("7d is the longest; anything over it is refused before anything is written", () => {
		const dir = tempDir();
		expect(run(dir, ["lift", "7d", "--owner-event", "$e"]).code).toBe(0);
		expect(readLift(dir)?.until).toBe(NOW + 7 * 86_400_000);
		const other = tempDir();
		for (const over of ["8d", "169h", "10081m", "99999999999999999999d", `${"9".repeat(400)}d`]) {
			const r = run(other, ["lift", over, "--owner-event", "$e"]);
			expect(r.code).toBe(1);
			expect(r.err.join("\n")).toContain("a lift is at most 7d");
		}
		expect(existsSync(join(other, "override.json"))).toBe(false);
	});
});

describe("S4 lift: the override the gate reads", () => {
	it("lift 6h records until, the owner event and when; a later lift replaces it", () => {
		const dir = tempDir();
		const r = run(dir, ["lift", "6h", "--owner-event", "$abc"]);
		expect(r.code).toBe(0);
		expect(readLift(dir)).toEqual({ until: NOW + 6 * 3_600_000, ownerEvent: "$abc", at: NOW });
		run(dir, ["lift", "30m", "--owner-event", "$def"], NOW + 1000);
		expect(readLift(dir)).toEqual({ until: NOW + 1000 + 1_800_000, ownerEvent: "$def", at: NOW + 1000 });
	});

	it("the gate holds every class over its limit before the lift, lets all go during it, and holds again at its end", () => {
		const dir = tempDir();
		seed(dir, 50);
		// open the day at 50 percent, then the page reads 70: every class is over its day limit
		composePace(dir, NOW, storedAnchor(dir, NOW));
		seed(dir, 70, NOW + 1000);
		const at = NOW + 2000;
		const held = (now: number) =>
			(["subagent", "seat", "owner"] as const).map((c) => gateFor(composePace(dir, now, storedAnchor(dir, now)), c, null, now).held);
		expect(held(at)).toEqual([true, true, true]);
		run(dir, ["lift", "1h", "--owner-event", "$e"], at);
		expect(held(at + 1)).toEqual([false, false, false]);
		const until = at + 3_600_000;
		seed(dir, 70, until - 1000);
		expect(held(until - 1)).toEqual([false, false, false]);
		seed(dir, 70, until);
		expect(held(until)).toEqual([true, true, true]);
	});

	it("restore removes the lift and the gate holds again", () => {
		const dir = tempDir();
		seed(dir, 50);
		composePace(dir, NOW, storedAnchor(dir, NOW));
		seed(dir, 70, NOW + 1000);
		run(dir, ["lift", "6h", "--owner-event", "$e"], NOW + 2000);
		const r = run(dir, ["restore"], NOW + 3000);
		expect(r).toEqual({ code: 0, out: ["lift removed"], err: [] });
		expect(readLift(dir)).toBeUndefined();
		expect(gateFor(composePace(dir, NOW + 3000, storedAnchor(dir, NOW + 3000)), "seat", null, NOW + 3000).held).toBe(true);
		expect(run(dir, ["restore"]).out).toEqual(["no lift on record"]);
	});
});

describe("S4 status", () => {
	it("an armed pace prints the anchor, windows, day, each class's limits, the lift and the implied rates", () => {
		const dir = tempDir();
		seed(dir, 52);
		// The implied rates print only with a ledger day on disk (status reads firstDay()).
		recordSpend(dir, { t: NOW, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 1, kind: "turn", plan: "opencode-go" });
		const r = run(dir, ["status"], NOW + 30_000);
		expect(r.code).toBe(0);
		const keys = r.out.map((l) => l.split(":")[0]);
		expect(keys).toEqual([
			"anchor",
			"monthly",
			"rolling",
			"weekly",
			"claude",
			"held now",
			"armed",
			"day",
			"use",
			"held above (subagent)",
			"held above (seat)",
			"held above (owner)",
			"lean",
			"lift",
			"task lifts",
			"episode",
			"implied monthly",
			"implied rolling",
			"implied skipped",
			"openai 5h",
			"openai 7d",
			"calibration",
		]);
		expect(r.out[0]).toContain("30s ago");
		expect(r.out.find((l) => l.startsWith("day:"))).toBe("day: opened at 52%, 0% used today of 4.00% allowed");
		expect(r.out.find((l) => l.startsWith("held above (seat)"))).toBe("held above (seat): day 5.00%, 5h 90%, 7d 90%, release delay 15s plus up to 600s spread");
		expect(r.out.find((l) => l.startsWith("held above (owner)"))).toMatch(/, release delay 0s$/);
		expect(r.out.find((l) => l.startsWith("lift"))).toBe("lift: none");
	});

	it("shows an expired lift as expired, and the latest hold episode", () => {
		const dir = tempDir();
		seed(dir, 52);
		run(dir, ["lift", "30m", "--owner-event", "$e"], NOW);
		touchEpisode(dir, NOW + 1000);
		const r = run(dir, ["status"], NOW + 2 * 3_600_000 - 60_000);
		// the anchor is now 2 h old: unarmed, nothing held
		expect(r.out).toContain("armed: no (no reading within 5 min); nothing is held");
		expect(r.out.find((l) => l.startsWith("lift:"))).toContain("(expired)");
		expect(r.out.find((l) => l.startsWith("episode:"))).toContain("#1 began");
	});

	it("reads only: it writes no file, not even the day's opening record", () => {
		const dir = tempDir();
		seed(dir, 52);
		const files = () => readdirSync(dir, { recursive: true }).map(String).sort();
		const before = files();
		const r = run(dir, ["status"], NOW + 1000);
		expect(r.out).toContain("day: opened at 52%, 0% used today of 4.00% allowed");
		expect(files()).toEqual(before);
		// The gate's own evaluation is what opens the day; status then shows that record.
		composePace(dir, NOW + 1000, storedAnchor(dir, NOW + 1000));
		expect(files()).not.toEqual(before);
		seed(dir, 55, NOW + 2000);
		expect(run(dir, ["status"], NOW + 3000).out).toContain("day: opened at 52%, 3% used today of 4.00% allowed");
	});

	it("with no anchor it says nothing is held and why", () => {
		const r = run(tempDir(), ["status"]);
		expect(r.out).toContain("armed: no (never fetched); nothing is held");
	});

	it("held now says none and the cause when the pace is unarmed", () => {
		expect(run(tempDir(), ["status"]).out).toContain("held now: none (unarmed: never fetched)");
	});

	it("held now names each class the gate holds, with its reason, and the classes it does not", () => {
		const dir = tempDir();
		seed(dir, 52);
		composePace(dir, NOW, storedAnchor(dir, NOW));
		// the day opened at 52: today's use is 4, the subagent's day threshold, under the seat's and the owner's
		seed(dir, 56, NOW + 1000);
		const line = run(dir, ["status"], NOW + 2000).out.find((l) => l.startsWith("held now:"));
		expect(line).toStartWith("held now: subagent yes (day 4% (whole steps) of 4.0%, resumes ~");
		expect(line).toEndWith("), seat no, owner no");
	});

	it("armed, nobody held: each class no, and an episode's age does not make one held", () => {
		const dir = tempDir();
		seed(dir, 52);
		// last held 767 s ago, the day has rolled with no use: the gate's answer is no hold
		touchEpisode(dir, NOW - 767_000);
		const r = run(dir, ["status"], NOW);
		expect(r.out).toContain("held now: subagent no, seat no, owner no");
		expect(r.out.find((l) => l.startsWith("episode:"))).toBe(
			`episode: #1 began ${new Date(NOW - 767_000).toISOString()}, last held 767s ago, ended`,
		);
	});

	it("a reading 6 min old is no reading: held now says none, with the cause", () => {
		const dir = tempDir();
		seed(dir, 52);
		expect(run(dir, ["status"], NOW + 6 * 60_000).out).toContain("held now: none (unarmed: no reading within 5 min)");
	});

	it("an episode touched within the gap reads ongoing", () => {
		const dir = tempDir();
		seed(dir, 52);
		touchEpisode(dir, NOW);
		const line = run(dir, ["status"], NOW + 5_000).out.find((l) => l.startsWith("episode:"));
		expect(line).toEndWith("last held 5s ago, ongoing");
	});

	it("use gives the measured day, 5 h and 7 d; the class thresholds are labelled held above, not limit", () => {
		const dir = tempDir();
		writeAnchor(dir, {
			at: NOW,
			rolling: { percent: 1, resetsAtMs: NOW + 4 * 3_600_000 },
			weekly: { percent: 16, resetsAtMs: NOW + 3 * 86_400_000 },
			monthly: { percent: 52, resetsAtMs: RENEWAL },
		});
		const r = run(dir, ["status"]);
		expect(r.out).toContain("use: day 0%, 5h 1%, 7d 16%");
		expect(r.out.find((l) => l.startsWith("held above (owner)"))).toBe("held above (owner): day 6.00%, 5h 97%, 7d 97%, release delay 0s");
		expect(r.out.some((l) => l.startsWith("limit "))).toBe(false);
	});

	it("an empty ledger prints implied: no ledger rows and no per-window rates", () => {
		const r = run(tempDir(), ["status"]);
		expect(r.out).toContain("implied: no ledger rows");
		expect(r.out.some((l) => l.startsWith("implied monthly") || l.startsWith("implied rolling"))).toBe(false);
	});

	it("the estimate lines follow the implied block even with no ledger day file", () => {
		const r = run(tempDir(), ["status"]);
		const at = r.out.indexOf("implied: no ledger rows");
		expect(at).toBeGreaterThanOrEqual(0);
		expect(r.out.slice(at + 1)).toEqual([
			"openai 5h: uncalibrated, $0.00 spent",
			"openai 7d: uncalibrated, $0.00 spent",
			"calibration: none",
		]);
	});

	it("implied rates measure only Go's dollars, not another plan's rows", () => {
		const dir = tempDir();
		const HOUR = 3_600_000;
		const reading = (at: number, monthly: number, rolling: number) => ({
			at,
			rolling: { percent: rolling, resetsAtMs: NOW + 4 * HOUR },
			weekly: { percent: 10, resetsAtMs: NOW + 3 * 86_400_000 },
			monthly: { percent: monthly, resetsAtMs: RENEWAL },
		});
		const history = [reading(NOW - 2 * HOUR, 52, 1), reading(NOW - HOUR / 2, 53, 2)];
		writeAnchor(dir, history[1]!);
		appendFileSync(join(dir, "anchor-history.jsonl"), `${history.map((h) => JSON.stringify(h)).join("\n")}\n`);
		for (const [plan, cost] of [["opencode-go", 2], ["openai", 10]] as const) {
			recordSpend(dir, {
				t: NOW - 3 * HOUR / 2, sid: SID, cls: "seat", model: "m", cost, kind: "turn",
				plan, seat: SEAT, role: "seat", wo: null,
			});
		}
		const r = run(dir, ["status"]);
		expect(r.code).toBe(0);
		expect(r.out).toContain("implied monthly: $2.00 per percent over 1 points, plan $2.00 per percent");
		expect(r.out).toContain("implied rolling: $2.00 per percent over 1 points, plan $0.40 per percent");
	});

	it("shows the Claude limits reading the statusline wrote, with each window", () => {
		const dir = tempDir();
		writeFileSync(join(dir, "rate-limits.json"), JSON.stringify({
			at: NOW - 90_000,
			five_hour: { used_percentage: 42, resets_at: NOW / 1000 + 3600 },
			seven_day: { used_percentage: 7, resets_at: NOW / 1000 + 3 * 86_400 },
		}));
		const r = run(dir, ["status"]);
		expect(r.out).toContain("claude: read 2026-12-04T09:58:30.000Z, 90s ago");
		expect(r.out).toContain("claude 5h: 42% used, resets 2026-12-04T11:00:00.000Z");
		expect(r.out).toContain("claude 7d: 7% used, resets 2026-12-07T10:00:00.000Z");
	});

	it("says no reading when the statusline has not written the file, or it does not parse", () => {
		const dir = tempDir();
		expect(run(dir, ["status"]).out).toContain("claude: no reading");
		writeFileSync(join(dir, "rate-limits.json"), "{not json");
		expect(run(dir, ["status"]).out).toContain("claude: no reading");
	});

	it("marks a window whose reset has passed as (reset since), and keeps the other as read", () => {
		const dir = tempDir();
		writeFileSync(join(dir, "rate-limits.json"), JSON.stringify({
			at: NOW - 60_000,
			five_hour: { used_percentage: 88, resets_at: NOW / 1000 - 1 },
			seven_day: { used_percentage: 7, resets_at: NOW / 1000 + 86_400 },
		}));
		const r = run(dir, ["status"]);
		expect(r.out).toContain("claude 5h: 88% used, resets 2026-12-04T09:59:59.000Z (reset since)");
		expect(r.out).toContain("claude 7d: 7% used, resets 2026-12-05T10:00:00.000Z");
	});
});

describe("calibrate and the new status lines", () => {
	const HOUR = 3_600_000;

	function spend(dir: string, dollars: number): void {
		recordSpend(dir, {
			t: NOW - HOUR, sid: SID, cls: "seat", model: "astra-1", cost: dollars, kind: "turn",
			plan: "openai", seat: SEAT, role: "seat", wo: null,
		});
	}

	it("calibrate rescales one window and keeps the owner event", () => {
		const dir = tempDir();
		spend(dir, 12.30);
		const r = run(dir, ["calibrate", "openai", "rolling", "47", "--owner-event", "$evt"]);
		expect(r.code).toBe(0);
		expect(r.out).toEqual([`openai rolling calibrated to 47%: $12.30 over the window, $${(12.30 * 100 / 47).toFixed(2)} per 100%`]);
		const calibrations = readCalibrations(dir, "openai");
		expect(calibrations.rolling).toEqual({
			at: NOW, percent: 47, allowance: 12.30 * 100 / 47, ownerEvent: "$evt",
		});
		expect(calibrations.weekly).toBeUndefined();
		expect(planMeter(dir, "openai", NOW).windows.map((w) => w.percent)).toEqual([47, null]);
	});

	it("the calibration keeps the owner's event id", () => {
		const dir = tempDir();
		spend(dir, 12.30);
		expect(run(dir, ["calibrate", "openai", "rolling", "47", "--owner-event", "$evt"]).code).toBe(0);
		expect(readCalibrations(dir, "openai").rolling?.ownerEvent).toBe("$evt");
	});

	it("calibrate accepts both ends of the stated range", () => {
		for (const percent of [1, 100]) {
			const dir = tempDir();
			spend(dir, 12.30);
			const r = run(dir, ["calibrate", "openai", "rolling", String(percent), "--owner-event", "$e"]);
			expect(r.code).toBe(0);
			expect(readCalibrations(dir, "openai").rolling?.allowance).toBeCloseTo(12.30 * 100 / percent, 9);
		}
	});

	it("status prints the newest calibration across the plan's windows", () => {
		const dir = tempDir();
		spend(dir, 6.40);
		writeCalibration(dir, "openai", "rolling", {
			at: NOW - HOUR, percent: 47, allowance: 13.6, ownerEvent: "$rolling",
		});
		writeCalibration(dir, "openai", "weekly", {
			at: NOW - 3 * HOUR, percent: 20, allowance: 32, ownerEvent: "$weekly",
		});
		expect(run(dir, ["status"]).out).toContain(
			`calibration: openai rolling 47% at ${new Date(NOW - HOUR).toISOString()}, 1h ago (owner event $rolling)`,
		);
	});

	it("calibrate refuses bad arguments and empty spend before writing anything", () => {
		const dir = tempDir();
		for (const argv of [
			["calibrate", "nope", "rolling", "47", "--owner-event", "$e"],
			["calibrate", "openai", "monthly", "47", "--owner-event", "$e"],
			["calibrate", "openai", "rolling", "0", "--owner-event", "$e"],
			["calibrate", "openai", "rolling", "101", "--owner-event", "$e"],
			["calibrate", "openai", "rolling", "47"],
			["calibrate", "openai", "rolling", "47", "--owner-event", "evt"],
		]) {
			expect(run(dir, argv).code).toBe(2);
		}
		const extra = run(dir, ["calibrate", "openai", "rolling", "47", "extra"]);
		expect(extra.code).toBe(2);
		expect(extra.err.join("\n")).toContain("usage: spend-pace calibrate");
		const empty = tempDir();
		const noSpend = run(empty, ["calibrate", "openai", "rolling", "47", "--owner-event", "$e"]);
		expect(noSpend.code).toBe(1);
		expect(noSpend.err.join("\n")).toBe("spend-pace calibrate: no openai spend in the rolling window, so there is nothing to scale");
		expect(existsSync(join(dir, "calibration", "openai.json"))).toBe(false);
		expect(existsSync(join(empty, "calibration", "openai.json"))).toBe(false);
	});

	it("status shows uncalibrated dollars, then the calibrated percent and the newest reading's age", () => {
		const dir = tempDir();
		spend(dir, 6.40);
		const before = run(dir, ["status"]);
		expect(before.out).toContain("openai 5h: uncalibrated, $6.40 spent");
		expect(before.out).toContain("openai 7d: uncalibrated, $6.40 spent");
		expect(before.out).toContain("calibration: none");
		const at = NOW - 3 * HOUR;
		writeCalibration(dir, "openai", "rolling", {
			at, percent: 47, allowance: 6.40 * 100 / 47, ownerEvent: "$evt",
		});
		const after = run(dir, ["status"]);
		expect(after.out).toContain("openai 5h: ~47%, calibrated 3h ago (owner event $evt), $6.40 over the window");
		expect(after.out).toContain("openai 7d: uncalibrated, $6.40 spent");
		expect(after.out).toContain(`calibration: openai rolling 47% at ${new Date(at).toISOString()}, 3h ago (owner event $evt)`);
	});
});

describe("the entry script resolves the directory before its own handler", () => {
	it("a blank SPEND_PACE_DIR exits non-zero with the one-line message in stderr", async () => {
		// The resolution is the argument, so the throw is uncaught and Bun's dump carries the
		// message line; this pins that the message is there and the exit is non-zero.
		const spawn = Bun.spawn([process.execPath, BIN, "status"], {
			env: { ...childEnv(), SPEND_PACE_DIR: "" },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [status, err] = await Promise.all([spawn.exited, new Response(spawn.stderr).text()]);
		expect(status).not.toBe(0);
		expect(err).toContain("spend-pace: SPEND_PACE_DIR is set but empty");
	}, 20_000);
});

describe("S4 the entry script", () => {
	it("bin/spend-pace lift writes the override in SPEND_PACE_DIR, and refuses without an event", async () => {
		const dir = tempDir();
		const spawn = (...args: string[]) =>
			Bun.spawn([process.execPath, BIN, ...args], { env: { ...childEnv(), SPEND_PACE_DIR: dir }, stdout: "pipe", stderr: "pipe" });
		const refused = spawn("lift", "6h");
		expect(await refused.exited).toBe(2);
		expect(existsSync(join(dir, "override.json"))).toBe(false);
		const ok = spawn("lift", "6h", "--owner-event", "$abc");
		expect(await ok.exited).toBe(0);
		const lift = JSON.parse(readFileSync(join(dir, "override.json"), "utf8"));
		expect(lift.ownerEvent).toBe("$abc");
		expect(lift.until - lift.at).toBe(6 * 3_600_000);
	});
});

describe("S4 lift --wo: a task lift covers one work order", () => {
	it("lift 2h --owner-event $x --wo trial-a writes task-lifts.json and no global lift", () => {
		const dir = tempDir();
		const r = run(dir, ["lift", "2h", "--owner-event", "$x", "--wo", "trial-a"]);
		expect(r.code).toBe(0);
		expect(r.out).toEqual([`lifted trial-a until ${new Date(NOW + 2 * 3_600_000).toISOString()} on $x`]);
		expect(readTaskLifts(dir)).toEqual({ "trial-a": { until: NOW + 2 * 3_600_000, ownerEvent: "$x", at: NOW } });
		expect(readLift(dir)).toBeUndefined();
	});

	it("a missing event id, a bad duration, a duration over 7d and a bad name are refused and write nothing", () => {
		const refused: string[][] = [
			["lift", "2h", "--wo", "trial-a"],
			["lift", "2h", "--owner-event", "x", "--wo", "trial-a"],
			["lift", "2x", "--owner-event", "$x", "--wo", "trial-a"],
			["lift", "8d", "--owner-event", "$x", "--wo", "trial-a"],
			["lift", "2h", "--owner-event", "$x", "--wo", ""],
			["lift", "2h", "--owner-event", "$x", "--wo"],
		];
		for (const argv of refused) {
			const dir = tempDir();
			const r = run(dir, argv);
			expect(r.code).not.toBe(0);
			expect(existsSync(join(dir, "task-lifts.json"))).toBe(false);
			expect(existsSync(join(dir, "override.json"))).toBe(false);
		}
	});

	it("restore --wo removes only that work order's task lift", () => {
		const dir = tempDir();
		run(dir, ["lift", "2h", "--owner-event", "$a", "--wo", "trial-a"]);
		run(dir, ["lift", "2h", "--owner-event", "$b", "--wo", "trial-b"]);
		expect(run(dir, ["restore", "--wo", "trial-a"]).out).toEqual(["task lift on trial-a removed"]);
		expect(Object.keys(readTaskLifts(dir))).toEqual(["trial-b"]);
		expect(run(dir, ["restore", "--wo", "trial-a"]).out).toEqual(["no task lift on trial-a on record"]);
		expect(run(dir, ["restore", "--wo"]).code).not.toBe(0);
	});

	it("a malformed task-lifts.json throws, naming the file", () => {
		const dir = tempDir();
		writeFileSync(join(dir, "task-lifts.json"), JSON.stringify({ "trial-a": { until: "soon", ownerEvent: "$a", at: NOW } }));
		expect(() => readTaskLifts(dir)).toThrow(join(dir, "task-lifts.json"));
		expect(run(dir, ["status"]).err.join("\n")).toContain(join(dir, "task-lifts.json"));
	});

	it("status prints the task lifts: none, then each lift with its work order, expiry and owner event", () => {
		const dir = tempDir();
		seed(dir, 52);
		const line = (at: number) => run(dir, ["status"], at).out.find((l) => l.startsWith("task lifts:"));
		expect(line(NOW)).toBe("task lifts: none");
		run(dir, ["lift", "2h", "--owner-event", "$a", "--wo", "trial-a"]);
		run(dir, ["lift", "1h", "--owner-event", "$b", "--wo", "trial-b"]);
		expect(line(NOW + 90 * 60_000)).toBe(
			`task lifts: trial-a until ${new Date(NOW + 2 * 3_600_000).toISOString()}, owner event $a; ` +
				`trial-b until ${new Date(NOW + 3_600_000).toISOString()} (expired), owner event $b`,
		);
	});
});
