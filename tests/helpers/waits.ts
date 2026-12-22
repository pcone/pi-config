/**
 * Waits that resolve on an event, never on a clock. The runner's per-test timeout bounds a hang. `EventBox` is
 * agent-chat's own class, imported so the two repos share one implementation (README: cross-suite duty for
 * imports). Add `TextWatch` the same way when a stage needs it. The child's `close` wait is `untracked`
 * (subagent-lifecycle.ts), because the running record is what proves the wait subscribes before `close`.
 */
export { EventBox } from "agent-chat/tests/helpers/waits.ts";
