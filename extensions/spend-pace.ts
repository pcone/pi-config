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
 * The class of a request is the recorder's (spend-recorder.ts, docs/design/spend-pace.md § Classes).
 */
import { warn } from "./lib/safe-notify.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ExtensionUI = ExtensionContext["ui"];
import { GO_PROVIDER } from "./lib/quota.ts";
import { installRecorder } from "./lib/spend-recorder.ts";
import {
	abortableSleep,
	anchorIsStale,
	ANCHOR_REFRESH_MS,
	awaitAdmission,
	composePace,
	endEpisode,
	gateFor,
	type HoldIo,
	holdEndNotice,
	holdNotice,
	holdText,
	type Pace,
	postNotice,
	SPEND_PACE_LABEL,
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

/** @internal Test seam: a row sets a `HoldIo` here to drive the clock and the waits. */
export const HOLD_IO_KEY = "__pi_spend_pace_hold_io_v1__";
const REAL_IO: HoldIo = { now: () => Date.now(), sleep: abortableSleep, random: Math.random };
const holdIo = (): HoldIo => ((globalThis as Record<string, unknown>)[HOLD_IO_KEY] as HoldIo | undefined) ?? REAL_IO;

/** @internal Test seam: a row sets a `gateFor` here to observe the class the gate is asked about. */
export const GATE_KEY = "__pi_spend_pace_gate_v1__";
const gateOf = (): typeof gateFor => ((globalThis as Record<string, unknown>)[GATE_KEY] as typeof gateFor | undefined) ?? gateFor;

type FaultSource = "refresh" | "gate" | "attribution";

/** The notice's own label. The lib's messages spell the same words (`spend pace: …`). */
const NOTICE_PREFIX = "spend pace";

/**
 * The spellings a message may already carry: the CLI's hyphenated label (the
 * `$SPEND_PACE_DIR` override's, {@link SPEND_PACE_LABEL}) and the lib's own label
 * (`spend pace: …`, from the anchor, the day file, the ledger, the pace and the notices).
 */
const PROGRAM_PREFIXES = [`${SPEND_PACE_LABEL}: `, `${NOTICE_PREFIX}: `] as const;

/**
 * The notice names the program once: a message that already carries either spelling has
 * that prefix dropped, so {@link NOTICE_PREFIX} is the only label in the notice. A message
 * that carries neither is shown as it is.
 */
function noticeDetail(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err);
	for (const prefix of PROGRAM_PREFIXES) if (message.startsWith(prefix)) return message.slice(prefix.length);
	return message;
}

/**
 * A fault is reported once per run of the same message. The refresh and the gate can fail
 * on the same cause: while either still fails, the run goes on and neither repeats it.
 */
function onceReporter(notify: (ui: ExtensionUI | undefined, hasUI: boolean, text: string, level: "warning" | "error") => void) {
	let last: string | undefined;
	const failing = new Set<FaultSource>();
	return {
		report(source: FaultSource, ui: ExtensionUI | undefined, hasUI: boolean, err: unknown): void {
			failing.add(source);
			const text = `${NOTICE_PREFIX}: ${noticeDetail(err)}`;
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
	const faults = onceReporter(notify);
	const attribution = onceReporter(notify);
	const recorder = installRecorder(pi, (err) => attribution.report("attribution", live?.ui, live?.hasUI === true, err));
	let episode: UnarmedWhy | undefined;
	/** Requests of this process waiting in the hold; the hold status clears when the last one ends. */
	let held = 0;
	let live: ExtensionContext | undefined;
	let closed = false;
	let timer: ReturnType<typeof setInterval> | undefined;

	/** Show a notice on the UI captured when its refresh started: a ctx is stale once its session is replaced. */
	function notify(ui: ExtensionUI | undefined, hasUI: boolean, text: string, level: "warning" | "error"): void {
		if (hasUI && ui) ui.notify(text, level);
		else warn(text);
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
		const now = holdIo().now();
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
		const cls = recorder.currentClass();
		let holding = false;
		try {
			await awaitAdmission({
				cls,
				wo: recorder.currentWo(),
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
				onClear: (now) => {
					endEpisode(dir, cls, now, ({ n, episode }) => {
						postNotice(pi.events, holdEndNotice(cls, n, episode)).catch((err: unknown) => faults.report("gate", ui, hasUI, err));
					});
				},
			});
		} finally {
			if (holding) {
				held -= 1;
				if (held === 0) ui.setStatus(HOLD_STATUS_KEY, undefined);
			}
		}
	}

	pi.on("session_start", (_event, ctx) => {
		live = ctx;
		kick(ctx);
		timer ??= setInterval(() => {
			if (live) kick(live);
		}, ANCHOR_REFRESH_MS);
		timer.unref?.();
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
		recorder.scanWarm(ctx);
		if (ctx.model?.provider !== GO_PROVIDER) return undefined;
		try {
			const dir = spendPaceDir();
			const now = holdIo().now();
			const gate = gateOf()(composePace(dir, now, storedAnchor(dir, now)), recorder.currentClass(), recorder.currentWo(), now);
			return gate.held ? { action: "stop" as const } : undefined;
		} catch (err) {
			faults.report("gate", ctx.ui, ctx.hasUI, err);
			return undefined;
		}
	});

	pi.on("agent_settled", (_event, ctx) => {
		kick(ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		closed = true;
		if (timer) clearInterval(timer);
		timer = undefined;
		live = undefined;
	});
}
