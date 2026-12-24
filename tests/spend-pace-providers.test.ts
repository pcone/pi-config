/**
 * Multi-provider spend-pace readers, weekly daily pacing, SL11 Claude error surfacing,
 * `refresh` CLI, multi-provider sweep-due, and `agy-3p` isolation.
 * No network, no real `agy` subprocess, no real timers.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	codexAccountIdFromJwt,
	fetchCodexUsage,
	normalizeCodexUsage,
	openaiParts,
	resetQuotaWarnings,
} from "../extensions/lib/quota.ts";
import {
	AGY_3P_STATE_NAME,
	composePlanPace,
	dayKey,
	gateFor,
	holdRefusalText,
	isCapActive,
	latestEpisodeAcrossPlans,
	leanLine,
	multiProviderSweepGateOf,
	openaiFooterSnapshot,
	openDay,
	OTHER_PROVIDERS_CLAUSE,
	paceDayStart,
	parseAgyUsage,
	planStateDir,
	readAgy3pAnchor,
	readAnchor,
	readCap,
	readClaudeLimits,
	readSweepReadings,
	recordCap,
	refreshAgyAnchors,
	runCli,
	runRefreshCli,
	spendPaceBin,
	storedPlanAnchor,
	SWEEP_PLAN_NAMES,
	sweepDueLine,
	sweepDueOf,
	touchEpisode,
	writeAnchor,
} from "../extensions/lib/spend-pace/index.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-providers-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-23T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;

function fakeJwt(claims: Record<string, unknown>): string {
	const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
	return `${enc({ alg: "RS256" })}.${enc(claims)}.sig`;
}

describe("Codex usage reader (openai-codex usage only)", () => {
	it("classifies prolite 7d-only primary_window by limit_window_seconds", () => {
		const resetS = Math.floor((NOW + 4.7 * DAY) / 1000);
		const parsed = normalizeCodexUsage({
			plan_type: "prolite",
			rate_limit: {
				allowed: true,
				limit_reached: false,
				primary_window: { used_percent: 67, limit_window_seconds: 604_800, reset_at: resetS },
				secondary_window: null,
			},
		});
		expect(parsed).toEqual({ weekly: { percent: 67, resetsAtMs: resetS * 1000 } });
		expect(openaiParts(parsed!)).toMatchObject([{ kind: "window", label: "7d", usedPct: 67, dropOrder: 0 }]);
	});

	it("classifies Plus/Pro 5h primary + 7d secondary windows", () => {
		const r5 = Math.floor((NOW + 3 * HOUR) / 1000);
		const r7 = Math.floor((NOW + 5 * DAY) / 1000);
		const parsed = normalizeCodexUsage({
			rate_limit: {
				primary_window: { used_percent: 33.4, limit_window_seconds: 18_000, reset_at: r5 },
				secondary_window: { used_percent: 48.6, limit_window_seconds: 604_800, reset_at: r7 },
			},
		});
		expect(parsed).toEqual({
			rolling: { percent: 33, resetsAtMs: r5 * 1000 },
			weekly: { percent: 49, resetsAtMs: r7 * 1000 },
		});
		expect(openaiParts(parsed!).map((p) => (p.kind === "window" ? [p.label, p.dropOrder] : []))).toEqual([
			["5h", 0],
			["7d", 1],
		]);
	});

	it("returns undefined on missing, malformed, or partially malformed rate_limit windows", () => {
		const resetS = Math.floor((NOW + 4 * DAY) / 1000);
		expect(normalizeCodexUsage(null)).toBeUndefined();
		expect(normalizeCodexUsage({})).toBeUndefined();
		expect(normalizeCodexUsage({ rate_limit: { primary_window: { used_percent: "67" } } })).toBeUndefined();
		// A valid 7d window paired with a malformed 5h window rejects the whole payload rather than silently dropping 5h.
		expect(
			normalizeCodexUsage({
				rate_limit: {
					primary_window: { used_percent: 40, limit_window_seconds: 604_800, reset_at: resetS },
					secondary_window: { used_percent: "bad", limit_window_seconds: 18_000, reset_at: resetS },
				},
			}),
		).toBeUndefined();
	});

	it("extracts chatgpt_account_id from JWT and sends it in ChatGPT-Account-Id header", async () => {
		const token = fakeJwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-test-123" } });
		expect(codexAccountIdFromJwt(token)).toBe("acct-test-123");
		expect(codexAccountIdFromJwt("not-a-jwt")).toBeUndefined();

		const real = globalThis.fetch;
		let seenHeaders: Record<string, string> | undefined;
		globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			seenHeaders = init?.headers as Record<string, string>;
			return new Response(
				JSON.stringify({
					rate_limit: { primary_window: { used_percent: 70, limit_window_seconds: 604_800, reset_at: Math.floor((NOW + 3 * DAY) / 1000) } },
				}),
				{ status: 200 },
			);
		}) as typeof fetch;
		try {
			resetQuotaWarnings();
			const usage = await fetchCodexUsage(token);
			expect(usage?.weekly?.percent).toBe(70);
			expect(seenHeaders?.Authorization).toBe(`Bearer ${token}`);
			expect(seenHeaders?.["ChatGPT-Account-Id"]).toBe("acct-test-123");
		} finally {
			globalThis.fetch = real;
		}
	});
});

describe("agy usage --json reader and agy-3p isolation", () => {
	const sampleAgyJson = {
		status: "SUCCESS",
		command: {
			name: "usage",
			data: {
				groups: [
					{
						name: "Gemini Models",
						buckets: [
							{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0.52465, reset_time: "2026-12-28T21:57:35Z" },
							{ id: "gemini-5h", window: "5h", remaining_fraction: 0.94091, reset_time: "2026-12-24T04:39:31Z" },
						],
					},
					{
						name: "Claude and GPT models",
						buckets: [
							{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 },
							{ id: "3p-5h", window: "5h", remaining_fraction: 1 },
						],
					},
				],
			},
		},
	};

	it("parses gemini windows and unused 0% 3p windows (without reset_time)", () => {
		const res = parseAgyUsage(sampleAgyJson);
		expect(res).toEqual({
			gemini: {
				weekly: { percent: 48, resetsAtMs: Date.parse("2026-12-28T21:57:35Z") },
				rolling: { percent: 6, resetsAtMs: Date.parse("2026-12-24T04:39:31Z") },
			},
			agy3p: {
				weekly: { percent: 0 },
				rolling: { percent: 0 },
			},
		});
	});

	it("rejects a non-zero bucket missing reset_time or any malformed recognized bucket", () => {
		const bad = {
			command: {
				data: {
					groups: [{ buckets: [{ id: "gemini-weekly", remaining_fraction: 0.5 }] }],
				},
			},
		};
		expect(parseAgyUsage(bad)).toBeUndefined();
		// Valid gemini-weekly paired with malformed gemini-5h rejects the whole payload rather than dropping 5h cap.
		const partialBad = {
			command: {
				data: {
					groups: [
						{
							buckets: [
								{ id: "gemini-weekly", remaining_fraction: 0.5, reset_time: "2026-12-28T21:57:35Z" },
								{ id: "gemini-5h", remaining_fraction: 0.4 },
							],
						},
					],
				},
			},
		};
		expect(parseAgyUsage(partialBad)).toBeUndefined();
	});

	it("refreshAgyAnchors persists gemini and agy-3p in separate state dirs from one runner call", async () => {
		const dir = tempDir();
		let calls = 0;
		const runner = async () => {
			calls += 1;
			return { exitCode: 0, stdout: JSON.stringify(sampleAgyJson), stderr: "" };
		};
		const read = await refreshAgyAnchors(dir, NOW, runner);
		expect(calls).toBe(1);
		expect(read.armed).toBe(true);
		expect(readAnchor(planStateDir(dir, "gemini"))?.weekly?.percent).toBe(48);
		expect(readAgy3pAnchor(dir)?.weekly?.percent).toBe(0);
		expect(readAnchor(planStateDir(dir, AGY_3P_STATE_NAME))?.rolling?.percent).toBe(0);
		expect((SWEEP_PLAN_NAMES as readonly string[]).includes(AGY_3P_STATE_NAME)).toBe(false);
	});
});

describe("weekly daily pace allowance for openai, claude and gemini", () => {
	it("enforces daily, 5h, and 7d class tiers (subagent 80%, seat 90%, owner 97%) across openai, claude and gemini", () => {
		const resetAt = NOW + 3 * DAY; // R=30 at 70% -> allowance = 10%/day
		for (const plan of ["openai", "claude", "gemini"] as const) {
			// 1. Daily allowance tiers: subagent 1.0x (10%), seat 1.25x (12.5%), owner 1.5x (15%).
			const dirDay = tempDir();
			const claudeFile = join(dirDay, "rate-limits.json");
			const seed = (d: string, weekly: number, rolling: number, at: number) => {
				if (plan === "claude") {
					writeFileSync(
						claudeFile,
						JSON.stringify({
							at,
							five_hour: { used_percentage: rolling, resets_at: Math.floor((NOW + 2 * HOUR) / 1000) },
							seven_day: { used_percentage: weekly, resets_at: Math.floor(resetAt / 1000) },
						}),
					);
				} else {
					writeAnchor(planStateDir(d, plan), {
						at,
						rolling: { percent: rolling, resetsAtMs: NOW + 2 * HOUR },
						weekly: { percent: weekly, resetsAtMs: resetAt },
					});
				}
			};
			const evalAt = (d: string, weekly: number, rolling: number, at: number) => {
				seed(d, weekly, rolling, at);
				const read = storedPlanAnchor(d, plan, at, plan === "claude" ? claudeFile : undefined);
				return composePlanPace(d, plan, at, read);
			};

			const opened = evalAt(dirDay, 70, 5, NOW);
			expect(opened.armed).toBe(true);
			if (!opened.armed) continue;
			expect(opened.day.allowance).toBeCloseTo(10.0, 6);

			const atSub = evalAt(dirDay, 80, 5, NOW + 1000);
			expect(gateFor(atSub, "subagent", null, NOW + 1000).held).toBe(true);
			expect(gateFor(atSub, "seat", null, NOW + 1000).held).toBe(false);

			const atSeat = evalAt(dirDay, 83, 5, NOW + 2000);
			expect(gateFor(atSeat, "seat", null, NOW + 2000).held).toBe(true);
			expect(gateFor(atSeat, "owner", null, NOW + 2000).held).toBe(false);

			const atOwner = evalAt(dirDay, 85, 5, NOW + 3000);
			expect(gateFor(atOwner, "owner", null, NOW + 3000).held).toBe(true);

			// 2. 5h rolling caps: 79% clear, 80% subagent, 90% seat, 97% owner (with daily & 7d below limit).
			const dir5h = tempDir();
			const claude5h = join(dir5h, "rate-limits.json");
			const eval5h = (rolling: number) => {
				if (plan === "claude") {
					writeFileSync(
						claude5h,
						JSON.stringify({
							at: NOW,
							five_hour: { used_percentage: rolling, resets_at: Math.floor((NOW + 2 * HOUR) / 1000) },
							seven_day: { used_percentage: 20, resets_at: Math.floor(resetAt / 1000) },
						}),
					);
				} else {
					writeAnchor(planStateDir(dir5h, plan), {
						at: NOW,
						rolling: { percent: rolling, resetsAtMs: NOW + 2 * HOUR },
						weekly: { percent: 20, resetsAtMs: resetAt },
					});
				}
				return composePlanPace(dir5h, plan, NOW, storedPlanAnchor(dir5h, plan, NOW, plan === "claude" ? claude5h : undefined));
			};
			expect(gateFor(eval5h(79), "subagent", null, NOW).held).toBe(false);
			expect(gateFor(eval5h(80), "subagent", null, NOW).held).toBe(true);
			expect(gateFor(eval5h(80), "seat", null, NOW).held).toBe(false);
			expect(gateFor(eval5h(90), "seat", null, NOW).held).toBe(true);
			expect(gateFor(eval5h(90), "owner", null, NOW).held).toBe(false);
			expect(gateFor(eval5h(97), "owner", null, NOW).held).toBe(true);

			// 3. 7d weekly caps: 80% subagent, 90% seat, 97% owner (with daily allowance open).
			const dir7d = tempDir();
			const claude7d = join(dir7d, "rate-limits.json");
			openDay(planStateDir(dir7d, plan), dayKey(paceDayStart(NOW, resetAt), resetAt), () => ({ openPercent: 79, allowance: 50 }));
			const eval7d = (weekly: number) => {
				if (plan === "claude") {
					writeFileSync(
						claude7d,
						JSON.stringify({
							at: NOW,
							five_hour: { used_percentage: 5, resets_at: Math.floor((NOW + 2 * HOUR) / 1000) },
							seven_day: { used_percentage: weekly, resets_at: Math.floor(resetAt / 1000) },
						}),
					);
				} else {
					writeAnchor(planStateDir(dir7d, plan), {
						at: NOW,
						rolling: { percent: 5, resetsAtMs: NOW + 2 * HOUR },
						weekly: { percent: weekly, resetsAtMs: resetAt },
					});
				}
				return composePlanPace(dir7d, plan, NOW, storedPlanAnchor(dir7d, plan, NOW, plan === "claude" ? claude7d : undefined));
			};
			expect(gateFor(eval7d(79), "subagent", null, NOW).held).toBe(false);
			expect(gateFor(eval7d(80), "subagent", null, NOW).held).toBe(true);
			expect(gateFor(eval7d(80), "seat", null, NOW).held).toBe(false);
			expect(gateFor(eval7d(90), "seat", null, NOW).held).toBe(true);
			expect(gateFor(eval7d(90), "owner", null, NOW).held).toBe(false);
			expect(gateFor(eval7d(97), "owner", null, NOW).held).toBe(true);
		}
	});

	it("arms Claude 5h rolling caps when seven_day is absent, and persists Claude history on non-peek reads", () => {
		const dir = tempDir();
		const claudeFile = join(dir, "rate-limits.json");
		// 5h-only payload (allowed by statusline writer) still enforces 80/90/97% caps.
		writeFileSync(
			claudeFile,
			JSON.stringify({ at: NOW, five_hour: { used_percentage: 91, resets_at: Math.floor((NOW + 2 * HOUR) / 1000) } }),
		);
		const p5 = composePlanPace(dir, "claude", NOW, storedPlanAnchor(dir, "claude", NOW, claudeFile, true), true);
		expect(p5.armed).toBe(true);
		expect(gateFor(p5, "subagent", null, NOW).held).toBe(true);
		expect(gateFor(p5, "seat", null, NOW).held).toBe(true);
		expect(gateFor(p5, "owner", null, NOW).held).toBe(false);

		// Non-peek read persists history so day opening picks up the pre-day reading.
		const dirHist = tempDir();
		const histFile = join(dirHist, "rate-limits.json");
		const resetAt = NOW + 4 * DAY;
		const dayStart = paceDayStart(NOW, resetAt);
		// Pre-day reading 10 minutes before dayStart at 30%.
		writeFileSync(
			histFile,
			JSON.stringify({ at: dayStart - 10 * 60_000, seven_day: { used_percentage: 30, resets_at: Math.floor(resetAt / 1000) } }),
		);
		storedPlanAnchor(dirHist, "claude", dayStart - 10 * 60_000, histFile, false);
		// First hook evaluation after dayStart at 42%: day opens at 30% from history (todayUse = 12%), not 42%!
		writeFileSync(
			histFile,
			JSON.stringify({ at: dayStart + 5 * 60_000, seven_day: { used_percentage: 42, resets_at: Math.floor(resetAt / 1000) } }),
		);
		const pace = composePlanPace(dirHist, "claude", dayStart + 5 * 60_000, storedPlanAnchor(dirHist, "claude", dayStart + 5 * 60_000, histFile, false));
		expect(pace.armed).toBe(true);
		if (pace.armed) {
			expect(pace.day.openPercent).toBe(30);
			expect(pace.state.todayUse).toBe(12);
		}
	});

	it("holdRefusalText names the provider and includes the owner-ruled other-providers clause", () => {
		const dir = tempDir();
		const claudeFile = join(dir, "rate-limits.json");
		writeFileSync(
			claudeFile,
			JSON.stringify({
				at: NOW - 10_000,
				five_hour: { used_percentage: 82, resets_at: Math.floor((NOW + 2 * HOUR) / 1000) },
				seven_day: { used_percentage: 20, resets_at: Math.floor((NOW + 4 * DAY) / 1000) },
			}),
		);
		const pace = composePlanPace(dir, "claude", NOW, storedPlanAnchor(dir, "claude", NOW, claudeFile, true), true);
		const gate = gateFor(pace, "subagent", null, NOW);
		expect(gate.held).toBe(true);
		if (!gate.held) return;
		const refusal = holdRefusalText("subagent", gate);
		expect(refusal).toContain("claude subagent requests are held");
		expect(refusal).toContain(OTHER_PROVIDERS_CLAUSE);
	});
});

describe("SL11: malformed Claude rate-limits.json throws naming the file", () => {
	it("missing file returns null; unreadable path, malformed JSON, missing at, and malformed windows throw naming the file", () => {
		const dir = tempDir();
		const file = join(dir, "rate-limits.json");
		expect(readClaudeLimits(file)).toBeNull();
		expect(() => readClaudeLimits(dir)).toThrow(dir);

		writeFileSync(file, "{bad");
		expect(() => readClaudeLimits(file)).toThrow(file);
		expect(leanLine(dir, file, NOW)).toContain(`pace lean: unknown (${file}:`);

		writeFileSync(file, JSON.stringify({ seven_day: { used_percentage: 10, resets_at: 100 } }));
		expect(() => readClaudeLimits(file)).toThrow(`${file}: missing numeric \`at\``);

		writeFileSync(file, JSON.stringify({ at: NOW, five_hour: {} }));
		expect(() => readClaudeLimits(file)).toThrow(`${file}: malformed five_hour`);
	});
});

describe("provider cap detection (SL14/SL17) and multi-plan episode lookup", () => {
	it("records openai cap, renders 7d:cap while active, clears on newer anchor < 100%, and throws on malformed cap file", async () => {
		const dir = tempDir();
		writeAnchor(planStateDir(dir, "openai"), { at: NOW - 10_000, weekly: { percent: 99, resetsAtMs: NOW + 3 * DAY } });
		const cap = recordCap(dir, "openai", NOW);
		expect(readCap(dir, "openai")).toEqual(cap);
		expect(isCapActive(cap, NOW + 60_000)).toBe(true);

		const cappedSnap = await openaiFooterSnapshot(dir, NOW + 10_000, "codex-key");
		expect(cappedSnap?.parts).toEqual([{ kind: "window", label: "7d", capped: true, dropOrder: 0 }]);

		const sOut: string[] = [];
		expect(runCli(["status"], { dir, claudeLimits: join(dir, "no-claude.json"), now: NOW + 10_000, out: (l) => sOut.push(l), err: () => {} })).toBe(0);
		expect(sOut.some((l) => l.startsWith("openai cap: since "))).toBe(true);

		// A newer anchor with weekly < 100% does NOT prematurely clear a cap before reset (a 5h or sharing-limit cap can fire while weekly < 100%).
		writeAnchor(planStateDir(dir, "openai"), { at: NOW + 20_000, weekly: { percent: 40, resetsAtMs: NOW + 3 * DAY } });
		expect(isCapActive(cap, NOW + 30_000)).toBe(true);
		const stillCapped = await openaiFooterSnapshot(dir, NOW + 30_000, "codex-key");
		expect(stillCapped?.parts).toEqual([{ kind: "window", label: "7d", capped: true, dropOrder: 0 }]);

		// Once the capped window's reset instant passes, the cap clears.
		const afterReset = NOW + 3 * DAY + 1000;
		expect(isCapActive(cap, afterReset)).toBe(false);
		writeAnchor(planStateDir(dir, "openai"), { at: afterReset - 1000, weekly: { percent: 12, resetsAtMs: afterReset + 7 * DAY } });
		const clearedSnap = await openaiFooterSnapshot(dir, afterReset, "codex-key");
		expect(clearedSnap?.parts).toMatchObject([{ kind: "window", label: "7d", usedPct: 12 }]);

		// Malformed cap file throws naming the file.
		writeFileSync(join(dir, "cap", "openai.json"), "{bad");
		expect(() => readCap(dir, "openai")).toThrow("malformed cap file");
	});

	it("latestEpisodeAcrossPlans returns the newest episode across all METERED_PLANS dirs", () => {
		const dir = tempDir();
		expect(latestEpisodeAcrossPlans(dir)).toBeUndefined();
		touchEpisode(planStateDir(dir, "opencode-go"), NOW - 60_000);
		touchEpisode(planStateDir(dir, "openai"), NOW - 5_000);
		const latest = latestEpisodeAcrossPlans(dir);
		expect(latest?.plan).toBe("openai");
		expect(latest?.episode.lastSeen).toBe(NOW - 5_000);
	});
});

describe("multi-provider sweep-due admission", () => {
	const half = WEEK / 2;
	const anchor = (used: number, fiveUsed?: number) => ({
		at: NOW - 60_000,
		weekly: { percent: used, resetsAtMs: NOW + half },
		...(fiveUsed !== undefined ? { rolling: { percent: fiveUsed, resetsAtMs: NOW + 2 * HOUR } } : {}),
	});

	it("opens when GPT or Gemini has room even while Claude is closed, sorted by most weekly quota left", () => {
		const gate = multiProviderSweepGateOf(
			{
				claude: anchor(75), // closed (floor & ratio)
				openai: anchor(20), // open (80% left)
				gemini: anchor(10), // open (90% left)
			},
			NOW,
		);
		expect(gate.kind).toBe("open");
		if (gate.kind !== "open") return;
		// Non-vacuous ordering check: both Gemini and GPT are present, Gemini ahead of GPT, Claude excluded.
		const gIdx = gate.text.indexOf("Gemini");
		const oIdx = gate.text.indexOf("GPT");
		expect(gIdx).toBeGreaterThanOrEqual(0);
		expect(oIdx).toBeGreaterThan(gIdx);
		expect(gate.text).not.toContain("Claude");

		// GPT alone opens the gate while Claude is closed and Gemini has no reading.
		const gptOnly = multiProviderSweepGateOf({ claude: anchor(75), openai: anchor(20), gemini: null }, NOW);
		expect(gptOnly.kind).toBe("open");
		if (gptOnly.kind === "open") {
			expect(gptOnly.text).toContain("GPT");
			expect(gptOnly.text).not.toContain("Claude");
			expect(gptOnly.text).not.toContain("Gemini");
		}
	});

	it("closes with the earliest opensAt across all closed providers when none is open", () => {
		const claudeClosed = anchor(60); // pace opens later
		const gptClosed = anchor(45); // pace opens sooner
		const gate = multiProviderSweepGateOf({ claude: claudeClosed, openai: gptClosed, gemini: null }, NOW);
		expect(gate.kind).toBe("closed");
		if (gate.kind !== "closed") return;
		expect(gate.why).toContain("GPT");
		expect(gate.why).toContain("Claude");
		const v = sweepDueOf({ count: { kind: "count", unreviewed: 42, marker: "m1" }, started: null, readings: { claude: claudeClosed, openai: gptClosed } }, NOW);
		expect(sweepDueLine(v)).toContain("gate closed:");
	});

	it("is unreadable only when every sweep provider is unreadable", () => {
		const gate = multiProviderSweepGateOf({ claude: null, openai: null, gemini: null }, NOW);
		expect(gate).toEqual({
			kind: "unreadable",
			why: "no GPT reading; no Claude reading; no Gemini reading",
			opensAt: null,
		});
	});

	it("readSweepReadings derives its keys from METERED_PLANS sweepLabel and excludes agy-3p", () => {
		const dir = tempDir();
		const claudeFile = join(dir, "rate-limits.json");
		writeAnchor(planStateDir(dir, "openai"), anchor(30));
		writeAnchor(planStateDir(dir, "gemini"), anchor(15));
		writeAnchor(planStateDir(dir, AGY_3P_STATE_NAME), anchor(0));
		writeFileSync(
			claudeFile,
			JSON.stringify({ at: NOW - 60_000, seven_day: { used_percentage: 25, resets_at: (NOW + half) / 1000 } }),
		);
		const readings = readSweepReadings(dir, claudeFile);
		expect(Object.keys(readings)).toEqual([...SWEEP_PLAN_NAMES]);
		expect(readings.openai?.weekly?.percent).toBe(30);
		expect(readings.claude?.weekly?.percent).toBe(25);
		expect(readings.gemini?.weekly?.percent).toBe(15);
		expect((readings as Record<string, unknown>)[AGY_3P_STATE_NAME]).toBeUndefined();
	});
});

describe("spend-pace refresh CLI", () => {
	it("refreshes stale plans, caches fresh ones, and surfaces status cleanly", async () => {
		const dir = tempDir();
		const claudeFile = join(dir, "rate-limits.json");
		writeFileSync(
			claudeFile,
			JSON.stringify({ at: NOW - 10_000, seven_day: { used_percentage: 15, resets_at: Math.floor((NOW + 5 * DAY) / 1000) } }),
		);
		const real = globalThis.fetch;
		let goFetches = 0;
		let codexFetches = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input instanceof Request ? input.url : input);
			if (url.includes("/zen/go/v1/usage")) {
				goFetches += 1;
				return new Response(
					JSON.stringify({
						usage: {
							rolling: { percent: 2, resetsAt: new Date(NOW + 4 * HOUR).toISOString() },
							weekly: { percent: 18, resetsAt: new Date(NOW + 4 * DAY).toISOString() },
							monthly: { percent: 30, resetsAt: new Date(NOW + 20 * DAY).toISOString() },
						},
					}),
					{ status: 200 },
				);
			}
			if (url.includes("/backend-api/wham/usage")) {
				codexFetches += 1;
				return new Response(
					JSON.stringify({
						rate_limit: {
							primary_window: { used_percent: 67, limit_window_seconds: 604_800, reset_at: Math.floor((NOW + 4 * DAY) / 1000) },
						},
					}),
					{ status: 200 },
				);
			}
			throw new Error(`unexpected url ${url}`);
		}) as typeof fetch;

		let agyCalls = 0;
		const agyRunner = async () => {
			agyCalls += 1;
			return {
				exitCode: 0,
				stdout: JSON.stringify({
					command: {
						data: {
							groups: [
								{
									buckets: [
										{ id: "gemini-weekly", remaining_fraction: 0.5, reset_time: new Date(NOW + 4 * DAY).toISOString() },
										{ id: "gemini-5h", remaining_fraction: 0.9, reset_time: new Date(NOW + 4 * HOUR).toISOString() },
									],
								},
								{
									buckets: [
										{ id: "3p-weekly", remaining_fraction: 1 },
										{ id: "3p-5h", remaining_fraction: 1 },
									],
								},
							],
						},
					},
				}),
				stderr: "",
			};
		};

		try {
			const out1: string[] = [];
			const err1: string[] = [];
			const code1 = await runRefreshCli([], {
				dir,
				claudeLimits: claudeFile,
				now: NOW,
				out: (l) => out1.push(l),
				err: (l) => err1.push(l),
				resolveAuth: async (plan) => {
					if (plan === "opencode-go") return { apiKey: "go-key" };
					if (plan === "openai") return { apiKey: "codex-token" };
					if (plan === "gemini") return { agyRunner };
					return { claudeLimits: claudeFile };
				},
			});
			expect(code1).toBe(0);
			expect(err1).toEqual([]);
			expect(goFetches).toBe(1);
			expect(codexFetches).toBe(1);
			expect(agyCalls).toBe(1);
			expect(out1).toEqual([
				"opencode-go: refreshed (5h 2%, 7d 18%, mo 30%)",
				"openai: refreshed (7d 67%)",
				"claude: read (7d 15%)",
				"gemini: refreshed (5h 10%, 7d 50%)",
				"agy-3p: refreshed (5h 0%, 7d 0%, agy-only)",
			]);

			// Second refresh within 60s hits cache: zero network/CLI calls.
			const out2: string[] = [];
			const code2 = await runRefreshCli(["openai"], {
				dir,
				claudeLimits: claudeFile,
				now: NOW + 30_000,
				out: (l) => out2.push(l),
				err: () => {},
				resolveAuth: async () => ({ apiKey: "codex-token" }),
			});
			expect(code2).toBe(0);
			expect(codexFetches).toBe(1);
			expect(out2).toEqual(["openai: cached (7d 67%)"]);

			// `status` reads all 4 providers + agy-3p without mutating any file under `dir` (including `plans/*`).
			const snapshotTree = (root: string): Record<string, string> => {
				const acc: Record<string, string> = {};
				const walk = (p: string) => {
					for (const e of readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
						const full = join(p, e.name);
						if (e.isDirectory()) walk(full);
						else acc[full.slice(root.length)] = readFileSync(full, "utf8");
					}
				};
				walk(root);
				return acc;
			};
			const before = snapshotTree(dir);
			const sOut: string[] = [];
			expect(runCli(["status"], { dir, claudeLimits: claudeFile, now: NOW + 30_000, out: (l) => sOut.push(l), err: () => {} })).toBe(0);
			expect(sOut).toContain("openai 7d: 67% used, resets 2026-12-27T12:00:00.000Z");
			expect(sOut).toContain("gemini 7d: 50% used, resets 2026-12-27T12:00:00.000Z");
			expect(sOut).toContain("agy-3p 7d: 0% used, unused");
			expect(snapshotTree(dir)).toEqual(before);
		} finally {
			globalThis.fetch = real;
		}
	});

	it("bin/spend-pace refresh CLI binary serves fresh cached anchors with zero network calls and rejects unknown plans", async () => {
		const home = tempDir();
		const dir = join(home, "spend");
		const now = Date.now();
		mkdirSync(join(home, ".pi", "agent"), { recursive: true });
		writeFileSync(
			join(home, ".pi", "agent", "auth.json"),
			JSON.stringify({ "openai-codex": { type: "oauth", access: "fake-codex-token", expires: now + 3_600_000 } }),
		);
		writeAnchor(planStateDir(dir, "openai"), { at: now - 5_000, weekly: { percent: 67, resetsAtMs: now + 4 * DAY } });

		const ok = Bun.spawn([process.execPath, spendPaceBin(), "refresh", "openai"], {
			stdout: "pipe",
			stderr: "pipe",
			env: childEnv({ HOME: home, SPEND_PACE_DIR: dir }),
		});
		const [okCode, okOut, okErr] = await Promise.all([ok.exited, new Response(ok.stdout).text(), new Response(ok.stderr).text()]);
		expect(okCode).toBe(0);
		expect(okErr).toBe("");
		expect(okOut.trim()).toBe("openai: cached (7d 67%)");

		const bad = Bun.spawn([process.execPath, spendPaceBin(), "refresh", "nope"], {
			stdout: "pipe",
			stderr: "pipe",
			env: childEnv({ HOME: home, SPEND_PACE_DIR: dir }),
		});
		const [badCode, badErr] = await Promise.all([bad.exited, new Response(bad.stderr).text()]);
		expect(badCode).toBe(2);
		expect(badErr).toContain('unknown plan "nope"');
	});
});
