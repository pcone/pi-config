/**
 * Spend pace, measure only (WO-rate-gate § Spend pace; plan S2). Records each
 * opencode-go turn, compaction and cache refresh to the ledger, and shows the
 * pace in the status line. No hook delays or refuses a request.
 *
 * The class of a request is set by its input and held for the run:
 * subagent when PI_SUBAGENT_DEPTH is 1 or more, owner for typed input and
 * `[owner, ` mail, else seat.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FLEET_MODEL, FLEET_PROVIDER } from "./lib/fleet-model.ts";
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
	utcDayStart,
	type UnarmedWhy,
	unarmedEpisode,
} from "./lib/spend-pace/index.ts";
import { refreshGoAnchor } from "./lib/spend-pace/source.ts";

const OWNER_MAIL = /^\[owner, /;

export default function (pi: ExtensionAPI) {
	let sid = "";
	let seen = 0;
	let runActive = false;
	let cls: ClassName = "seat";
	let episode: UnarmedWhy | undefined;
	let live: ExtensionContext | undefined;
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

	/** Refresh the anchor if due, compose the pace, and show it. Measure only: nothing waits on it. */
	async function refreshStatus(ctx: ExtensionContext): Promise<void> {
		if (ctx.model?.provider !== GO_PROVIDER) return;
		live = ctx;
		const dir = spendPaceDir();
		const now = Date.now();
		const key = await ctx.modelRegistry.getApiKeyForProvider(GO_PROVIDER);
		const led = ledgerAt(dir);
		const pace = composePace(dir, now, led, await refreshGoAnchor(dir, now, key));
		ctx.ui.setStatus("spend-pace", statusText(pace, led.sumBetween(utcDayStart(now), now)));
		const next = unarmedEpisode(episode, pace);
		episode = next.remember;
		if (next.notice) {
			if (ctx.hasUI) ctx.ui.notify(next.notice, "warning");
			else console.warn(next.notice);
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

	pi.on("session_start", async (_event, ctx) => {
		live = ctx;
		sid = ctx.sessionManager.getSessionId();
		seen = ctx.sessionManager.getEntries().length;
		await refreshStatus(ctx);
		timer ??= setInterval(() => {
			if (live) void refreshStatus(live);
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

	pi.on("session_compact", (event) => {
		const usage = event.compactionEntry.usage;
		// Compaction runs on the fleet seat (compaction-model.ts), so its usage is opencode-go.
		if (!usage) return;
		recordSpend(spendPaceDir(), {
			t: Date.now(),
			sid,
			cls: currentClass(),
			model: FLEET_MODEL,
			cost: usage.cost.total,
			kind: "compaction",
		});
	});

	pi.on("cache_warming_decision", (_event, ctx) => {
		scanWarm(ctx);
		return undefined;
	});

	pi.on("agent_settled", async (_event, ctx) => {
		runActive = false;
		cls = "seat";
		scanWarm(ctx);
		await refreshStatus(ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		scanWarm(ctx);
		if (timer) clearInterval(timer);
		timer = undefined;
		live = undefined;
	});
}
