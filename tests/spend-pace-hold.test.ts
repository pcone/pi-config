/**
 * Spend pace, the hold (WO-rate-gate § Spend pace, S3). Real in-process pi sessions with
 * the real extension on a faux provider named `opencode-go`. The clock and the waits are
 * a fake `HoldIo` set through the extension's test seam, so a row steps the hold's 5 s
 * ticks by hand. The anchor and the day's opening record are seeded in a temp
 * `SPEND_PACE_DIR`: allowance 4, opened at 50 percent, so today's use is the anchor's
 * monthly percent less 50, and the day thresholds are 4 (subagent), 5 (seat), 6 (owner).
 * Children are `bun -e`, never pi.
 */
import { afterAll, describe, expect, it } from "bun:test";
import type { ExtensionMode } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	awaitAdmission,
	composePace,
	dayKey,
	endEpisode,
	storedAnchor,
	writeTaskLift,
	HOLD_POLL_MS,
	HOLD_STATUS_KEY,
	CLASSES,
	latestEpisode,
	releaseSettledAt,
	RELEASE_SPREAD_MS,
	spendPaceBin,
	STATUS_KEY,
	type HoldIo,
	openDay,
	touchEpisode,
	paceDayStart,
	writeAnchor,
	writeLift,
} from "../extensions/lib/spend-pace/index.ts";
import { HOLD_IO_KEY } from "../extensions/spend-pace.ts";
import { childEnv, scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";
import { GO, GO_MODEL, OTHER, readRows, removeTempDirs, startSession, tempDir, type Harness } from "./helpers/spend-pace-session.ts";

const BIN = join(import.meta.dir, "..", "bin", "spend-pace");
const NOTICE_MODULE = join(import.meta.dir, "..", "extensions", "lib", "spend-pace", "notice.ts");
const DAY = 86_400_000;

/**
 * A row starts real pi sessions, and some start six. On a loaded machine that passes 5 s, and a
 * row that times out leaves its session holding, with the shared fake clock, under the next one.
 */
const row = (name: string, fn: () => Promise<unknown>, ms = 30_000) => it(name, fn, ms);

const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);
afterAll(removeTempDirs);

/** A clock and a sleep a row steps by hand. `sleeps` lists every wait asked for, in order. */
function fakeIo(start: number) {
	let now = start;
	let jitter = 0;
	const pending: { ms: number; resolve: () => void }[] = [];
	const sleeps: number[] = [];
	let wake: (() => void) | undefined;
	const io: HoldIo = {
		now: () => now,
		sleep: (ms, signal) =>
			new Promise<void>((resolve) => {
				if (signal?.aborted) return resolve();
				const entry = { ms, resolve };
				sleeps.push(ms);
				pending.push(entry);
				signal?.addEventListener("abort", () => resolve(), { once: true });
				wake?.();
			}),
		random: () => jitter,
	};
	return {
		io,
		sleeps,
		setJitter(v: number) {
			jitter = v;
		},
		setNow(ms: number) {
			now = ms;
		},
		now: () => now,
		pending: () => pending.length,
		/** Wait until a hold is asleep. */
		async asleep(): Promise<number> {
			while (pending.length === 0) await new Promise<void>((r) => ((wake = r), setTimeout(r, 25)));
			return pending[0]!.ms;
		},
		/** Let the pending sleep end, the clock moved on by it. */
		async tick(): Promise<void> {
			await this.asleep();
			const entry = pending.shift()!;
			now += entry.ms;
			entry.resolve();
		},
	};
}

interface Scene {
	h: Harness;
	dir: string;
	clock: ReturnType<typeof fakeIo>;
	base: number;
	/** The page's reading, as the anchor stores it: percents, with resets in the future. */
	reading(p: { monthly: number; rolling?: number; weekly?: number }): void;
	posts: string[];
	end(): Promise<void>;
}

/** The monthly percent the day opened at; today's use is the reading less this. */
const OPEN = 50;

