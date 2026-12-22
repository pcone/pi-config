/**
 * Reads the declared status of an implementer's completion report, for the
 * review-gate exemption (WO-2026-117). Only a stop qualifies; every other report
 * is `not-a-stop` and keeps the prior guard behaviour.
 *
 * A stop is one top-level `**status:**` field, after a top-level
 * `**Completion Report**` line, whose value is `partial` or `blocked`, optionally
 * followed by ` — <suffix>`. Lines inside a fenced block or a blockquote are not
 * top level.
 */

export type ImplementerStopReport =
	| { kind: "stop"; status: "partial" | "blocked" }
	| { kind: "not-a-stop" };

const NOT_A_STOP: ImplementerStopReport = { kind: "not-a-stop" };
const HEADING = "**Completion Report**";
const STATUS_PREFIX = "**status:**";
const STOP_VALUE = /^(partial|blocked)(?: — .+)?$/;

export function readImplementerStopReport(text: string): ImplementerStopReport {
	let inFence = false;
	let sawHeading = false;
	const statuses: string[] = [];
	let headingBeforeStatus = false;

	for (const line of text.split("\n")) {
		if (/^(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence || line.startsWith(">")) continue;
		const trimmed = line.trimEnd();
		if (trimmed === HEADING) sawHeading = true;
		if (trimmed.startsWith(STATUS_PREFIX)) {
			if (statuses.length === 0) headingBeforeStatus = sawHeading;
			statuses.push(trimmed.slice(STATUS_PREFIX.length).trim());
		}
	}

	if (statuses.length !== 1 || !headingBeforeStatus) return NOT_A_STOP;
	const match = STOP_VALUE.exec(statuses[0]);
	if (!match) return NOT_A_STOP;
	return { kind: "stop", status: match[1] as "partial" | "blocked" };
}
