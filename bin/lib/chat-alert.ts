/**
 * `bun bin/lib/chat-alert.ts <owner | peer | #room>`: post stdin as `@pi-system` through chatd's
 * sessionless `alert` verb (agent-chat docs/design/chat.md § `@pi-system`). A timer's sender:
 * it has no chat session (pi-config docs/reviews/tooling.md TL1).
 */
import { chatdRequest, chatdSocketPath } from "../../extensions/lib/chatd-socket.ts";

const to = process.argv[2];
if (!to) throw new Error("chat-alert: usage: chat-alert.ts <owner | peer | #room> (text on stdin)");
const text = (await Bun.stdin.text()).trimEnd();
if (!text) throw new Error("chat-alert: empty text on stdin");
// `owner` names the owner as `chat send owner` does; the verb DMs him when `to` is absent.
await chatdRequest(chatdSocketPath(), to === "owner" ? { verb: "alert", text } : { verb: "alert", to, text });