async function scene(opts: {
	start?: number;
	depth?: string;
	monthly?: number;
	rolling?: number;
	weekly?: number;
	costs?: number[];
	texts?: string[];
	provider?: [string, string];
	seed?: boolean;
	noKey?: boolean;
	listen?: boolean;
	mode?: ExtensionMode;
	usagePayload?: () => unknown;
	renewal?: number;
}): Promise<Scene> {
	const dir = tempDir("spend-pace-hold-");
	const restoreDir = setEnvForRow("SPEND_PACE_DIR", dir);
	const restoreDepth = setEnvForRow("PI_SUBAGENT_DEPTH", opts.depth);
	const base = opts.start ?? Date.now();
	const clock = fakeIo(base);
	const renewal = opts.renewal ?? base + 10 * DAY;
	const reading = (p: { monthly: number; rolling?: number; weekly?: number }) =>
		writeAnchor(dir, {
			at: clock.now(),
			rolling: { percent: p.rolling ?? 1, resetsAtMs: base + 3_600_000 * 4 },
			weekly: { percent: p.weekly ?? 10, resetsAtMs: base + 3 * DAY },
			monthly: { percent: p.monthly, resetsAtMs: renewal },
		});
	if (opts.seed !== false) {
		reading({ monthly: opts.monthly ?? OPEN, rolling: opts.rolling, weekly: opts.weekly });
		openDay(dir, dayKey(paceDayStart(base, renewal), renewal), () => ({ openPercent: OPEN, allowance: 4 }));
	}
	(globalThis as Record<string, unknown>)[HOLD_IO_KEY] = clock.io;
	const [provider, model] = opts.provider ?? [GO, GO_MODEL];
	const texts = opts.texts ?? ["ok", "ok", "ok"];
	const h = await startSession(provider, model, texts, opts.costs ?? texts.map(() => 0.01), {
		noKey: opts.noKey,
		usagePayload: opts.usagePayload ?? (() => ({})),
		mode: opts.mode,
	});
	const posts: string[] = [];
	if (opts.listen !== false) {
		const pi = (globalThis as { __fauxPi?: { events: { on(c: string, f: (e: any) => void): void } } }).__fauxPi!;
		pi.events.on("chat:post", (e: { to: string; text: string; done: () => void }) => {
			posts.push(`${e.to}: ${e.text}`);
			e.done();
		});
	}
	return {
		h,
		dir,
		clock,
		base,
		reading,
		posts,
		async end() {
			delete (globalThis as Record<string, unknown>)[HOLD_IO_KEY];
			await h.dispose();
			restoreDepth();
			restoreDir();
		},
	};
}

/** Step the clock until `run` settles: a release is one tick, plus the class's delay when it has one. */
async function finish(clock: ReturnType<typeof fakeIo>, run: Promise<unknown>): Promise<void> {
	for (let i = 0; i < 20; i++) {
		if (await settledWithin(run, 50)) return;
		if (clock.pending() > 0) await clock.tick();
	}
	throw new Error("the hold did not release");
}

/** True once `p` has settled, within `ms`. */
async function settledWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
	return Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
}

const statusTexts = (h: Harness, key: string = HOLD_STATUS_KEY) => h.statuses.filter((s) => s.key === key).map((s) => s.text);

