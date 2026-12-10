/**
 * Quota warnings under a TUI go to a notice, not stderr: a raw write lands in
 * the editor area and stays there (seen 2026-12-10 in a seat's editor, where
 * bin/reload-pi-seats read it as a draft).
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import footer from "../extensions/footer-session-id.ts";
import { resetQuotaWarnings, warnOnce } from "../extensions/lib/quota.ts";
import { setWarnSink } from "../extensions/lib/safe-notify.ts";

type Factory = (tui: unknown, theme: unknown, data: unknown) => { dispose?: () => void };

function install(notices: Array<[string, string | undefined]>): { dispose: () => void } {
	let start: ((e: unknown, ctx: unknown) => Promise<void>) | undefined;
	footer({ on: (name: string, h: typeof start) => { if (name === "session_start") start = h; } } as never);
	let factory: Factory | undefined;
	const ctx = {
		hasUI: true,
		ui: {
			setFooter: (f: Factory) => { factory = f; },
			notify: (m: string, l?: string) => { notices.push([m, l]); },
		},
	};
	void start!({}, ctx);
	const inst = factory!({ requestRender() {} }, {}, { onBranchChange: () => () => {} });
	return { dispose: () => inst.dispose?.() };
}

describe("quota warning sink", () => {
	const realWarn = console.warn;
	const stderr: string[] = [];
	beforeEach(() => {
		process.env.PI_IS_SUBAGENT = "1"; // no quota polling in the harness
		resetQuotaWarnings();
		stderr.length = 0;
		console.warn = (...a: unknown[]) => { stderr.push(a.join(" ")); };
	});
	afterEach(() => {
		console.warn = realWarn;
		setWarnSink(undefined);
		delete process.env.PI_IS_SUBAGENT;
	});

	it("an installed footer turns a warning into a notice, and stderr stays empty", () => {
		const notices: Array<[string, string | undefined]> = [];
		const f = install(notices);
		warnOnce("opencode-go", "fetch error: This operation was aborted");
		expect(notices).toEqual([["[footer-session-id] opencode-go quota: fetch error: This operation was aborted", "warning"]]);
		expect(stderr).toEqual([]);
		f.dispose();
	});

	it("after the footer is disposed, a warning goes to stderr again", () => {
		const notices: Array<[string, string | undefined]> = [];
		install(notices).dispose();
		warnOnce("kimi-coding", "fetch failed: HTTP 403");
		expect(notices).toEqual([]);
		expect(stderr).toEqual(["[footer-session-id] kimi-coding quota: fetch failed: HTTP 403"]);
	});
});
