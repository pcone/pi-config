/**
 * Tests for the Kagi extension's Authorization header.
 *
 * Kagi's v1 API accepts only the `Bearer` scheme; anything else (including the
 * retired `Bot`) is answered with HTTP 400 `general.malformed_token`. These rows
 * pin the scheme and the key normalisation, so no live key or network is needed.
 *
 * Run with bun:
 *   cd ~/.pi/agent/extensions && bun test kagi-search.test.mjs
 */

import { describe, expect, test } from "bun:test";
import { authHeader } from "./kagi-search.ts";

describe("authHeader", () => {
	test("uses the Bearer scheme", () => {
		expect(authHeader("abc")).toBe("Bearer abc");
	});

	test("trims surrounding whitespace", () => {
		expect(authHeader("  abc\n")).toBe("Bearer abc");
		expect(authHeader("\tabc ")).toBe("Bearer abc");
	});

	test("throws on an empty key", () => {
		expect(() => authHeader("")).toThrow(/empty/);
		expect(() => authHeader("   \n")).toThrow(/empty/);
	});

	test("throws on an internal-whitespace key, naming the prefix rather than stripping it", () => {
		// A key stored with a scheme prefix is a broken config: repair it with
		// /kagi-key, never by silently trimming the scheme off.
		expect(() => authHeader("Bot abc")).toThrow(/whitespace/);
		expect(() => authHeader("Bearer abc")).toThrow(/whitespace/);
		expect(() => authHeader("ab\tc")).toThrow(/whitespace/);
	});

	test("the rejection message points at the fix without echoing the key", () => {
		let message = "";
		try {
			authHeader("Bot not-a-real-key");
		} catch (err) {
			message = err.message;
		}
		expect(message).toContain("/kagi-key");
		expect(message).not.toContain("not-a-real-key");
	});
});
