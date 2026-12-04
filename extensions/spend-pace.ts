/**
 * Spend pace, measure only (WO-rate-gate § Spend pace; plan S2). Records opencode-go
 * spend to the ledger and shows the pace in the status line. No hook waits on the
 * network, and no hook delays or refuses a request.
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
	ANCHOR_REFRESH_MS,
	type ClassName,
	composePace,
	Ledger,
	recordSpend,
	spendPaceDir,
	statusText,
	type UnarmedWhy,
	unarmedEpisode,
	utcDayStart,
} from "./lib/spend-pace/index.ts";
import { refreshGoAnchor } from "./lib/spend-pace/source.ts";

const OWNER_MAIL = /^\[owner, /;
const STATUS = "spend-pace";

export default function (pi: ExtensionAPI) {
	let sid = "";
	let seen = 0;
	let runActive = false;
	let cls: ClassName = "seat";
	let episode: UnarmedWhy | undefined;
	let failing: string | undefined;
	let live: ExtensionContext | undefined;
	let closed = false;
	let timer: ReturnType<typeof setInterval> | undefined;
	let ledgerDir: string | undefined;
	let ledger: Ledger | undefined;

	/** One Ledger per process: its tail reader keeps offsets across calls. */
	const ledgerAt = (dir: string): Ledger => {
		if (!ledger || ledgerDir !== dir) {
			ledger = new Ledger(dir);
			ledgerDir = dir;
		}
		return ledger;
	};

	const currentClass = (): ClassName => (subagentDepth() >= 1 ? "subagent" : cls);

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
		const led = ledgerAt(dir);
		const pace = composePace(dir, now, led, await refreshGoAnchor(dir, now, key));
		if (closed) return;
		ui.setStatus(STATUS, statusText(pace, led.sumBetween(utcDayStart(now), now)));
		const next = unarmedEpisode(episode, pace);
		episode = next.remember;
		if (next.notice) notify(ui, hasUI, next.notice, "warning");
		failing = undefined;
	}

	/**
	 * Start a refresh without waiting for it: pi awaits hook handlers before it goes
	 * idle. A failure is reported once per episode of the same failure.
	 */
	function kick(ctx: ExtensionContext): void {
		const { ui, hasUI } = ctx;
		refreshStatus(ctx).catch((err: unknown) => {
			if (closed) return;
			const text = `spend pace: ${err instanceof Error ? err.message : String(err)}`;
			if (text === failing) return;
			failing = text;
			notify(ui, hasUI, text, "error");
		});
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

	pi.on("cache_warming_decision", (_event, ctx) => {
		scanWarm(ctx);
		return undefined;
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