describe("S3 admit: a request goes at once below its class's threshold and waits at it", () => {
	row("seat: today's use 4 goes with no wait; 5 waits", async () => {
		const below = await scene({ monthly: OPEN + 4 });
		try {
			await below.h.session.prompt("hello", { source: "rpc" });
			expect(below.h.requests()).toBe(1);
			expect(below.clock.sleeps).toEqual([]);
		} finally {
			await below.end();
		}
		const at = await scene({ monthly: OPEN + 5 });
		try {
			const run = at.h.session.prompt("hello", { source: "rpc" });
			expect(await at.clock.asleep()).toBe(HOLD_POLL_MS);
			expect(at.h.requests()).toBe(0);
			at.reading({ monthly: OPEN });
			await at.clock.tick();
			await at.clock.tick();
			await run;
		} finally {
			await at.end();
		}
	});

	row("each class waits at its own day threshold: subagent 4, seat 5, owner 6", async () => {
		const cases: { name: string; depth?: string; source: "rpc" | "interactive"; use: number }[] = [
			{ name: "subagent", depth: "1", source: "rpc", use: 4 },
			{ name: "seat", source: "rpc", use: 5 },
			{ name: "owner", source: "interactive", use: 6 },
		];
		for (const c of cases) {
			const held = await scene({ depth: c.depth, monthly: OPEN + c.use });
			try {
				const run = held.h.session.prompt("go", { source: c.source });
				expect(await held.clock.asleep()).toBe(HOLD_POLL_MS);
				expect(held.h.requests()).toBe(0);
				held.reading({ monthly: OPEN });
				await finish(held.clock, run);
				expect(held.h.requests()).toBe(1);
			} finally {
				await held.end();
			}
			const free = await scene({ depth: c.depth, monthly: OPEN + c.use - 1 });
			try {
				await free.h.session.prompt("go", { source: c.source });
				expect(free.clock.sleeps).toEqual([]);
			} finally {
				await free.end();
			}
		}
	});

	row("a print-mode prompt with the default source is held at the seat threshold (5), not the owner's (6)", async () => {
		const held = await scene({ monthly: OPEN + 5, mode: "print" });
		try {
			// print-mode.js calls session.prompt with no source, so pi supplies "interactive".
			const run = held.h.session.prompt("go");
			expect(await held.clock.asleep()).toBe(HOLD_POLL_MS);
			expect(held.h.requests()).toBe(0);
			held.reading({ monthly: OPEN });
			await finish(held.clock, run);
			expect(held.h.requests()).toBe(1);
		} finally {
			await held.end();
		}
	});

	row("each class waits at its own fraction of the 5 hour window: 80, 90, 97", async () => {
		const cases: { name: string; depth?: string; source: "rpc" | "interactive"; at: number }[] = [
			{ name: "subagent", depth: "1", source: "rpc", at: 80 },
			{ name: "seat", source: "rpc", at: 90 },
			{ name: "owner", source: "interactive", at: 97 },
		];
		for (const c of cases) {
			const held = await scene({ depth: c.depth, rolling: c.at });
			try {
				const run = held.h.session.prompt("go", { source: c.source });
				expect(await held.clock.asleep()).toBe(HOLD_POLL_MS);
				held.reading({ monthly: OPEN, rolling: 1 });
				await finish(held.clock, run);
			} finally {
				await held.end();
			}
			const free = await scene({ depth: c.depth, rolling: c.at - 1 });
			try {
				await free.h.session.prompt("go", { source: c.source });
				expect(free.clock.sleeps).toEqual([]);
			} finally {
				await free.end();
			}
		}
	});

	row("the weekly window holds a seat at 90", async () => {
		const s = await scene({ weekly: 90 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			expect(await s.clock.asleep()).toBe(HOLD_POLL_MS);
			expect(s.h.requests()).toBe(0);
			s.reading({ monthly: OPEN, weekly: 10 });
			await s.clock.tick();
			await s.clock.tick();
			await run;
		} finally {
			await s.end();
		}
	});

	row("another provider is never held", async () => {
		const s = await scene({ monthly: OPEN + 50, provider: [OTHER, "other-1"] });
		try {
			await s.h.session.prompt("go", { source: "rpc" });
			expect(s.h.requests()).toBe(1);
			expect(s.clock.sleeps).toEqual([]);
		} finally {
			await s.end();
		}
	});
});

describe("S3 the hold waits, and releases", () => {
	row("a held request is not sent while the reading is over, and is sent after the class's delay when it drops", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.tick();
			await s.clock.tick(); // still over: held again
			expect(s.h.requests()).toBe(0);
			expect(readRows(s.dir)).toEqual([]);
			s.reading({ monthly: OPEN + 1 });
			await s.clock.tick(); // the poll that sees the drop
			// released: now the seat's 15 s delay, jitter 0
			expect(await s.clock.asleep()).toBe(15_000);
			expect(await settledWithin(run, 100)).toBe(false);
			expect(s.h.requests()).toBe(0);
			await s.clock.tick();
			await run;
			expect(s.h.requests()).toBe(1);
			expect(readRows(s.dir).filter((r) => r.kind === "turn").length).toBe(1);
		} finally {
			await s.end();
		}
	});

	row("the release delay is the class's, plus a random part of the release spread", async () => {
		const table: { depth?: string; source: "rpc" | "interactive"; use: number; delay: number }[] = [
			{ depth: "1", source: "rpc", use: 4, delay: 60_000 },
			{ source: "rpc", use: 5, delay: 15_000 },
		];
		for (const c of table) {
			for (const [random, spread] of [[0, 0], [0.5, RELEASE_SPREAD_MS / 2]] as const) {
				const s = await scene({ depth: c.depth, monthly: OPEN + c.use });
				try {
					s.clock.setJitter(random);
					const run = s.h.session.prompt("go", { source: c.source });
					await s.clock.asleep();
					s.reading({ monthly: OPEN });
					await s.clock.tick();
					expect(await s.clock.asleep()).toBe(c.delay + spread);
					await s.clock.tick();
					await run;
				} finally {
					await s.end();
				}
			}
		}
	});

	row("the owner class has no release sleep even at random 0.5", async () => {
		const s = await scene({ monthly: OPEN + 6 });
		try {
			s.clock.setJitter(0.5);
			const run = s.h.session.prompt("go", { source: "interactive" });
			await s.clock.asleep();
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await run;
			expect(s.clock.sleeps).toEqual([HOLD_POLL_MS]);
		} finally {
			await s.end();
		}
	});

	row("an owner-facing request has no release delay", async () => {
		const s = await scene({ monthly: OPEN + 6 });
		try {
			const run = s.h.session.prompt("go", { source: "interactive" });
			await s.clock.asleep();
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await run;
			expect(s.clock.sleeps).toEqual([HOLD_POLL_MS]);
			expect(s.h.requests()).toBe(1);
		} finally {
			await s.end();
		}
	});

	row("the pace day rolling over at 21:19 UTC opens a new day and releases the hold", async () => {
		const rollover = Date.parse("2026-12-05T21:19:00Z");
		const s = await scene({ start: rollover - 3_000, renewal: Date.parse("2026-12-16T21:19:00Z"), monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.asleep();
			// the reading is unchanged at 55 percent; the next tick is past the roll
			await s.clock.tick();
			expect(await s.clock.asleep()).toBe(15_000);
			await s.clock.tick();
			await run;
			expect(s.h.requests()).toBe(1);
			expect(readdirSync(join(s.dir, "day-open")).filter((f) => f.endsWith(".json")).length).toBe(2);
		} finally {
			await s.end();
		}
	});

	row("an owner lift releases the hold within one tick, for every class, and expires", async () => {
		for (const c of [
			{ depth: "1", source: "rpc" as const, use: 4 },
			{ depth: undefined, source: "rpc" as const, use: 5 },
			{ depth: undefined, source: "interactive" as const, use: 6 },
		]) {
			const s = await scene({ depth: c.depth, monthly: OPEN + c.use });
			try {
				const run = s.h.session.prompt("go", { source: c.source });
				await s.clock.asleep();
				writeLift(s.dir, { until: s.clock.now() + 3_600_000, ownerEvent: "$e", at: s.clock.now() });
				await finish(s.clock, run);
				expect(s.h.requests()).toBe(1);
			} finally {
				await s.end();
			}
		}
		// Expiry: a lift in force lets a request through at once; past `until` the next one waits.
		const s = await scene({ monthly: OPEN + 5, texts: ["a", "b"] });
		try {
			writeLift(s.dir, { until: s.base + 1_000, ownerEvent: "$e", at: s.base });
			await s.h.session.prompt("one", { source: "rpc" });
			expect(s.clock.sleeps).toEqual([]);
			s.clock.setNow(s.base + 2_000);
			s.reading({ monthly: OPEN + 5 });
			const run = s.h.session.prompt("two", { source: "rpc" });
			expect(await s.clock.asleep()).toBe(HOLD_POLL_MS);
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
		} finally {
			await s.end();
		}
	});

	row("the lift CLI, run as the owner's session would, releases a held request", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.asleep();
			expect(s.h.requests()).toBe(0);
			const cli = Bun.spawn([process.execPath, BIN, "lift", "6h", "--owner-event", "$owner-asked"], {
				env: { ...childEnv(), SPEND_PACE_DIR: s.dir },
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(await cli.exited).toBe(0);
			await finish(s.clock, run);
			expect(s.h.requests()).toBe(1);
		} finally {
			await s.end();
		}
	});

	row("a cancelled turn ends the hold at once, and no request is sent", async () => {
		const s = await scene({ monthly: OPEN + 5, costs: [0] });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.asleep();
			expect(String(statusTexts(s.h).at(-1))).toStartWith("held (opencode-go seat)");
			await s.h.session.abort();
			expect(await settledWithin(run, 2_000)).toBe(true);
			expect(s.h.requests()).toBe(0);
			expect(readRows(s.dir).every((r) => r.cost === 0)).toBe(true);
			// An abort ends the hold the same way a release does: the hold's status goes.
			expect(statusTexts(s.h).at(-1)).toBeUndefined();
		} finally {
			await s.end();
		}
	});

	row("a fault in the gate while held admits the request, says so once, and clears the hold's status", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.tick();
			expect(String(statusTexts(s.h).at(-1))).toStartWith("held (opencode-go seat)");
			// The anchor goes bad under the hold: the next evaluation throws.
			writeFileSync(join(s.dir, "anchor.json"), "{");
			await s.clock.tick();
			await run;
			expect(s.h.requests()).toBe(1);
			expect(s.h.notes.filter((n) => n.text.startsWith("spend pace:")).map((n) => n.level)).toEqual(["error"]);
			expect(statusTexts(s.h).at(-1)).toBeUndefined();
		} finally {
			await s.end();
		}
	});

	row("a held request completes no turn and records no spend", async () => {
		const s = await scene({ monthly: OPEN + 5, costs: [0.5] });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.tick();
			await s.clock.tick();
			expect(readRows(s.dir)).toEqual([]);
			expect(s.h.session.sessionManager.getEntries().filter((e) => e.type === "message" && (e as any).message.role === "assistant")).toEqual([]);
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
		} finally {
			await s.end();
		}
	});
});

