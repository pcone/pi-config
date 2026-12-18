/**
 * The spend recorder: writes each metered plan's spend to the ledger, and holds the class of
 * the run that a row and the gate both read. The gate is spend-pace.ts (docs/design/spend-pace.md).
 *
 * Recorded: for every provider a plan names, each assistant turn and each cache refresh (a
 * `usage` entry of kind cache_warm); for the fleet plan, each compaction that ran on the fleet
 * seat (pi.events, from compaction-model.ts); each branch summary that ran on the session's
 * metered model. A summary made by an extension is not recorded: its model is unknown here.
 *
 * Each row names its seat, role and work order (docs/design/spend-pace.md § Ledger). The class
 * of a request is the one `classOf` gives (spend-attribution.ts), set by its input and held for the run.
 */
import { warn } from "./safe-notify.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FLEET_COMPACTION_EVENT, FLEET_MODEL, FLEET_PROVIDER } from "./fleet-model.ts";
import { type Attribution, attributionOf, BadSessionName, classOf, UnstampedSubagent } from "./spend-attribution.ts";
import {
	type ClassName,
	BAD_NAME_SEAT,
	planForProvider,
	recordCap,
	type PlanName,
	recordSpend,
	spendPaceDir,
	UNSTAMPED_SEAT,
} from "./spend-pace/index.ts";

const OWNER_MAIL = /^\[owner, /;

export type SpendKind = "turn" | "cache_warm" | "compaction" | "branch_summary";

export interface Recorder {
	/** Record the cache-refresh usage entries appended since the last scan. */
	scanWarm(ctx: ExtensionContext): void;
	/** The class the run's input set: seat or owner, before the subagent rule. */
	inputClass(): ClassName;
	/** The class a request of this process is held and recorded under. */
	currentClass(): ClassName;
	/** The work order this process spends for: null when none, or when its seat does not resolve. */
	currentWo(): string | null;
}

/**
 * Register the recording hooks on `pi`. `report` receives each unresolvable seat's typed error
 * (UnstampedSubagent or BadSessionName) as its row is written; the caller decides how to show it.
 * The gate's hooks are the caller's.
 */
export function installRecorder(pi: ExtensionAPI, report: (err: Error) => void): Recorder {
	const fleetPlan = planForProvider(FLEET_PROVIDER);
	if (!fleetPlan) throw new Error(`spend pace: no metered plan names the fleet provider ${FLEET_PROVIDER}`);
	let sid = "";
	let seen = 0;
	let runActive = false;
	let cls: "seat" | "owner" = "seat";

	const inputClass = (): ClassName => cls;
	const currentClass = (): ClassName => classOf(process.env, cls);

	/** The gate's work order: the one the process's ledger rows carry (`attributionFor`). */
	const currentWo = (): string | null => attributionFor().attribution.wo;

	/**
	 * The row's attribution, and the error to report when the seat is unresolvable: such a row
	 * carries one of the two unattributed seats. Any other throw propagates.
	 */
	function attributionFor(): { attribution: Attribution; unattributed: Error | null } {
		try {
			return { attribution: attributionOf({ env: process.env, sessionName: pi.getSessionName(), sid, inputClass: cls }), unattributed: null };
		} catch (err) {
			const seat = err instanceof UnstampedSubagent ? UNSTAMPED_SEAT : err instanceof BadSessionName ? BAD_NAME_SEAT : undefined;
			if (seat === undefined || !(err instanceof Error)) throw err;
			return { attribution: { seat, role: currentClass(), wo: null }, unattributed: err };
		}
	}

	/** The row is written before the report, so a failing notice cannot drop the dollars. */
	function spend(kind: SpendKind, t: number, model: string, cost: number, planName: PlanName): void {
		const { attribution, unattributed } = attributionFor();
		recordSpend(spendPaceDir(), { t, sid, cls: currentClass(), model, cost, kind, plan: planName, ...attribution });
		if (unattributed) report(unattributed);
	}

	/** Record the cache-refresh usage entries appended since the last scan. */
	function scanWarm(ctx: ExtensionContext): void {
		const entries = ctx.sessionManager.getEntries();
		for (const e of entries.slice(seen)) {
			if (e.type !== "usage" || e.kind !== "cache_warm") continue;
			const plan = planForProvider(e.provider);
			if (!plan) continue;
			spend("cache_warm", Date.parse(e.timestamp), e.model, e.usage.cost.total, plan.name);
		}
		seen = entries.length;
	}

	pi.on("session_start", (_event, ctx) => {
		sid = ctx.sessionManager.getSessionId();
		seen = ctx.sessionManager.getEntries().length;
	});

	pi.on("input", (event, ctx) => {
		// pi's PromptOptions.source defaults to "interactive" for callers that omit it,
		// including print mode (`pi -p`); owner input is typed at a TUI or owner chat mail.
		// See docs/design/spend-pace.md § Classes and admission.
		const owner = (event.source === "interactive" && ctx.mode === "tui") || OWNER_MAIL.test(event.text);
		if (owner) cls = "owner";
		else if (!runActive) cls = "seat";
		return undefined;
	});

	pi.on("agent_start", () => {
		runActive = true;
	});

	pi.on("message_end", (event) => {
		const m = event.message;
		const plan = planForProvider(m.provider);
		if (m.role !== "assistant" || !plan) return;
		const now = Date.now();
		const error = m.errorMessage;
		if (m.stopReason === "error" && typeof error === "string" && plan.capErrors.some((pattern) => pattern.test(error))) {
			// The provider's refusal is the caller's error; a cap write must not replace it.
			try {
				recordCap(spendPaceDir(), plan.name, now);
			} catch (err) {
				warn(`spend pace: could not record a ${plan.name} cap: ${err instanceof Error ? err.message : String(err)}`, "error");
			}
		}
		spend("turn", now, m.model, m.usage.cost.total, plan.name);
	});

	// The emitter is compaction-model.ts, inside a compaction: a failure to record must not fail it.
	pi.events.on(FLEET_COMPACTION_EVENT, (data: unknown) => {
		const event = data as { sessionId: string; usage?: { cost: { total: number } } };
		if (event.sessionId !== sid || !event.usage) return;
		try {
			spend("compaction", Date.now(), FLEET_MODEL, event.usage.cost.total, fleetPlan.name);
		} catch (err) {
			warn(`spend pace: could not record a fleet compaction: ${err instanceof Error ? err.message : String(err)}`, "error");
		}
	});

	pi.on("session_tree", (event, ctx) => {
		const summary = event.summaryEntry;
		const plan = planForProvider(ctx.model?.provider);
		if (!summary?.usage || event.fromExtension || !plan) return;
		spend("branch_summary", Date.now(), ctx.model.id, summary.usage.cost.total, plan.name);
	});

	pi.on("agent_settled", (_event, ctx) => {
		runActive = false;
		cls = "seat";
		scanWarm(ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		scanWarm(ctx);
	});

	return { scanWarm, inputClass, currentClass, currentWo };
}
