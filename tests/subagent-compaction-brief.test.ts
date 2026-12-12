/**
 * A subagent's brief survives compaction (WO-subagent-context-cap).
 *
 * The real `compaction-model.ts` handler is driven directly, with `compact()`
 * mocked at its module seam, so no row reaches a model provider. The seat and
 * checkpoint rows pin what must not change.
 *
 * Run: env -u LIVE_MODEL_TESTS bun test tests/subagent-compaction-brief.test.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import { CHECKPOINT_MARKER } from "../extensions/lib/checkpoint-marker.ts";
import { BRIEF_HEADING } from "../extensions/lib/subagent-brief.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

// ---------------------------------------------------------------------------
// The fleet seam
// ---------------------------------------------------------------------------

interface CompactCall {
	preparation: any;
	customInstructions: string | undefined;
}

const compactCalls: CompactCall[] = [];

/** When set, the fleet `compact()` throws it (the fleet call failed). */
let compactFailure: Error | undefined;

/**
 * The summariser stand-in. It echoes its `previousSummary` input, as a model
 * that updates a summary does, so a brief left in that input shows up twice.
 */
await mock.module("@earendil-works/pi-coding-agent", () => ({
	...piCodingAgent,
	compact: async (
		preparation: any,
		_model: unknown,
		_apiKey: unknown,
		_headers: unknown,
		customInstructions: string | undefined,
	) => {
		compactCalls.push({ preparation, customInstructions });
		if (compactFailure) throw compactFailure;
		const echoed = preparation.previousSummary ?? "";
		return {
			summary: `${echoed}MODEL SUMMARY ${compactCalls.length}`,
			firstKeptEntryId: preparation.firstKeptEntryId,
			tokensBefore: preparation.tokensBefore,
			details: {},
			usage: { inputTokens: 1, outputTokens: 1 },
		};
	},
}));

const { default: compactionModelExtension } = await import("../extensions/compaction-model.ts");

afterAll(() => {
	mock.restore();
});

// ---------------------------------------------------------------------------
// Handler capture
// ---------------------------------------------------------------------------

type Handler = (event: any, ctx: any) => unknown;

const handlers = new Map<string, Handler>();
compactionModelExtension({
	on: (event: string, handler: Handler) => handlers.set(event, handler),
	events: { emit: () => {} },
} as any);
const beforeCompact = handlers.get("session_before_compact");
if (!beforeCompact) throw new Error("compaction-model.ts registered no session_before_compact");

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MODEL = { provider: "opencode-go", id: "deepseek-v4.1-flash", contextWindow: 1_000_000 };

interface CtxOptions {
	modelFound?: boolean;
	auth?: { ok: false; error: string };
}

function ctx(sessionId: string, opts: CtxOptions = {}) {
	const notifications: Array<{ message: string; level: string }> = [];
	return {
		cwd: "/tmp",
		notifications,
		ui: { notify: (message: string, level: string) => notifications.push({ message, level }) },
		sessionManager: { getSessionId: () => sessionId },
		modelRegistry: {
			find: () => (opts.modelFound === false ? undefined : MODEL),
			getApiKeyAndHeaders: async () =>
				opts.auth ?? { ok: true, apiKey: "key", headers: {}, env: {} },
		},
	};
}

function userEntry(id: string, content: unknown) {
	return { type: "message", id, parentId: null, message: { role: "user", content, timestamp: 1 } };
}

function assistantEntry(id: string) {
	return {
		type: "message",
		id,
		parentId: null,
		message: { role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: 2 },
	};
}

function preparation(previousSummary?: string) {
	return {
		firstKeptEntryId: "entry-42",
		tokensBefore: 1234,
		messagesToSummarize: [],
		turnPrefixMessages: [],
		isSplitTurn: false,
		fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
		...(previousSummary === undefined ? {} : { previousSummary }),
	};
}

function event(branchEntries: unknown[], prep: any, customInstructions?: string) {
	return {
		type: "session_before_compact",
		preparation: prep,
		branchEntries,
		customInstructions,
		reason: "threshold",
		willRetry: false,
		signal: undefined,
	};
}

