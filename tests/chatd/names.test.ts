/**
 * `peerNameFor`: the one rule that names a session for chat (docs/design/chat.md § Names).
 * Pure: no chatd, no homeserver. One row per line of the table, one per error.
 */

import { describe, expect, it } from "bun:test";
import { isUnnamed } from "../../apps/chatd/finish.ts";
import { peerNameFor, slugName } from "../../apps/chatd/names.ts";

const SID = "8f3c2a10-1b2c-4d5e-8f90-0123456789ab";

function nameFor(a: { kind: "pi" | "claude" | "subagent"; sessionId?: string; sessionName?: string; env?: Record<string, string> }): string {
	return peerNameFor({ kind: a.kind, sessionId: a.sessionId ?? SID, sessionName: a.sessionName, env: a.env ?? {} });
}

describe("peerNameFor, the table", () => {
	it("an owner-started pi session is its session name, slugged", () => {
		expect(nameFor({ kind: "pi", sessionName: "delta" })).toBe("delta");
		expect(nameFor({ kind: "pi", sessionName: "Refactor auth" })).toBe("refactor-auth");
	});

	it("an unnamed owner-started pi session is pi-<session id>, the same on every call", () => {
		expect(nameFor({ kind: "pi" })).toBe(`pi-${SID}`);
		expect(nameFor({ kind: "pi" })).toBe(nameFor({ kind: "pi" }));
	});

	it("an owner-started Claude session is its session_title, slugged", () => {
		expect(nameFor({ kind: "claude", sessionName: "charlie" })).toBe("charlie");
		expect(nameFor({ kind: "claude", sessionName: "My Feature" })).toBe("my-feature");
	});

	it("an unnamed Claude session is claude-<session id>", () => {
		expect(nameFor({ kind: "claude" })).toBe(`claude-${SID}`);
	});

	it("a subagent is its PI_PEER_NAME, as given", () => {
		expect(nameFor({ kind: "subagent", env: { PI_PEER_NAME: "subagent-1" } })).toBe("subagent-1");
	});

	it("a scripted or RPC pi session is its PI_PEER_NAME, as given, over any session name", () => {
		expect(nameFor({ kind: "pi", sessionName: "other", env: { PI_PEER_NAME: "Lane_1" } })).toBe("Lane_1");
	});
});

describe("peerNameFor, the slug", () => {
	it("lowercases, turns each run of other characters into one -, and trims - at both ends", () => {
		expect(slugName("  Hello,  World!! ")).toBe("hello-world");
		expect(slugName("a.b_c-d")).toBe("a.b_c-d");
		expect(slugName("--x--")).toBe("x");
		expect(slugName("a / b")).toBe("a-b");
	});
});

describe("peerNameFor, the errors name their input", () => {
	it("a PI_PEER_NAME that is set but invalid, whatever else names the session", () => {
		expect(() => nameFor({ kind: "pi", sessionName: "triage", env: { PI_PEER_NAME: "not a name" } })).toThrow(/PI_PEER_NAME "not a name"/);
		expect(() => nameFor({ kind: "subagent", env: { PI_PEER_NAME: "-x" } })).toThrow(/PI_PEER_NAME "-x"/);
		expect(() => nameFor({ kind: "pi", env: { PI_PEER_NAME: "" } })).toThrow(/PI_PEER_NAME ""/);
	});

	it("a name that slugs to nothing", () => {
		expect(() => nameFor({ kind: "pi", sessionName: "!!!" })).toThrow(/pi session name "!!!" slugs to nothing/);
		expect(() => nameFor({ kind: "claude", sessionName: "  " })).toThrow(/Claude session_title "  " slugs to nothing/);
	});

	it("a name that is invalid after slugging", () => {
		expect(() => nameFor({ kind: "pi", sessionName: ".hidden" })).toThrow(/pi session name "\.hidden" slugs to "\.hidden": Invalid peer name/);
		const long = "x".repeat(65);
		expect(() => nameFor({ kind: "claude", sessionName: long })).toThrow(new RegExp(`Claude session_title "${long}" slugs to`));
	});

	it("a subagent with no PI_PEER_NAME", () => {
		expect(() => nameFor({ kind: "subagent" })).toThrow(/subagent needs PI_PEER_NAME/);
	});

	it("a session id that makes no peer name", () => {
		expect(() => nameFor({ kind: "pi", sessionId: "" })).toThrow(/pi session id ""/);
		expect(() => nameFor({ kind: "claude", sessionId: "a b" })).toThrow(/claude session id "a b"/);
	});

	it("a session id that is a valid name but not a session id shape, for pi and Claude", () => {
		expect(() => nameFor({ kind: "pi", sessionId: "bus-session" })).toThrow(/pi session id "bus-session" makes no peer name: it is not a session id/);
		expect(() => nameFor({ kind: "claude", sessionId: SID.toUpperCase() })).toThrow(/claude session id "8F3C2A10/);
	});
});

describe("an unnamed name is what isUnnamed recognises", () => {
	it("pi-<session id> and claude-<session id> are unnamed; a named session, and a non-session id after the prefix, are not", () => {
		expect(isUnnamed(nameFor({ kind: "pi" }))).toBe(true);
		expect(isUnnamed(nameFor({ kind: "claude" }))).toBe(true);
		expect(isUnnamed(nameFor({ kind: "pi", sessionName: "delta" }))).toBe(false);
		expect(isUnnamed("pi-bus-session")).toBe(false);
	});
});
