/**
 * Waits that resolve on an event, never on a clock. The runner's per-test timeout bounds a hang. Every wait here is
 * agent-chat's own, imported so the two repos share one implementation (README: cross-suite duty for imports):
 *
 * - `EventBox`: items a callback adds, awaited by predicate.
 * - `until` with `dirWake`: a check on a directory's entry names (a tree removed, a report created).
 *   A check that reads a file's bytes may use it only where the wait does not need a second write to the
 *   file: bun drops a second write event on one file within about a millisecond (agent-chat
 *   `docs/investigations/dir-wakes.md`).
 *
 * The child's `close` wait is `untracked` (subagent-lifecycle.ts), because the running record is what proves the
 * wait subscribes before `close`.
 */
export { EventBox, dirWake, until } from "agent-chat/tests/helpers/waits.ts";
