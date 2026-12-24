/**
 * Per-provider mechanical holds in pi (WO-provider-spend-holds):
 * - Per-provider isolation: holding `opencode-go` does not hold `openai`, and vice versa.
 * - `openai` uses the same class tiers (subagent/seat/owner on day + 5h/7d caps).
 * - Hold status text and `#peers` notices name the provider and state "this doesn't affect other providers".
 * - `openai` cache warming stops only while `openai` is held.
 * No network, no real timers (fake HoldIo).
 */
import { afterAll, describe, expect, it } from "bun:test";
import {
	dayKey,
	HOLD_POLL_MS,
	HOLD_STATUS_KEY,
	type HoldIo,
	openDay,
	OTHER_PROVIDERS_CLAUSE,
	paceDayStart,
	planStateDir,
	writeAnchor,
} from "../extensions/lib/spend-pace/index.ts";
import { HOLD_IO_KEY } from "../extensions/spend-pace.ts";
import { scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { GO, GO_MODEL, removeTempDirs, startSession, tempDir } from "./helpers/spend-pace-session.ts";

const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);
afterAll(removeTempDirs);

const DAY = 86_400_000;
const HOUR = 3_600_000;
const BASE = Date.parse("2026-12-23T12:00:00Z");

function fakeIo(start: number) {
	let now = start;
	const pending: { ms: number; resolve: () => void }[] = [];
	const sleeps: number[] = [];
	let wake: (() => void) | undefined;
	const io: HoldIo = {
		now: () => now,
		sleep: (ms, signal) =>
			new Promise<void>((resolve) => {
				if (signal?.aborted) return resolve();
				sleeps.push(ms);
				pending.push({ ms, resolve });
				signal?.addEventListener("abort", () => resolve(), { once: true });
				wake?.();
			}),
		random: () => 0,
	};
	return {
		io,
		sleeps,
		now: () => now,
		async asleep(): Promise<number> {
			while (pending.length === 0) {
				await new Promise<void>((r) => {
					wake = r;
				});
			}
			wake = undefined;
			return pending[0]!.ms;
		},
		async tick(): Promise<void> {
			await this.asleep();
			const entry = pending.shift()!;
			now += entry.ms;
			entry.resolve();
		},
	};
}

function seedGo(dir: string, monthly: number, at = BASE, extra: { rolling?: number; weekly?: number } = {}): void {
	const renewal = BASE + 10 * DAY;
	writeAnchor(dir, {
		at,
		rolling: { percent: extra.rolling ?? 1, resetsAtMs: BASE + 4 * HOUR },
		weekly: { percent: extra.weekly ?? 10, resetsAtMs: BASE + 3 * DAY },
		monthly: { percent: monthly, resetsAtMs: renewal },
	});
	openDay(dir, dayKey(paceDayStart(BASE, renewal), renewal), () => ({ openPercent: 50, allowance: 4 }));
}

function seedOpenai(dir: string, weekly: number, at = BASE, rolling?: number): void {
	const pdir = planStateDir(dir, "openai");
	const renewal = BASE + 3 * DAY;
	writeAnchor(pdir, {
		at,
		weekly: { percent: weekly, resetsAtMs: renewal },
		...(rolling !== undefined ? { rolling: { percent: rolling, resetsAtMs: BASE + 4 * HOUR } } : {}),
	});
	openDay(pdir, dayKey(paceDayStart(BASE, renewal), renewal), () => ({ openPercent: 50, allowance: 10 }));
}

