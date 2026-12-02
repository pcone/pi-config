/**
 * No test env resolves the live chatd socket (gh #32). The preload points CHATD_SOCKET at a dead
 * path; a row that deletes it falls back to `$XDG_RUNTIME_DIR/chatd.sock`, so the preload points
 * XDG_RUNTIME_DIR into the meta root too.
 */
import { describe, expect, it } from "bun:test";
import { socketPath } from "agent-chat/apps/chatd/config.ts";
import { childEnv } from "./helpers/subagent-env.ts";

describe("chatd socket hermeticity", () => {
	it("a child env, with or without CHATD_SOCKET, resolves no socket under /run/user", () => {
		for (const env of [childEnv(), childEnv({ CHATD_SOCKET: undefined })]) {
			expect(socketPath(env).startsWith("/run/user/")).toBe(false);
		}
	});
});