describe("S3 unarmed: no reading, no hold", () => {
	row("with no anchor and an endpoint that answers nothing, a request goes at once", async () => {
		const s = await scene({ seed: false, monthly: 0 });
		try {
			await s.h.session.prompt("go", { source: "rpc" });
			expect(s.h.requests()).toBe(1);
			expect(s.clock.sleeps).toEqual([]);
		} finally {
			await s.end();
		}
	});

	row("an anchor older than 5 minutes does not hold, however far over it was", async () => {
		const s = await scene({ monthly: OPEN + 50 });
		try {
			s.clock.setNow(s.base + 6 * 60_000);
			await s.h.session.prompt("go", { source: "rpc" });
			expect(s.h.requests()).toBe(1);
			expect(s.clock.sleeps).toEqual([]);
		} finally {
			await s.end();
		}
	});
});

describe("S3 a fault in the gate admits the request and says so once", () => {
	row("a corrupt anchor.json: two prompts both go, one error notice", async () => {
		const s = await scene({ seed: false, monthly: 0, noKey: true, texts: ["a", "b"] });
		try {
			writeFileSync(join(s.dir, "anchor.json"), "{");
			await s.h.session.prompt("one", { source: "rpc" });
			await s.h.session.prompt("two", { source: "rpc" });
			expect(s.h.requests()).toBe(2);
			const errors = s.h.notes.filter((n) => n.text.startsWith("spend pace:"));
			expect(errors.map((n) => n.level)).toEqual(["error"]);
		} finally {
			await s.end();
		}
	});
});