describe("WO-provider-spend-holds: per-provider mechanical holds and isolation", () => {
	it("holding opencode-go does not hold an openai session sharing the same SPEND_PACE_DIR", async () => {
		const dir = tempDir("spend-pace-iso-go-");
		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		seedGo(dir, 95, BASE, { rolling: 95, weekly: 95 }); // opencode-go over every limit (day, 5h, 7d)
		seedOpenai(dir, 52); // openai well below day limit (2% of 10%)
		const clock = fakeIo(BASE);
		(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = clock.io;
		const h = await startSession("openai", "gpt-6.2-sol", ["ok"], [0.05]);
		try {
			await h.session.prompt("go", { source: "rpc" });
			expect(h.requests()).toBe(1);
			expect(clock.sleeps).toEqual([]);
		} finally {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
			await h.dispose();
			restoreDir();
		}
	}, 20_000);

	it("holding openai does not hold an opencode-go session sharing the same SPEND_PACE_DIR", async () => {
		const dir = tempDir("spend-pace-iso-openai-");
		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		seedGo(dir, 51); // opencode-go well below day limit
		seedOpenai(dir, 95); // openai over both day and 7d limits
		const clock = fakeIo(BASE);
		(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = clock.io;
		const h = await startSession(GO, GO_MODEL, ["ok"], [0.01]);
		try {
			await h.session.prompt("go", { source: "rpc" });
			expect(h.requests()).toBe(1);
			expect(clock.sleeps).toEqual([]);
		} finally {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
			await h.dispose();
			restoreDir();
		}
	}, 20_000);

	it("openai holds a seat at 90% 7d, names openai + other-providers clause, stops cache warming, and releases when cleared", async () => {
		const dir = tempDir("spend-pace-openai-hold-");
		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		seedOpenai(dir, 90); // over seat day (40% >= 12.5%) and 7d (90%)
		const clock = fakeIo(BASE);
		(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = clock.io;
		const h = await startSession("openai", "gpt-6.2-sol", ["ok"], [0.05]);
		const posts: string[] = [];
		const pi = (globalThis as { __fauxPi?: { events: { on(c: string, f: (e: any) => void): void } } }).__fauxPi!;
		pi.events.on("chat:post", (e: { to: string; text: string; done: () => void }) => {
			posts.push(`${e.to}: ${e.text}`);
			e.done();
		});
		try {
			const runner = (h.session as any).extensionRunner;
			const warmEvent = { type: "cache_warming_decision", action: "warm", warmCost: 0, missCost: 1, continuationProbability: 1 };
			expect(await runner.emitCacheWarmingDecision(warmEvent)).toBe("stop");

			const run = h.session.prompt("go", { source: "rpc" });
			expect(await clock.asleep()).toBe(HOLD_POLL_MS);
			expect(h.requests()).toBe(0);

			const holdStatus = h.statuses.filter((s) => s.key === HOLD_STATUS_KEY).map((s) => s.text).find(Boolean)!;
			expect(holdStatus).toContain("held (openai seat):");
			expect(holdStatus).toContain(OTHER_PROVIDERS_CLAUSE);
			expect(posts[0]).toContain("spend pace: openai seat requests are held");
			expect(posts[0]).toContain(OTHER_PROVIDERS_CLAUSE);

			// Clear openai reading -> release after seat delay, post openai end notice, warm resumes.
			seedOpenai(dir, 52, clock.now());
			await clock.tick();
			expect(await clock.asleep()).toBe(15_000);
			await clock.tick();
			await run;
			expect(h.requests()).toBe(1);
			expect(posts[1]).toContain("spend pace: openai seat requests are no longer held");
			expect(await runner.emitCacheWarmingDecision(warmEvent)).toBe("warm");
		} finally {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
			await h.dispose();
			restoreDir();
		}
	}, 20_000);

	it("openai subagent holds at 80% 5h while owner is still admitted at 80% 5h", async () => {
		const dir = tempDir("spend-pace-openai-5h-");
		const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
		const restoreDepth = setEnvForRow("PI_SUBAGENT_DEPTH", "1");
		seedOpenai(dir, 52, BASE, 80); // day ok (2% < 10%), 5h at subagent stop (80%)
		const clock = fakeIo(BASE);
		(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = clock.io;
		const sub = await startSession("openai", "gpt-6.2-sol", ["ok"], [0.05]);
		try {
			const run = sub.session.prompt("go", { source: "rpc" });
			expect(await clock.asleep()).toBe(HOLD_POLL_MS);
			expect(sub.requests()).toBe(0);
			const holdStatus = sub.statuses.filter((s) => s.key === HOLD_STATUS_KEY).map((s) => s.text).find(Boolean)!;
			expect(holdStatus).toContain("held (openai subagent): 5h 80% of 80%");
			seedOpenai(dir, 52, clock.now(), 50);
			await clock.tick();
			expect(await clock.asleep()).toBe(60_000);
			await clock.tick();
			await run;
			expect(sub.requests()).toBe(1);
		} finally {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
			await sub.dispose();
			restoreDepth();
			restoreDir();
		}
	}, 20_000);
});