function count(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

let restoreSubagent: () => void = () => {};

beforeEach(() => {
	compactCalls.length = 0;
	compactFailure = undefined;
	restoreSubagent = setEnvForRow("PI_IS_SUBAGENT", "1");
});

afterEach(() => {
	restoreSubagent();
});

const BRIEF = "Implement WO-123.\n\nRead the order first. Do not push.";

describe("subagent brief survives compaction (invariants 1 and 2)", () => {
	it("appends the first user message verbatim under the heading, once", async () => {
		const result: any = await beforeCompact!(
			event([userEntry("u1", BRIEF), assistantEntry("a1")], preparation()),
			ctx("sub-1"),
		);

		expect(result.compaction.summary).toBe(`MODEL SUMMARY 1\n\n${BRIEF_HEADING}\n\n${BRIEF}`);
		expect(count(result.compaction.summary, BRIEF)).toBe(1);
	});

	it("keeps the model's summary and the rest of compact()'s result", async () => {
		const result: any = await beforeCompact!(
			event([userEntry("u1", BRIEF)], preparation()),
			ctx("sub-1"),
		);

		expect(result.compaction.summary.startsWith("MODEL SUMMARY 1\n\n")).toBe(true);
		expect(result.compaction.firstKeptEntryId).toBe("entry-42");
		expect(result.compaction.tokensBefore).toBe(1234);
		expect(result.compaction.details).toEqual({});
	});

	it("does not duplicate the brief when a second compaction echoes the first", async () => {
		const first: any = await beforeCompact!(
			event([userEntry("u1", BRIEF)], preparation()),
			ctx("sub-1"),
		);
		const second: any = await beforeCompact!(
			event([userEntry("u1", BRIEF)], preparation(first.compaction.summary)),
			ctx("sub-1"),
		);

		const handedToSummariser = compactCalls[1]!.preparation.previousSummary;
		expect(handedToSummariser).toBe("MODEL SUMMARY 1");
		expect(second.compaction.summary).toBe(`MODEL SUMMARY 1MODEL SUMMARY 2\n\n${BRIEF_HEADING}\n\n${BRIEF}`);
		expect(count(second.compaction.summary, BRIEF)).toBe(1);
	});

	it("carries a brief shorter and a brief longer than keepRecentTokens", async () => {
		const short = "Fix the typo.";
		const long = "Long brief line.\n".repeat(20_000); // about 80k tokens, above keepRecentTokens 50000
		expect(long.length / 4).toBeGreaterThan(50_000);

		const shortResult: any = await beforeCompact!(
			event([userEntry("u1", short)], preparation()),
			ctx("sub-short"),
		);
		const longResult: any = await beforeCompact!(
			event([userEntry("u2", long)], preparation()),
			ctx("sub-long"),
		);

		expect(shortResult.compaction.summary.endsWith(`${BRIEF_HEADING}\n\n${short}`)).toBe(true);
		expect(longResult.compaction.summary.endsWith(`${BRIEF_HEADING}\n\n${long}`)).toBe(true);
	});

	it("takes the first user message when content is a part list", async () => {
		const result: any = await beforeCompact!(
			event(
				[
					userEntry("u1", [
						{ type: "text", text: "Part one." },
						{ type: "image", data: "x", mimeType: "image/png" },
						{ type: "text", text: "Part two." },
					]),
				],
				preparation(),
			),
			ctx("sub-1"),
		);

		expect(result.compaction.summary.endsWith(`${BRIEF_HEADING}\n\nPart one.\nPart two.`)).toBe(true);
	});

	it("cancels, with a notice naming the session, when a subagent has no user message", async () => {
		const c = ctx("sub-9");
		const result = await beforeCompact!(event([assistantEntry("a1")], preparation()), c);

		expect(result).toEqual({ cancel: true });
		expect(compactCalls.length).toBe(0);
		expect(c.notifications.at(-1)).toEqual({
			message: "no user message to carry through compaction — compaction failed for subagent sub-9",
			level: "error",
		});
	});
});

describe("a subagent's compaction fails with its cause (invariant 6)", () => {
	it("fails when the fleet model is missing, with a notice naming the cause", async () => {
		const c = ctx("sub-1", { modelFound: false });
		const result = await beforeCompact!(event([userEntry("u1", BRIEF)], preparation()), c);

		expect(result).toEqual({ cancel: true });
		expect(compactCalls.length).toBe(0);
		expect(c.notifications.at(-1)).toEqual({
			message:
				"Compaction model opencode-go/deepseek-v4.1-flash not found — compaction failed for subagent sub-1",
			level: "error",
		});
	});

	it("fails when auth fails, with a notice naming the cause", async () => {
		const c = ctx("sub-1", { auth: { ok: false, error: "no key" } });
		const result = await beforeCompact!(event([userEntry("u1", BRIEF)], preparation()), c);

		expect(result).toEqual({ cancel: true });
		expect(compactCalls.length).toBe(0);
		expect(c.notifications.at(-1)?.message).toBe(
			"Compaction auth failed: no key — compaction failed for subagent sub-1",
		);
	});

	it("fails when the fleet call throws, with a notice naming the cause", async () => {
		compactFailure = new Error("upstream 503");
		const c = ctx("sub-1");
		const result = await beforeCompact!(event([userEntry("u1", BRIEF)], preparation()), c);

		expect(result).toEqual({ cancel: true });
		expect(c.notifications.at(-1)?.message).toBe(
			"Compaction with opencode-go/deepseek-v4.1-flash failed: upstream 503 — compaction failed for subagent sub-1",
		);
	});

	it("keeps a seat's fallback: no cancel, pi's default summariser runs", async () => {
		restoreSubagent();
		restoreSubagent = setEnvForRow("PI_IS_SUBAGENT", undefined);
		const c = ctx("seat-1", { modelFound: false });
		const result = await beforeCompact!(event([userEntry("u1", BRIEF)], preparation()), c);

		expect(result).toBeUndefined();
		expect(c.notifications.at(-1)).toEqual({
			message: "Compaction model opencode-go/deepseek-v4.1-flash not found — using default compaction",
			level: "warning",
		});
	});
});

describe("seat and checkpoint compactions are not touched", () => {
	it("passes a seat's preparation and summary through unchanged (invariant 3)", async () => {
		restoreSubagent = setEnvForRow("PI_IS_SUBAGENT", undefined);
		const prep = preparation();
		const result: any = await beforeCompact!(event([userEntry("u1", BRIEF)], prep), ctx("seat-1"));

		expect(compactCalls[0]!.preparation).toBe(prep);
		expect(result.compaction.summary).toBe("MODEL SUMMARY 1");
		expect(result.compaction.summary.includes(BRIEF_HEADING)).toBe(false);
	});

	it("returns before any work for a checkpoint compaction in a subagent (invariant 4)", async () => {
		const result = await beforeCompact!(
			event([userEntry("u1", BRIEF)], preparation(), `${CHECKPOINT_MARKER} keep the goal`),
			ctx("sub-1"),
		);

		expect(result).toBeUndefined();
		expect(compactCalls.length).toBe(0);
	});
});

describe("both fleet routes trigger at the same token count (invariant 5)", () => {
	const SETTINGS = JSON.parse(readFileSync(join(import.meta.dir, "..", "settings.json"), "utf8"));
	const KEEP_RECENT = SETTINGS.compaction.keepRecentTokens;

	/**
	 * A route's `contextWindow` from the registry's two sources: pi-ai's bundled model data,
	 * and the fetched catalogue pi keeps in `~/.pi/agent/models-store.json` (Hy4 Flash is only
	 * there). At least one entry, and every entry agrees, or the row fails.
	 */
	function contextWindow(provider: string, modelId: string): number {
		const bundled = join(import.meta.dir, "..", "node_modules", "@earendil-works", "pi-ai", "dist", "providers", "data", `${provider}.json`);
		const store = join(process.env.HOME ?? "", ".pi", "agent", "models-store.json");
		const found: number[] = [];
		for (const path of [bundled, store]) walkFile(path);
		if (found.length === 0 || new Set(found).size !== 1) {
			throw new Error(`${provider}/${modelId}: registry windows ${JSON.stringify(found)}`);
		}
		return found[0]!;

		function walkFile(path: string) {
			let data: string;
			try {
				data = readFileSync(path, "utf8");
			} catch {
				return; // a missing source holds no entry; the check above still needs one
			}
			walk(JSON.parse(data));
		}
		function walk(node: unknown): void {
			if (Array.isArray(node)) return node.forEach(walk);
			if (node && typeof node === "object") {
				const o = node as Record<string, unknown>;
				if (o.id === modelId && o.provider === provider && typeof o.contextWindow === "number") {
					found.push(o.contextWindow);
				}
				Object.values(o).forEach(walk);
			}
		}
	}
	it("window minus reserveTokens is equal across the overrides", () => {
		const overrides: Record<string, { reserveTokens: number }> = SETTINGS.compaction.modelOverrides;
		const routes = Object.keys(overrides).map((key) => {
			const slash = key.indexOf("/");
			const provider = key.slice(0, slash);
			const modelId = key.slice(slash + 1);
			const window = contextWindow(provider, modelId);
			return { key, trigger: window - overrides[key]!.reserveTokens };
		});

		expect(routes.length).toBe(3);
		expect(new Set(routes.map((r) => r.trigger)).size).toBe(1);
		expect(routes[0]!.trigger).toBe(220_000);
		expect(KEEP_RECENT).toBe(50_000);
	});
});