describe("S3 what a held session shows", () => {
	row("a day hold says it resumes at 21:19 UTC, the next pace day", async () => {
		const s = await scene({ start: Date.parse("2026-12-04T10:00:00Z"), renewal: Date.parse("2026-12-16T21:19:00Z"), monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.tick();
			const [held] = statusTexts(s.h).filter((t): t is string => typeof t === "string");
			expect(held).toContain("resumes ~21:19 UTC ·");
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
		} finally {
			await s.end();
		}
	});

	row("every tick sets the hold's status to a different held text, with the reason and the command that lifts", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.tick();
			await s.clock.tick();
			await s.clock.tick();
			const held = statusTexts(s.h).filter((t): t is string => typeof t === "string");
			expect(held.length).toBeGreaterThanOrEqual(3);
			expect(new Set(held).size).toBe(held.length);
			expect(held[0]).toContain("held (opencode-go seat): day 5% (whole steps) of 5.0%");
			expect(held[0]).toContain("this doesn't affect other providers");
			// The lift hint points at the owner's reply to the #peers notice and names the command a session then runs, by the checkout's own path.
			expect(held[0]).toContain('the owner replies "lift 6h" to the #peers notice');
			expect(held[0]).toContain(`runs: ${join(import.meta.dir, "..", "bin", "spend-pace")} lift 6h --owner-event`);
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
		} finally {
			await s.end();
		}
	});

	row("the pace status keeps its own key while held, and the hold's status is cleared when it ends", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.asleep();
			// A refresh in the middle of the hold writes the pace to its own key, not over the held text.
			s.clock.setNow(s.base + 90_000);
			await s.clock.tick();
			await new Promise((r) => setTimeout(r, 150));
			expect(statusTexts(s.h, STATUS_KEY).some((t) => typeof t === "string" && t.startsWith("held"))).toBe(false);
			expect(String(statusTexts(s.h).at(-1))).toStartWith("held (opencode-go seat)");
			s.reading({ monthly: OPEN });
			await finish(s.clock, run);
			expect(statusTexts(s.h).at(-1)).toBeUndefined();
		} finally {
			await s.end();
		}
	});
});

