/**
 * Spend pace (WO-rate-gate § Spend pace; docs/design/spend-pace.md). Records opencode-go
 * spend to the ledger, shows the pace in the status line, and holds opencode-go
 * requests that pass the pace (`before_provider_request`). No hook waits on the
 * network: the gate reads the stored anchor, and a refresh runs beside it.
 *
 * Recorded: each opencode-go assistant turn; each cache refresh (a `usage` entry of
 * kind cache_warm); each compaction that ran on the fleet seat (pi.events, from
 * compaction-model.ts); each branch summary that ran on the session's opencode-go
 * model. A summary made by an extension is not recorded: its model is unknown here.
 *
 * The class of a request is set by its input and held for the run: subagent when
 * PI_SUBAGENT_DEPTH is 1 or more, owner for typed input and `[owner, ` mail, else seat.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ExtensionUI = ExtensionContext["ui"];
import { FLEET_COMPACTION_EVENT, FLEET_MODEL } from "./lib/fleet-model.ts";
import { GO_PROVIDER } from "./lib/quota.ts";
import { subagentDepth } from "./lib/subagent-depth.ts";
import {
	abortableSleep,
	anchorIsStale,
	ANCHOR_REFRESH_MS,
	awaitAdmission,
	type ClassName,
	composePace,
	gateFor,
	type HoldIo,
	holdNotice,
	holdText,
	type Pace,
	postNotice,
	recordSpend,
	spendPaceDir,
	HOLD_STATUS_KEY,
	STATUS_KEY as STATUS,
	spendPaceBin,
	statusText,
	storedAnchor,
	touchEpisode,
	type UnarmedWhy,
	unarmedEpisode,
} from "./lib/spend-pace/index.ts";
import { refreshGoAnchor } from "./lib/spend-pace/source.ts";

const OWNER_MAIL = /^\[owner, /;

/** @internal Test seam: a row sets a `HoldIo` here to drive the clock and the waits. */
export const HOLD_IO_KEY = "__pi_spend_pace_hold_io_v1__";
const REAL_IO: HoldIo = { now: () => Date.now(), sleep: abortableSleep, random: Math.random };
const holdIo = (): HoldIo => ((globalThis as Record<string, unknown>)[HOLD_IO_KEY] as HoldIo | undefined) ?? REAL_IO;

type FaultSource = "refresh" | "gate";

/**
 * A fault is reported once per run of the same message. The refresh and the gate can fail
 * on the same cause: while either still fails, the run goes on and neither repeats it.
 */
function onceReporter(notify: (ui: ExtensionUI, hasUI: boolean, text: string, level: "warning" | "error") => void) {
	let last: string | undefined;
	const failing = new Set<FaultSource>();
	return {
		report(source: FaultSource, ui: ExtensionUI, hasUI: boolean, err: unknown): void {
			failing.add(source);
			const text = `spend pace: ${err instanceof Error ? err.message : String(err)}`;
			if (text === last) return;
			last = text;
			notify(ui, hasUI, text, "error");
		},
		clear(source: FaultSource): void {
			failing.delete(source);
			if (failing.size === 0) last = undefined;
		},
	};
}

