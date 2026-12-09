/**
 * The pi peer-name rule (extensions/lib/peer-name.ts). agent-chat's names.test.ts pins the
 * same rule through its own copy until that copy imports this module.
 */
import { describe, expect, it } from "bun:test";
import { NAME_RE, piPeerName, slugName, validatePeerName } from "../extensions/lib/peer-name.ts";

const SID = "0f1e2d3c-4b5a-4968-8777-665544332211";

describe("piPeerName", () => {
	it("PI_PEER_NAME wins over the session name, trimmed", () => {
		expect(piPeerName({ sessionId: SID, sessionName: "Other Name", env: { PI_PEER_NAME: "  given-one  " } })).toBe("given-one");
	});

	it("a session name slugs to a peer name", () => {
		expect(piPeerName({ sessionId: SID, sessionName: "My Session", env: {} })).toBe("my-session");
	});

	it("an unnamed session is pi-<session id>", () => {
		expect(piPeerName({ sessionId: SID, sessionName: undefined, env: {} })).toBe(`pi-${SID}`);
	});

	it("a session name that slugs to nothing throws, naming the input", () => {
		expect(() => piPeerName({ sessionId: SID, sessionName: "!!!", env: {} })).toThrow('"!!!" slugs to nothing');
	});

	it("a session name over 64 characters throws, naming the input", () => {
		const long = "a".repeat(65);
		expect(() => piPeerName({ sessionId: SID, sessionName: long, env: {} })).toThrow(JSON.stringify(long));
	});

	it("an invalid PI_PEER_NAME throws, naming it", () => {
		expect(() => piPeerName({ sessionId: SID, sessionName: undefined, env: { PI_PEER_NAME: "-bad" } })).toThrow('"-bad"');
	});

	it("an unnamed session with a non-session id throws, naming it", () => {
		expect(() => piPeerName({ sessionId: "not-an-id", sessionName: undefined, env: {} })).toThrow('"not-an-id"');
	});
});

describe("slugName and validatePeerName", () => {
	it("slugName lowercases, collapses runs outside [a-z0-9._-] to one dash, and trims dashes", () => {
		expect(slugName("  Hello,  World!! ")).toBe("hello-world");
	});

	it("validatePeerName trims and accepts 64 characters, rejects 65", () => {
		expect(validatePeerName(` ${"a".repeat(64)} `)).toBe("a".repeat(64));
		expect(() => validatePeerName("a".repeat(65))).toThrow("Invalid peer name");
		expect(NAME_RE.test("a".repeat(65))).toBe(false);
	});
});