describe("S3 the cache warmer stops while held", () => {
	row("cache_warming_decision answers stop while the class is held, and leaves pi's action otherwise", async () => {
		const s = await scene({ monthly: OPEN + 5 });
		try {
			const runner = (s.h.session as any).extensionRunner;
			const event = { type: "cache_warming_decision", action: "warm", warmCost: 0, missCost: 1, continuationProbability: 1 };
			expect(await runner.emitCacheWarmingDecision(event)).toBe("stop");
			s.reading({ monthly: OPEN });
			expect(await runner.emitCacheWarmingDecision(event)).toBe("warm");
		} finally {
			await s.end();
		}
	});
});

describe("S3 one notice per hold episode", () => {
	row("latestEpisode finds nothing before a hold and the newest after", () => {
		const dir = tempDir("spend-pace-episode-");
		expect(latestEpisode(dir)).toBeUndefined();
		touchEpisode(dir, 1_000);
		expect(latestEpisode(dir)).toEqual({ n: 1, episode: { startedAt: 1_000, lastSeen: 1_000 } });
	});

	row("a hold of several ticks posts one line to #peers, with the lift; a new hold after the gap posts again", async () => {
		const s = await scene({ monthly: OPEN + 5, texts: ["a", "b"] });
		try {
			const run = s.h.session.prompt("one", { source: "rpc" });
			await s.clock.tick();
			await s.clock.tick();
			await s.clock.tick();
			expect(s.posts.length).toBe(1);
			expect(s.posts[0]).toStartWith("#peers: spend pace: opencode-go seat requests are held (day 5% (whole steps) of 5.0%)");
			expect(s.posts[0]).toContain("this doesn't affect other providers");
			expect(s.posts[0]).toContain('reply "lift 6h"');
			expect(s.posts[0]).toContain(`${spendPaceBin()} lift 6h --owner-event`);
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
			// a minute on, over again: the earlier episode is over
			s.clock.setNow(s.clock.now() + 60_000);
			s.reading({ monthly: OPEN + 5 });
			const second = s.h.session.prompt("two", { source: "rpc" });
			await s.clock.asleep();
			// the first episode's end line, then the second episode's start line
			expect(s.posts.length).toBe(3);
			expect(s.posts[1]).toBe("#peers: spend pace: opencode-go seat requests are no longer held (episode #1, held 15s). Held sessions resume over up to 10 minutes.");
			expect(s.posts[2]).toStartWith("#peers: spend pace: opencode-go seat requests are held");
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await second;
		} finally {
			await s.end();
		}
	});

	row("with no chat extension to take the notice, the hold goes on and says so", async () => {
		const s = await scene({ monthly: OPEN + 5, listen: false });
		try {
			const run = s.h.session.prompt("one", { source: "rpc" });
			await s.clock.asleep();
			const deadline = Date.now() + 5_000;
			while (!s.h.notes.some((n) => n.text.includes("no chat extension")) && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}
			expect(s.h.notes.filter((n) => n.text.includes("no chat extension took the hold notice")).map((n) => n.level)).toEqual(["error"]);
			s.reading({ monthly: OPEN });
			await s.clock.tick();
			await s.clock.tick();
			await run;
			expect(s.h.requests()).toBe(1);
		} finally {
			await s.end();
		}
	}, 15_000);

	row("four processes that start holding together share one episode and one post", async () => {
		const dir = tempDir("spend-pace-episode-");
		const now = Date.parse("2026-12-04T10:00:00Z");
		const child = (at: number) => {
			const code = `const { touchEpisode } = await import(${JSON.stringify(NOTICE_MODULE)}); console.log(touchEpisode(${JSON.stringify(dir)}, ${at}));`;
			return Bun.spawn([process.execPath, "-e", code], { env: childEnv(), stdout: "pipe", stderr: "pipe" });
		};
		const first = await Promise.all(
			Array.from({ length: 4 }, async () => {
				const p = child(now);
				expect(await p.exited).toBe(0);
				return (await new Response(p.stdout).text()).trim();
			}),
		);
		expect(first.filter((r) => r === "true").length).toBe(1);
		// the episode goes on while any holder touches it within the gap
		expect(touchEpisode(dir, now + 10_000)).toBe(false);
		expect(touchEpisode(dir, now + 20_000)).toBe(false);
		// past the gap it is over, and the next hold begins another
		expect(touchEpisode(dir, now + 60_000)).toBe(true);
		expect(readdirSync(join(dir, "episode")).filter((f) => f.endsWith(".json")).sort()).toEqual(["1.json", "2.json"]);
		expect(latestEpisode(dir)).toEqual({ n: 2, episode: { startedAt: now + 60_000, lastSeen: now + 60_000 } });
		expect(existsSync(join(dir, "episode", "3.json"))).toBe(false);
	});

	row("a held request whose gate clears posts one end line, with the episode's held time", async () => {
		const s = await scene({ monthly: OPEN + 5, texts: ["a"] });
		try {
			const run = s.h.session.prompt("one", { source: "rpc" });
			await s.clock.asleep();
			await s.clock.tick();
			s.reading({ monthly: OPEN });
			await finish(s.clock, run);
			expect(s.posts.filter((p) => p.includes("are held"))).toHaveLength(1);
			expect(s.posts.filter((p) => p.includes("no longer held"))).toEqual([
				"#peers: spend pace: opencode-go seat requests are no longer held (episode #1, held 5s). Held sessions resume over up to 10 minutes.",
			]);
		} finally {
			await s.end();
		}
	});

	row("an aborted hold posts no end line", async () => {
		const s = await scene({ monthly: OPEN + 5, costs: [0] });
		try {
			const run = s.h.session.prompt("go", { source: "rpc" });
			await s.clock.asleep();
			await s.h.session.abort();
			expect(await settledWithin(run, 2_000)).toBe(true);
			expect(s.posts.filter((p) => p.includes("no longer held"))).toEqual([]);
		} finally {
			await s.end();
		}
	});

	row("a request never held posts no end line, even with an earlier episode on record", async () => {
		const s = await scene({ monthly: OPEN });
		try {
			touchEpisode(s.dir, s.base - 3_600_000);
			await s.h.session.prompt("go", { source: "rpc" });
			expect(s.h.requests()).toBe(1);
			expect(s.posts).toEqual([]);
			expect(readdirSync(join(s.dir, "episode")).filter((f) => f.includes("ended"))).toEqual([]);
		} finally {
			await s.end();
		}
	});

	row("two processes of one class end one episode at once: one post", async () => {
		const dir = tempDir("spend-pace-episode-");
		const now = Date.parse("2026-12-04T10:00:00Z");
		touchEpisode(dir, now);
		const child = (at: number) => {
			const code = `const { endEpisode } = await import(${JSON.stringify(NOTICE_MODULE)}); console.log(endEpisode(${JSON.stringify(dir)}, "seat", ${at}, () => {}) !== null);`;
			return Bun.spawn([process.execPath, "-e", code], { env: childEnv(), stdout: "pipe", stderr: "pipe" });
		};
		const ended = await Promise.all(
			Array.from({ length: 4 }, async (_, i) => {
				const p = child(now + 1000 + i);
				expect(await p.exited).toBe(0);
				return (await new Response(p.stdout).text()).trim();
			}),
		);
		expect(ended.filter((r) => r === "true").length).toBe(1);
		expect(readdirSync(join(dir, "episode")).filter((f) => f.includes("ended"))).toEqual(["1.ended-seat"]);
	});

	row("two racing clears of one class post once: the loser marks nothing and posts nothing", () => {
		const dir = tempDir("spend-pace-episode-");
		touchEpisode(dir, 1_000);
		const posts: string[] = [];
		const post = (m: { n: number }) => posts.push(`seat#${m.n}`);
		const first = endEpisode(dir, "seat", 2_000, post);
		const second = endEpisode(dir, "seat", 2_000, post);
		expect(first).toEqual({ n: 1, episode: { startedAt: 1_000, lastSeen: 1_000 } });
		expect(second).toBeNull();
		expect(posts).toEqual(["seat#1"]);
	});

	row("a second class ending in the same episode gets its own marker and its own post", () => {
		const dir = tempDir("spend-pace-episode-");
		touchEpisode(dir, 1_000);
		const posts: string[] = [];
		const end = (cls: "seat" | "subagent", at: number) => endEpisode(dir, cls, at, ({ n }) => posts.push(`${cls}#${n}`));
		expect(end("seat", 2_000)).not.toBeNull();
		expect(end("subagent", 2_000)).not.toBeNull();
		expect(end("seat", 2_500)).toBeNull();
		expect(posts).toEqual(["seat#1", "subagent#1"]);
		expect(readdirSync(join(dir, "episode")).filter((f) => f.includes("ended")).sort()).toEqual(["1.ended-seat", "1.ended-subagent"]);
	});

	row("latestEpisode skips end markers: a marker with no episode file is no episode", () => {
		const dir = tempDir("spend-pace-episode-");
		mkdirSync(join(dir, "episode"), { recursive: true });
		writeFileSync(join(dir, "episode", "3.ended-seat"), "{}");
		expect(latestEpisode(dir)).toBeUndefined();
		touchEpisode(dir, 1_000);
		expect(latestEpisode(dir)).toEqual({ n: 1, episode: { startedAt: 1_000, lastSeen: 1_000 } });
	});
});

