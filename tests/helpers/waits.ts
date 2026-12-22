/**
 * Waits that resolve on an event, never on a clock. The runner's per-test
 * timeout bounds a hang. Shaped after agent-chat's `tests/helpers/waits.ts`:
 * add its `EventBox` and `TextWatch` here when a stage needs them, not before.
 */
import type { EventEmitter } from "node:events";

/** Resolves when `proc` emits `close`, or `error` (a failed spawn: no `close` follows). Listeners added after the extension's own run after it, in emit order. */
export function closed(proc: Pick<EventEmitter, "once" | "off">): Promise<void> {
	return new Promise((resolve) => {
		const done = (): void => {
			proc.off("close", done);
			proc.off("error", done);
			resolve();
		};
		proc.once("close", done);
		proc.once("error", done);
	});
}
