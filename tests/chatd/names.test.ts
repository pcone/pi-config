/**
 * `peerNameFor`: the one rule that names a session for chat (docs/design/chat.md § Names).
 * Pure: no chatd, no homeserver.
 */

import { describe, expect, it } from "bun:test";
import { hostname } from "node:os";
import { peerNameFor } from "../../apps/chatd/names.ts";

const SID = "8f3c2a10-1b2c-4d5e-8f90-0123456789ab";

function nameFor(a: { kind: "pi" | "claude" | "subagent"; sessionId: string; sessionName?: string; env?: Record<string, string> }): string {
	return peerNameFor({ kind: a.kind, sessionId: a.sessionId, sessionName: a.sessionName, env: a.env ?? {} });
}

describe("peerNameFor, characterization of the rules before the naming change", () => {
	it("a pi session: PI_PEER_NAME wins, trimmed", () => {
		expect(nameFor({ kind: "pi", sessionId: SID, sessionName: "other", env: { PI_PEER_NAME: " lane " } })).toBe("lane");
	});

	it("a pi session without PI_PEER_NAME: a name-shaped session name, trimmed", () => {
		expect(nameFor({ kind: "pi", sessionId: SID, sessionName: "  triage  " })).toBe("triage");
	});

	it("a pi session: an invalid PI_PEER_NAME falls through to the session name", () => {
		expect(nameFor({ kind: "pi", sessionId: SID, sessionName: "triage", env: { PI_PEER_NAME: "not a name" } })).toBe("triage");
	});

	it("a pi session whose name is not name-shaped, or has none, is <host>-<pid>", () => {
		const hostPid = `${hostname()}-${process.pid}`;
		expect(nameFor({ kind: "pi", sessionId: SID, sessionName: "Refactor auth" })).toBe(hostPid);
		expect(nameFor({ kind: "pi", sessionId: SID })).toBe(hostPid);
	});

	it("a subagent is its PI_PEER_NAME", () => {
		expect(nameFor({ kind: "subagent", sessionId: SID, env: { PI_PEER_NAME: "subagent-1" } })).toBe("subagent-1");
	});

	it("a Claude session is claude-<session id>", () => {
		expect(nameFor({ kind: "claude", sessionId: SID })).toBe(`claude-${SID}`);
	});
});
