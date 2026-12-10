import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { setWarnSink, warn } from "../extensions/lib/safe-notify.ts";

describe("warn", () => {
	const realWarn = console.warn;
	const realError = console.error;
	const stdout: Array<[string, string]> = [];

	beforeEach(() => {
		stdout.length = 0;
		console.warn = (...a: unknown[]) => { stdout.push(["warn", a.join(" ")]); };
		console.error = (...a: unknown[]) => { stdout.push(["error", a.join(" ")]); };
	});
	afterEach(() => {
		console.warn = realWarn;
		console.error = realError;
		setWarnSink(undefined);
	});

	it("with a sink installed, hands text and level to it and writes no console line", () => {
		const seen: Array<[string, string]> = [];
		setWarnSink((text, level) => { seen.push([text, level]); });
		warn("kept in the notice", "error");
		warn("default level");
		expect(seen).toEqual([["kept in the notice", "error"], ["default level", "warning"]]);
		expect(stdout).toEqual([]);
	});

	it("with no sink, a warning goes to console.warn and an error to console.error", () => {
		warn("a warning");
		warn("an error", "error");
		expect(stdout).toEqual([["warn", "a warning"], ["error", "an error"]]);
	});
});
