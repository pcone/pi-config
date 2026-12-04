/**
 * Compaction Model Extension
 *
 * Forces `/compact` and auto-compaction to use the fleet model at `:low`
 * effort (decision 022) while keeping every other aspect of compaction
 * identical to the default. Checkpoint compactions are not its business: it
 * yields on the `[CHECKPOINT]` marker so the summary `checkpoint.ts` composed is
 * the one stored (owner 2026-10-31, `decisions/checkpoint/005`).
 *
 * Why force the model: the active session model can be switched mid-session,
 * and compaction should always run on the cheap fleet seat rather than
 * whatever the user is currently driving.
 *
 * Why `:low`: compaction is summarization, not reasoning. The vendor effort
 * audit (decision 022) puts `low`=50 as the real discount tier — "modest
 * accuracy degradation" on a smooth curve — and without an explicit level
 * compaction silently rides the provider default (`high`). Resolution is
 * table-driven from extensions/lib/fleet-model.ts.
 *
 * If the model cannot be resolved or auth fails, falls through to pi's
 * default compaction behavior. A fleet call that fails is reported at `error`:
 * a silent failure is not a summary-ownership policy.
 */

import { compact } from "@earendil-works/pi-coding-agent";
import type { CompactionPreparation, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CHECKPOINT_MARKER } from "./lib/checkpoint-marker.ts";
import { FLEET_COMPACTION_EVENT, FLEET_MODEL, FLEET_MODEL_SPEC, FLEET_PROVIDER } from "./lib/fleet-model.ts";
import { safeNotify } from "./lib/safe-notify.ts";
import {
	failSubagentCompaction,
	firstUserText,
	isSubagent,
	withBrief,
	withoutBriefSection,
} from "./lib/subagent-brief.ts";

/**
 * pi 1.4.0's `ProviderHeaders` carries deletion markers (`null`) that pi strips
 * at its own call sites; this one is outside that filter.
 */
function withoutDeletedHeaders(
	headers: Record<string, string | null> | undefined,
): Record<string, string> | undefined {
	return headers
		? Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== null))
		: undefined;
}

/**
 * The preparation with the brief section a previous compaction appended removed
 * from `previousSummary`, so the summariser never sees it and the new summary
 * carries it once.
 */
function withoutPriorBrief(preparation: CompactionPreparation): CompactionPreparation {
	const previous = preparation.previousSummary;
	if (previous === undefined) return preparation;
	return { ...preparation, previousSummary: withoutBriefSection(previous) };
}

export default function (pi: ExtensionAPI) {
	pi.on("session_before_compact", async (event, ctx) => {
		const { preparation, customInstructions, signal } = event;

		// A checkpoint compaction's summary is the text checkpoint.ts composed
		// (owner 2026-10-31, decisions/checkpoint/005). Yield before resolving a
		// model, so ownership is this predicate and not a fleet call's outcome.
		if (customInstructions?.includes(CHECKPOINT_MARKER)) return;

		// A subagent's brief is its only task statement, so it is carried through
		// every compaction; a seat keeps pi's summary as the model wrote it.
		const subagent = isSubagent();
		const brief = subagent ? firstUserText(event.branchEntries) : undefined;
		if (subagent && brief === undefined) {
			return failSubagentCompaction(ctx, "no user message to carry through compaction");
		}

		// A subagent's compaction fails rather than fall back. A handler that returns
		// nothing hands the compaction to pi's default summariser, which drops the
		// brief. A throw does not stop it either: pi's runner records the throw and
		// goes on (runner.js `emit`). `cancel` is the one result that aborts it
		// (agent-session.js, the `result?.cancel` branch). Pi reports a cancel as
		// aborted with no message, so the cause goes to the user through the notice.
		const unrunnable = (cause: string, level: "warning" | "error", seatTail = "") => {
			if (!subagent) {
				safeNotify(ctx, `${cause}${seatTail}`, level);
				return undefined;
			}
			return failSubagentCompaction(ctx, cause);
		};

		const model = ctx.modelRegistry.find(FLEET_PROVIDER, FLEET_MODEL);
		if (!model) {
			return unrunnable(`Compaction model ${FLEET_MODEL_SPEC} not found`, "warning", " — using default compaction");
		}

		// Resolve auth for the compaction model
		const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
		if (!auth.ok) {
			return unrunnable(`Compaction auth failed: ${auth.error}`, "warning");
		}

		try {
			// `compact()` takes the resolved auth as positionals and has no slot for the
			// URL, which the provider api reads off the model, so wrap it the way pi's
			// own summarization path does (`dist/core/agent-session.js:264`).
			// Conditional, as there: an absent `baseUrl` must not overwrite the
			// registry's with `undefined`. The positionals' drift class is
			// `docs/investigations/pi-upgrade-2026-10.md` §4.
			const requestModel = auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;

			const result = await compact(
				brief === undefined ? preparation : withoutPriorBrief(preparation),
				requestModel,
				auth.apiKey,
				withoutDeletedHeaders(auth.headers),
				customInstructions,
				signal,
				"low", // decision 022 effort audit — summarization runs at the discount tier
				undefined, // streamFn: pi's own dispatch (`completeSimple`), as before
				auth.env,
			);

			// The fleet seat ran this summary, so its spend is opencode-go's. The spend-pace
			// ledger records it; a fallback to the session's model never emits this.
			pi.events.emit(FLEET_COMPACTION_EVENT, { sessionId: ctx.sessionManager.getSessionId(), usage: result.usage });

			return {
				compaction:
					brief === undefined
						? result
						: { ...result, summary: withBrief(result.summary, brief) },
			};
		} catch (error) {
			if (signal?.aborted) {
				// Silently swallow — user cancelled compaction
				return;
			}
			const message = error instanceof Error ? error.message : String(error);
			return unrunnable(`Compaction with ${FLEET_MODEL_SPEC} failed: ${message}`, "error");
		}
	});
}
