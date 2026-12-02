/**
 * A subagent's brief: its first user message, carried verbatim through its
 * compactions (WO-subagent-context-cap, invariants 1, 2 and 4).
 *
 * Shared by the threshold path (`compaction-model.ts`) and the checkpoint path
 * (`checkpoint.ts`), so both append the same section. The section is an
 * ours-verbatim section after the model's text or the machine block, never
 * summarised (`decisions/checkpoint/005`).
 */

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type NotifyLevel, safeNotify } from "./safe-notify.ts";

export const BRIEF_HEADING = "## Brief (first user message, verbatim)";

const SECTION_BREAK = "\n\n";

/** The text of the branch's first user message, byte for byte; undefined when there is none. */
export function firstUserText(entries: readonly SessionEntry[]): string | undefined {
	for (const entry of entries) {
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		const { content } = entry.message;
		return typeof content === "string"
			? content
			: content
					.filter((part) => part.type === "text")
					.map((part) => part.text)
					.join("\n");
	}
	return undefined;
}

/** True in a subagent session: the harness sets `PI_IS_SUBAGENT=1` on every spawn (rpc.ts). */
export function isSubagent(): boolean {
	return process.env.PI_IS_SUBAGENT === "1";
}

/**
 * Fail a subagent's compaction: `cancel` aborts it, where a throw would let pi's
 * default summariser run (runner.js `emit`). The notice carries the cause, since
 * pi reports a cancel as aborted with no message.
 */
export function failSubagentCompaction(
	ctx: { ui: { notify?(message: string, level?: NotifyLevel): void }; sessionManager: { getSessionId(): string } },
	cause: string,
): { cancel: true } {
	safeNotify(ctx, `${cause} — compaction failed for subagent ${ctx.sessionManager.getSessionId()}`, "error");
	return { cancel: true };
}

/** The section the brief is appended as. */
export function briefSection(brief: string): string {
	return `${BRIEF_HEADING}${SECTION_BREAK}${brief}`;
}

/** The summary with the brief section after it. */
export function withBrief(summary: string, brief: string): string {
	return `${summary}${SECTION_BREAK}${briefSection(brief)}`;
}

/** The summary before a brief section a previous compaction appended. The section runs to the end. */
export function withoutBriefSection(summary: string): string {
	const at = summary.indexOf(`${SECTION_BREAK}${BRIEF_HEADING}${SECTION_BREAK}`);
	return at < 0 ? summary : summary.slice(0, at);
}
