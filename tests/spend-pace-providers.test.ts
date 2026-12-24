/**
 * Multi-provider spend-pace readers, weekly daily pacing, SL11 Claude error surfacing,
 * `refresh` CLI, multi-provider sweep-due, and `agy-3p` isolation.
 * No network, no real `agy` subprocess, no real timers.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
	gateFor,
	holdRefusalText,
	leanLine,
	multiProviderSweepGateOf,
	OTHER_PROVIDERS_CLAUSE,
	parseAgyUsage,
	planStateDir,
	readAgy3pAnchor,
	readAnchor,
	readClaudeLimits,
	refreshAgyAnchors,
	runCli,
	runRefreshCli,
	storedPlanAnchor,
	SWEEP_PLAN_NAMES,
	sweepDueLine,
	sweepDueOf,
	writeAnchor,
} from "../extensions/lib/spend-pace/index.ts";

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

	it("returns undefined on missing or malformed rate_limit", () => {
		expect(normalizeCodexUsage(null)).toBeUndefined();
		expect(normalizeCodexUsage({})).toBeUndefined();
		expect(normalizeCodexUsage({ rate_limit: { primary_window: { used_percent: "67" } } })).toBeUndefined();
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

	it("rejects a non-zero bucket missing reset_time", () => {
		const bad = {
			command: {
				data: {
					groups: [{ buckets: [{ id: "gemini-weekly", remaining_fraction: 0.5 }] }],
				},
			},
		};
		expect(parseAgyUsage(bad)).toBeUndefined();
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
	it("computes daily allowance over a 7-day window and enforces subagent/seat/owner tiers", () => {
		const dir = tempDir();
		const resetAt = NOW + 3 * DAY; // 3 days left, 70% used -> R=30, even=42.86, surplus=0 -> allowance=10%/day
		writeAnchor(planStateDir(dir, "openai"), { at: NOW, weekly: { percent: 70, resetsAtMs: resetAt } });
		const opened = composePlanPace(dir, "openai", NOW, storedPlanAnchor(dir, "openai", NOW));
		expect(opened.armed).toBe(true);
		if (!opened.armed) return;
		expect(opened.day.openPercent).toBe(70);
		expect(opened.day.allowance).toBeCloseTo(10.0, 6);

		// Spend 10% today (70 -> 80): subagent held (day 10% >= 10% and 7d 80%), seat still below 12.5% day & 90% 7d.
		writeAnchor(planStateDir(dir, "openai"), { at: NOW + 1000, weekly: { percent: 80, resetsAtMs: resetAt } });
		const pace = composePlanPace(dir, "openai", NOW + 1000, storedPlanAnchor(dir, "openai", NOW + 1000));
		const subGate = gateFor(pace, "subagent", null, NOW + 1000);
		expect(subGate.held).toBe(true);
		expect(gateFor(pace, "seat", null, NOW + 1000).held).toBe(false);

		// Spend 13% today (70 -> 83): seat held on day (13% >= 12.5%), owner still free (< 15% day, < 97% 7d).
		writeAnchor(planStateDir(dir, "openai"), { at: NOW + 2000, weekly: { percent: 83, resetsAtMs: resetAt } });
		const pace2 = composePlanPace(dir, "openai", NOW + 2000, storedPlanAnchor(dir, "openai", NOW + 2000));
		expect(gateFor(pace2, "seat", null, NOW + 2000).held).toBe(true);
		expect(gateFor(pace2, "owner", null, NOW + 2000).held).toBe(false);

		// Spend 15% today (70 -> 85): owner held on day (15% >= 15.0%).
		writeAnchor(planStateDir(dir, "openai"), { at: NOW + 3000, weekly: { percent: 85, resetsAtMs: resetAt } });
		const pace3 = composePlanPace(dir, "openai", NOW + 3000, storedPlanAnchor(dir, "openai", NOW + 3000));
		expect(gateFor(pace3, "owner", null, NOW + 3000).held).toBe(true);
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
		const pace = composePlanPace(dir, "claude", NOW, storedPlanAnchor(dir, "claude", NOW, claudeFile), true);
		const gate = gateFor(pace, "subagent", null, NOW);
		expect(gate.held).toBe(true);
		if (!gate.held) return;
		const refusal = holdRefusalText("subagent", gate);
		expect(refusal).toContain("claude subagent requests are held");
		expect(refusal).toContain(OTHER_PROVIDERS_CLAUSE);
	});
});

describe("SL11: malformed Claude rate-limits.json throws naming the file", () => {
	it("missing file returns null; malformed JSON and missing at throw naming the file", () => {
		const dir = tempDir();
		const file = join(dir, "rate-limits.json");
		expect(readClaudeLimits(file)).toBeNull();

		writeFileSync(file, "{bad");
		expect(() => readClaudeLimits(file)).toThrow(file);
		expect(leanLine(dir, file, NOW)).toContain(`pace lean: unknown (${file}:`);

		writeFileSync(file, JSON.stringify({ seven_day: { used_percentage: 10, resets_at: 100 } }));
		expect(() => readClaudeLimits(file)).toThrow(`${file}: missing numeric \`at\``);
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
		// Gemini (90% left) is listed ahead of GPT (80% left); Claude is excluded from open list.
		expect(gate.text.indexOf("Gemini")).toBeLessThan(gate.text.indexOf("GPT"));
		expect(gate.text).not.toContain("Claude");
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
				"gemini: refreshed (5h 10%, 7d 50%)",
				"agy-3p: refreshed (5h 0%, 7d 0%, agy-only)",
				"claude: read (7d 15%)",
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

			// `status` reads all 4 providers + agy-3p without mutating disk.
			const sOut: string[] = [];
			expect(runCli(["status"], { dir, claudeLimits: claudeFile, now: NOW + 30_000, out: (l) => sOut.push(l), err: () => {} })).toBe(0);
			expect(sOut).toContain("openai 7d: 67% used, resets 2026-12-27T12:00:00.000Z");
			expect(sOut).toContain("gemini 7d: 50% used, resets 2026-12-27T12:00:00.000Z");
			expect(sOut).toContain("agy-3p 7d: 0% used, unused");
		} finally {
			globalThis.fetch = real;
		}
	});
});
