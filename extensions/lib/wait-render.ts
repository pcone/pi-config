/**
 * How pending waits read to a model: the tool result lines, the checkpoint
 * outcome and the kickoff's wait section. Types only come from `waits.ts`, so
 * the two files form no import cycle; the continuation rule stays there.
 *
 * Design: docs/design/checkpoint-waits.md.
 */

import type { Continuation, Wait } from "./waits.ts";

type ItemWait = Wait & { scope: { kind: "item"; item: string } };

/** A lane wait stops the whole lane; the one predicate the continuation rule and the renderers share. */
export function isLaneWait(wait: Wait): boolean {
	return wait.scope.kind === "lane";
}

/** `kind — reason`, the shape every surface uses. */
export function waitLine(wait: Wait): string {
	return `${wait.kind} — ${wait.reason}`;
}

/** The labels of the items the pending item waits block, in order, each once. */
function blockedItems(waits: readonly Wait[]): string[] {
	return [...new Set(waits.flatMap((wait) => (wait.scope.kind === "item" ? [wait.scope.item] : [])))];
}

/**
 * The resolved outcome, as the checkpoint tool result states it. An item wait
 * does not stop the checkpoint, so a continuing outcome names the items it blocks.
 */
export function outcomeLabel(continuation: Continuation, waits: readonly Wait[]): string {
	const items = blockedItems(waits);
	const blocked = items.length > 0 ? `blocked items: ${items.join(", ")}` : "";
	switch (continuation.outcome) {
		case "explicit-continue":
			if (waits.some(isLaneWait)) return "continuing anyway (continue: true overrides the wait)";
			return blocked ? `continuing (continue: true; ${blocked})` : "continuing (continue: true)";
		case "explicit-stop":
			return "not continuing (continue: false)";
		case "wait-pending":
			return "not continuing";
		case "no-wait":
			return blocked ? `continuing (${blocked})` : "continuing";
	}
}

/**
 * `1 wait pending: peer — reply from bug-triage → not continuing`. A pending
 * item wait does not stop the checkpoint, so its outcome names the blocked items.
 */
export function describePending(waits: readonly Wait[], continuation: Continuation): string {
	const count = waits.length;
	const head = count === 0 ? "No wait pending" : count === 1 ? "1 wait pending" : `${count} waits pending`;
	const list = count === 0 ? "" : `: ${waits.map(waitLine).join("; ")}`;
	return `${head}${list} → ${outcomeLabel(continuation, waits)}`;
}

/** The `wait_for` tool result: every pending wait, with the ids that clear it. */
export function renderWaitList(waits: readonly Wait[]): string {
	if (waits.length === 0) {
		return "No waits pending. The next checkpoint continues unless you pass `continue: false`.";
	}
	const lines = [`${waits.length} wait${waits.length === 1 ? "" : "s"} pending:`];
	for (const wait of waits) {
		const since = wait.since === null ? "" : `, since ${new Date(wait.since).toISOString()}`;
		const scope = wait.scope.kind === "lane" ? "lane" : `item ${wait.scope.item}`;
		lines.push(`  - ${waitLine(wait)} (${wait.source}, ${scope}${since}) [id ${wait.id}]`);
	}
	lines.push(
		(waits.some(isLaneWait)
			? "Leaving `continue` unset stops the next checkpoint: a lane wait is pending. "
			: "Leaving `continue` unset continues: item waits block their items, not the lane. ") +
			`Clear a manual wait with wait_for({ clear: true${waits.some((w) => w.source === "manual") ? ', id: "<id>"' : ""} }); ` +
			"a derived wait clears when its source ends. An inbound message does not clear a manual wait; " +
			"a peer wait ends on a reply to the asking message, or on a DM from that peer sent after it.",
	);
	return lines.join("\n");
}

/**
 * The kickoff's wait section, which opens the prompt. A seat that restarted or
 * resumed with a wait still pending reads it before its own next steps.
 */
export function waitKickoff(waits: readonly Wait[]): string {
	if (waits.length === 0) return "";
	const lane = waits.filter(isLaneWait);
	const items = waits.filter((wait): wait is ItemWait => wait.scope.kind === "item");
	const lines: string[] = [];
	lane.forEach((wait, i) => lines.push(`${i === 0 ? "WAITING ON" : "ALSO WAITING ON"}: ${waitLine(wait)}`));
	for (const wait of items) lines.push(`BLOCKED ITEM ${wait.scope.item}: ${waitLine(wait)}`);
	const rules: string[] = [];
	if (lane.length > 0) rules.push("Start nothing else. Answer what arrives.");
	if (items.length > 0) {
		rules.push(
			"Start nothing that depends on a blocked item. " +
				"Take the next unblocked item from your seat file and queue.",
		);
	}
	rules.push("A manual wait clears only through wait_for({ clear: true }); a derived wait clears when its source ends.");
	lines.push(rules.join(" "));
	if (waits.some((wait) => wait.source === "manual")) {
		lines.push("If what you waited for has already happened, clear the wait with wait_for({ clear: true }) and carry on.");
	}
	return lines.join("\n");
}