export default function (pi: ExtensionAPI) {
	let sid = "";
	let seen = 0;
	let runActive = false;
	let cls: ClassName = "seat";
	let episode: UnarmedWhy | undefined;
	/** Requests of this process waiting in the hold; the hold status clears when the last one ends. */
	let held = 0;
	let live: ExtensionContext | undefined;
	let closed = false;
	let timer: ReturnType<typeof setInterval> | undefined;

	const currentClass = (): ClassName => (subagentDepth() >= 1 ? "subagent" : cls);

	const faults = onceReporter(notify);

	/** Show a notice on the UI captured when its refresh started: a ctx is stale once its session is replaced. */
	function notify(ui: ExtensionUI, hasUI: boolean, text: string, level: "warning" | "error"): void {
		if (hasUI) ui.notify(text, level);
		else console.warn(text);
	}

	/**
	 * Refresh the anchor if due, compose the pace and show it. Off Go, clear the status.
	 * The ctx is read before the first await; a refresh that finishes after shutdown
	 * has nothing to show.
	 */
	async function refreshStatus(ctx: ExtensionContext): Promise<void> {
		live = ctx;
		const { ui, hasUI } = ctx;
		if (ctx.model?.provider !== GO_PROVIDER) {
			ui.setStatus(STATUS, undefined);
			episode = undefined;
			return;
		}
		const dir = spendPaceDir();
		const now = Date.now();
		const key = await ctx.modelRegistry.getApiKeyForProvider(GO_PROVIDER);
		if (closed) return;
		const pace = composePace(dir, now, await refreshGoAnchor(dir, now, key));
		if (closed) return;
		ui.setStatus(STATUS, statusText(pace));
		const next = unarmedEpisode(episode, pace);
		episode = next.remember;
		if (next.notice) notify(ui, hasUI, next.notice, "warning");
		faults.clear("refresh");
	}

	/**
	 * Start a refresh without waiting for it: pi awaits hook handlers before it goes
	 * idle. A failure is reported once per episode of the same failure.
	 */
	function kick(ctx: ExtensionContext): void {
		const { ui, hasUI } = ctx;
		refreshStatus(ctx).catch((err: unknown) => {
			if (!closed) faults.report("refresh", ui, hasUI, err);
		});
	}

	/**
	 * The pace from the stored anchor, with no network. A missing or stale anchor starts a
	 * refresh beside the read; the answer here is the one the stored anchor gives.
	 */
	function currentPace(ctx: ExtensionContext, dir: string, now: number): Pace {
		const read = storedAnchor(dir, now);
		if (!read.armed || anchorIsStale(read.anchor, now)) kick(ctx);
		return composePace(dir, now, read);
	}

	/** Wait in the hold while this process's class is held; show it, and post one notice per episode. */
	async function hold(ctx: ExtensionContext): Promise<void> {
		const { ui, hasUI } = ctx;
		const dir = spendPaceDir();
		let holding = false;
		try {
			await awaitAdmission({
				cls: currentClass(),
				signal: ctx.signal,
				io: holdIo(),
				pace: (now) => currentPace(ctx, dir, now),
				onTick: (tick) => {
					if (!holding) {
						holding = true;
						held += 1;
					}
					ui.setStatus(HOLD_STATUS_KEY, holdText(tick, spendPaceBin()));
					if (touchEpisode(dir, tick.now)) postNotice(pi.events, holdNotice(tick, spendPaceBin())).catch((err: unknown) => faults.report("gate", ui, hasUI, err));
				},
			});
		} finally {
			if (holding) {
				held -= 1;
				if (held === 0) ui.setStatus(HOLD_STATUS_KEY, undefined);
			}
		}
	}

	/** Record the cache-refresh usage entries appended since the last scan. */
	function scanWarm(ctx: ExtensionContext): void {
		const entries = ctx.sessionManager.getEntries();
		const dir = spendPaceDir();
		for (const e of entries.slice(seen)) {
			if (e.type === "usage" && e.kind === "cache_warm" && e.provider === GO_PROVIDER) {
				recordSpend(dir, {
					t: Date.parse(e.timestamp),
					sid,
					cls: currentClass(),
					model: e.model,
					cost: e.usage.cost.total,
					kind: "cache_warm",
				});
			}
		}
		seen = entries.length;
	}

	pi.on("session_start", (_event, ctx) => {
		live = ctx;
		sid = ctx.sessionManager.getSessionId();
		seen = ctx.sessionManager.getEntries().length;
		kick(ctx);
		timer ??= setInterval(() => {
			if (live) kick(live);
		}, ANCHOR_REFRESH_MS);
		timer.unref?.();
	});

	pi.on("input", (event) => {
		const owner = event.source === "interactive" || OWNER_MAIL.test(event.text);
		if (owner) cls = "owner";
		else if (!runActive) cls = "seat";
		return undefined;
	});

	pi.on("agent_start", () => {
		runActive = true;
	});

	pi.on("message_end", (event) => {
		const m = event.message;
		if (m.role !== "assistant" || m.provider !== GO_PROVIDER) return;
		recordSpend(spendPaceDir(), {
			t: Date.now(),
			sid,
			cls: currentClass(),
			model: m.model,
			cost: m.usage.cost.total,
			kind: "turn",
		});
	});

	// The emitter is compaction-model.ts, inside a compaction: a failure to record must not fail it.
	pi.events.on(FLEET_COMPACTION_EVENT, (data: unknown) => {
		const event = data as { sessionId: string; usage?: { cost: { total: number } } };
		if (event.sessionId !== sid || !event.usage) return;
		const usage = event.usage;
		try {
			recordSpend(spendPaceDir(), {
				t: Date.now(),
				sid,
				cls: currentClass(),
				model: FLEET_MODEL,
				cost: usage.cost.total,
				kind: "compaction",
			});
		} catch (err) {
			console.error(`spend pace: could not record a fleet compaction: ${err instanceof Error ? err.message : String(err)}`);
		}
	});

	pi.on("session_tree", (event, ctx) => {
		const summary = event.summaryEntry;
		if (!summary?.usage || event.fromExtension || ctx.model?.provider !== GO_PROVIDER) return;
		recordSpend(spendPaceDir(), {
			t: Date.now(),
			sid,
			cls: currentClass(),
			model: ctx.model.id,
			cost: summary.usage.cost.total,
			kind: "branch_summary",
		});
	});

	// Held in the hold, a request waits and fails nothing; a fault in the gate admits it and says so once.
	pi.on("before_provider_request", async (_event, ctx) => {
		if (ctx.model?.provider !== GO_PROVIDER) return undefined;
		try {
			await hold(ctx);
			faults.clear("gate");
		} catch (err) {
			faults.report("gate", ctx.ui, ctx.hasUI, err);
		}
		return undefined;
	});

	// A warm refresh is a request nobody asked for: it stops while this process's class is held.
	pi.on("cache_warming_decision", (_event, ctx) => {
		scanWarm(ctx);
		if (ctx.model?.provider !== GO_PROVIDER) return undefined;
		try {
			const dir = spendPaceDir();
			const now = holdIo().now();
			const gate = gateFor(composePace(dir, now, storedAnchor(dir, now)), currentClass(), now);
			return gate.held ? { action: "stop" as const } : undefined;
		} catch (err) {
			faults.report("gate", ctx.ui, ctx.hasUI, err);
			return undefined;
		}
	});

	pi.on("agent_settled", (_event, ctx) => {
		runActive = false;
		cls = "seat";
		scanWarm(ctx);
		kick(ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		scanWarm(ctx);
		closed = true;
		if (timer) clearInterval(timer);
		timer = undefined;
		live = undefined;
	});
}
