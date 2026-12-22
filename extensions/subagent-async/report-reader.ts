/**
 * Reads the declared status of an implementer's completion report, for the
 * review-gate exemption (WO-2026-117). Only a stop qualifies; every other report
 * is `not-a-stop` and keeps the prior guard behaviour.
 *
 * A stop is one top-level `**status:**` field, after a top-level
 * `**Completion Report**` line, whose value is `partial` or `blocked`, optionally
 * followed by ` — <suffix>`. Fenced code is not top level. Fences and fields follow
 * CommonMark: a fence line and a field line may be indented up to three spaces.
 */

export type ImplementerStopReport =
	| { kind: "stop"; status: "partial" | "blocked" }
	| { kind: "not-a-stop" };

const NOT_A_STOP: ImplementerStopReport = { kind: "not-a-stop" };
const HEADING = "**Completion Report**";
const STATUS_PREFIX = "**status:**";
const STOP_VALUE = /^(partial|blocked)(?: — .+)?$/;
/** A fence opener: up to three spaces, then three or more backticks or tildes. */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
/** A closer uses the opener's character, at least its length, and nothing else on the line. */
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

export function readImplementerStopReport(text: string): ImplementerStopReport {
	let fence: { char: string; length: number } | undefined;
	let sawHeading = false;
	let headingBeforeStatus = false;
	const statuses: string[] = [];

	// CRLF and bare CR end a line too; one normalization here keeps every pattern LF-only.
	for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
		if (fence) {
			const close = FENCE_CLOSE.exec(raw);
			if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = undefined;
			continue;
		}
		const open = FENCE_OPEN.exec(raw);
		if (open) {
			fence = { char: open[1][0], length: open[1].length };
			continue;
		}
		const line = raw.replace(/^ {0,3}/, "").trimEnd();
		if (line === HEADING) sawHeading = true;
		if (line.startsWith(STATUS_PREFIX)) {
			if (statuses.length === 0) headingBeforeStatus = sawHeading;
			statuses.push(line.slice(STATUS_PREFIX.length).trim());
		}
	}

	if (statuses.length !== 1 || !headingBeforeStatus) return NOT_A_STOP;
	const match = STOP_VALUE.exec(statuses[0]);
	if (!match) return NOT_A_STOP;
	return { kind: "stop", status: match[1] as "partial" | "blocked" };
}
