/**
 * One request over chatd's unix socket. The pass has no chat session, so it uses
 * only chatd's attach-only verbs; every other verb needs a registration.
 */

import { connect } from "node:net";
import { socketPath } from "agent-chat/apps/chatd/config.ts";

/** The path chatd itself resolves, imported rather than copied. */
export function chatdSocketPath(env: NodeJS.ProcessEnv = process.env): string {
	return socketPath(env);
}

/** One line out, one line back; an error names the verb and the socket. */
export async function chatdRequest(socket: string, req: Record<string, unknown> & { verb: string }, timeoutMs = 5_000): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const conn = connect(socket);
		let text = "";
		let done = false;
		const finish = (err?: Error, value?: unknown): void => {
			if (done) return;
			done = true;
			conn.destroy();
			if (err) reject(err);
			else resolve(value);
		};
		const fail = (detail: string): void => finish(new Error(`chatd ${req.verb} on ${socket}: ${detail}`));
		conn.setTimeout(timeoutMs, () => fail("timed out"));
		conn.on("error", (err) => fail(err.message));
		conn.on("connect", () => conn.write(`${JSON.stringify({ id: 1, ...req })}\n`));
		conn.on("data", (chunk) => {
			text += chunk.toString();
			const end = text.indexOf("\n");
			if (end < 0) return;
			let reply: { ok?: unknown; result?: unknown; error?: unknown };
			try {
				reply = JSON.parse(text.slice(0, end));
			} catch (e) {
				fail(`bad reply: ${(e as Error).message}`);
				return;
			}
			if (reply.ok === true) finish(undefined, reply.result);
			else if (reply.ok === false) fail(String(reply.error ?? "no error given"));
			else fail("reply has no ok field");
		});
		conn.on("end", () => fail("closed without a reply"));
	});
}
