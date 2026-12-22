/**
 * Waits that resolve on an event, never on a clock. The runner's per-test
 * timeout bounds a hang. `EventBox` is agent-chat's own class, imported so the
 * two repos share one implementation (README: cross-suite duty for imports).
 * Add `TextWatch` the same way when a stage needs it.
 */
import type { EventEmitter } from "node:events";

export { EventBox } from "agent-chat/tests/helpers/waits.ts";

/** The child's streams, as far as a drained-or-not check reads them. */
type Stdio = { destroyed?: boolean } | null | undefined;
type Child = Pick<EventEmitter, "once" | "off"> & {
	exitCode?: number | null;
	signalCode?: string | null;
	stdin?: Stdio;
	stdout?: Stdio;
	stderr?: Stdio;
};

/**
 * Whether `close` has fired or is about to: the child has exited and every
 * stream it was given is destroyed. A child that exited with a stream still
 * open has its `close` pending, so a caller waits for it.
 */
function alreadyClosed(proc: Child): boolean {
	const exited = (proc.exitCode ?? null) !== null || (proc.signalCode ?? null) !== null;
	return exited && [proc.stdin, proc.stdout, proc.stderr].every((s) => !s || s.destroyed === true);
}

/**
 * Resolves when `proc` emits `close`: its streams are drained and the extension's own `close` listener, registered
 * at spawn, has run first. Resolves at once for a child whose `close` has already passed (`alreadyClosed`), so a
 * caller's follow-up check runs instead of the wait hanging. A failed spawn emits `error`, then `close`, on node
 * and bun, so `close` alone is the event. A failed spawn leaves `exitCode` and `signalCode` null, so once its
 * `close` has passed this waits until the runner's timeout.
 */
export function closed(proc: Child): Promise<void> {
	if (alreadyClosed(proc)) return Promise.resolve();
	return new Promise((resolve) => proc.once("close", () => resolve()));
}
