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

/**
 * The brief for a compaction in this session, or undefined for a seat. Keyed on
 * the subagent harness's `PI_IS_SUBAGENT=1` (set on every spawn, rpc.ts). A
 * subagent with no user message is a broken state: throws, naming the session.
 */
export function subagentBrief(entries: readonly SessionEntry[], sessionId: string): string | undefined {
	if (process.env.PI_IS_SUBAGENT !== "1") return undefined;
	const brief = firstUserText(entries);
	if (brief === undefined) {
		throw new Error(`subagent session ${sessionId} has no user message to carry through compaction`);
	}
	return brief;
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