describe("S4 releaseSettledAt", () => {
	it("is the episode's lastSeen plus the spread plus the seat class's release delay", () => {
		const episode = { startedAt: 500, lastSeen: 1_000 };
		// Revert: omit the delay -> the sum is short of the seat class's 15 s.
		expect(CLASSES.seat.releaseDelayMs).toBeGreaterThan(0);
		expect(releaseSettledAt(episode)).toBe(1_000 + RELEASE_SPREAD_MS + CLASSES.seat.releaseDelayMs);
		expect(releaseSettledAt(episode)).toBeGreaterThan(1_000 + RELEASE_SPREAD_MS);
	});
});

describe("task lift: awaitAdmission passes the request's work order to the gate", () => {
	const BASE = Date.parse("2026-12-04T10:00:00Z");

	/** An armed pace held for owner requests: today's use is 6, the owner's day threshold. */
	function heldDir(): string {
		const dir = tempDir("spend-pace-task-hold-");
		const renewal = BASE + 10 * DAY;
		writeAnchor(dir, {
			at: BASE,
			rolling: { percent: 1, resetsAtMs: BASE + 4 * 3_600_000 },
			weekly: { percent: 10, resetsAtMs: BASE + 3 * DAY },
			monthly: { percent: OPEN + 6, resetsAtMs: renewal },
		});
		openDay(dir, dayKey(paceDayStart(BASE, renewal), renewal), () => ({ openPercent: OPEN, allowance: 4 }));
		return dir;
	}

	row("a held request goes under a task lift on its work order, and stays held for another or after the lift's until", async () => {
		const dir = heldDir();
		const clock = fakeIo(BASE);
		writeTaskLift(dir, "trial-a", { until: BASE + 3_600_000, ownerEvent: "$t", at: BASE });
		const pace = (now: number) => composePace(dir, now, storedAnchor(dir, now));
		const attempt = (wo: string, ticks: string[]) => {
			const ac = new AbortController();
			const run = awaitAdmission({
				cls: "owner",
				wo,
				signal: ac.signal,
				io: clock.io,
				pace,
				onTick: () => ticks.push("tick"),
				onClear: () => {},
			});
			return { run, abort: () => ac.abort() };
		};

		const matching: string[] = [];
		const go = attempt("trial-a", matching);
		expect(matching).toEqual([]);
		go.abort();
		expect(await go.run).toBe("admitted");

		const other: string[] = [];
		const held = attempt("trial-b", other);
		expect(other).toEqual(["tick"]);
		held.abort();
		expect(await held.run).toBe("aborted");

		// A reading older than ANCHOR_MAX_AGE_MS is unarmed and holds nothing, so the late step records a fresh one.
		clock.setNow(BASE + 3_600_000);
		const renewal = BASE + 10 * DAY;
		writeAnchor(dir, {
			at: clock.now(),
			rolling: { percent: 1, resetsAtMs: BASE + 4 * 3_600_000 },
			weekly: { percent: 10, resetsAtMs: BASE + 3 * DAY },
			monthly: { percent: OPEN + 6, resetsAtMs: renewal },
		});
		const expired: string[] = [];
		const late = attempt("trial-a", expired);
		expect(expired).toEqual(["tick"]);
		late.abort();
		expect(await late.run).toBe("aborted");
	});
});
