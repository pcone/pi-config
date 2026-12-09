/**
 * The checkpoint and wait-surface harness for tests/checkpoint-waits.test.ts: a `checkpoint`
 * and `wait_for` pair over an in-memory session, with the helpers the rows share.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import checkpointFactory from "../../extensions/checkpoint.ts";
import { WAIT_ENTRY_TYPE, pendingWaits, type Wait } from "../../extensions/lib/waits.ts";

interface Sent {
	text: string;
	options?: unknown;
}

/** The tool/command/handler surface both extensions register into. */
export interface Harness {
	tools: Map<string, any>;
	commands: Map<string, any>;
	sent: Sent[];
	compactCalls: any[];
	notifications: Array<{ message: string; level: string }>;
	ctx: any;
	emit(event: string, payload?: Record<string, unknown>, ctx?: any): Promise<unknown[]>;
	/** `checkpoint`'s execute → settle → compaction, with the compaction completing. */
	checkpoint(args: Record<string, unknown>): Promise<{ text: string; kickoff: string | null }>;
	/** Run the `wait_for` tool. */
	waitFor(args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }>;
	/** Every wait the store reports for this session. */
	waits(): Wait[];
	/** The kickoff text the last checkpoint sent, or null when it sent none. */
	lastKickoff(): string | null;
}

/**
 * Valid authored fields — a checkpoint whose `decisions` and `triedAndFailed`
 * are both N/A is rejected (nothing to resume), and `[]` is not the N/A token
 * (`decisions/checkpoint/005`, WO-2026-062 C9/C10). The subject of every row
 * here is the wait, not the summary.
 */
export const SUMMARY = {
	goal: "wait-state fixture",
	filesTouched: ["none"],
	decisions: ["none"],
	triedAndFailed: ["a first attempt — it failed, so the next window does not retry it"],
	constraints: "none",
};

export function makeHarness(sm: SessionManager, cwd: string): Harness {
	const handlers = new Map<string, Array<(event: any, ctx: any) => unknown>>();
	const tools = new Map<string, any>();
	const commands = new Map<string, any>();
	const sent: Sent[] = [];
	const compactCalls: any[] = [];
	const notifications: Array<{ message: string; level: string }> = [];

	const ui = {
		notify: (message: string, level: string) => notifications.push({ message, level }),
		setStatus: () => {},
		setWidget: () => {},
		clearStatus: () => {},
	};
	const pi: any = {
		events: { emit: () => {}, on: () => {} },
		on: (event: string, handler: (e: any, ctx: any) => unknown) => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: (name: string, def: any) => commands.set(name, def),
		registerEntryRenderer: () => {},
		getSessionName: () => "test-seat", sendUserMessage: (text: string, options?: unknown) => {
			sent.push({ text, options });
		},
		sendMessage: () => {},
		appendEntry: (customType: string, data?: unknown) => {
			sm.appendCustomEntry(customType, data);
		},
		getSessionName: () => "test-seat",
		ui,
	};

	const ctx: any = {
		cwd,
		hasUI: true,
		model: { contextWindow: 200_000 },
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: null }),
		ui,
		sessionManager: {
			getEntries: () => sm.getEntries(),
			getBranch: () => sm.getBranch(),
			getSessionId: () => sm.getSessionId(),
			getCwd: () => cwd,
			getSessionFile: () => sm.getSessionFile(),
			getSessionName: () => "test-seat",
		},
		compact: (options: any) => compactCalls.push(options),
	};

	checkpointFactory(pi);

	const emit = async (event: string, payload: Record<string, unknown> = {}, useCtx: any = ctx) => {
		const results: unknown[] = [];
		for (const handler of handlers.get(event) ?? []) {
			results.push(await handler({ type: event, ...payload }, useCtx));
		}
		return results;
	};

	const harness: Harness = {
		tools,
		commands,
		sent,
		compactCalls,
		notifications,
		ctx,
		emit,
		async checkpoint(args) {
			const before = sent.length;
			const result = await tools.get("checkpoint").execute(
				"call-1",
				{ summary: SUMMARY, nextSteps: "NEXT-STEP", ...args },
				undefined,
				undefined,
				ctx,
			);
			// Compaction fires at the settle, never inside the tool call.
			await emit("agent_settled");
			const compact = compactCalls[compactCalls.length - 1];
			if (compact) await compact.onComplete?.({});
			const kickoff = sent.length > before ? sent[sent.length - 1].text : null;
			return { text: String(result.content[0].text), kickoff };
		},
		async waitFor(args) {
			const result = await tools.get("wait_for").execute("call-w", args, undefined, undefined, ctx);
			return { text: String(result.content[0].text), isError: result.isError };
		},
		waits() {
			return pendingWaits(
				{ branch: () => sm.getBranch(), persist: (waits) => sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits }) },
				{ sessionId: sm.getSessionId() },
			);
		},
		lastKickoff() {
			return sent.length > 0 ? sent[sent.length - 1].text : null;
		},
	};

	return harness;
}

/** A session with one completed exchange, so a snapshot has a branch to sit on. */
export function seedConversation(sm: SessionManager): void {
	sm.appendMessage({
		role: "user",
		content: [{ type: "text", text: "start" }],
		timestamp: Date.now(),
	} as any);
	sm.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "ok" }],
		api: "test",
		provider: "test",
		model: "test",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
		stopReason: "end",
		timestamp: Date.now(),
	} as any);
}

const dirs: string[] = [];

export async function tmp(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

export async function removeTmpDirs(): Promise<void> {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
}

/** A fresh in-memory session plus a harness over it. */
export async function freshHarness(): Promise<{ h: Harness; sm: SessionManager; cwd: string }> {
	const cwd = await tmp("wo064-waits-");
	const sm = SessionManager.inMemory(cwd);
	seedConversation(sm);
	return { h: makeHarness(sm, cwd), sm, cwd };
}

/** Whether the last checkpoint sent a kickoff prompt at all. */
export function sentKickoff(h: Harness): boolean {
	return h.sent.some((s) => s.text.includes("NEXT-STEP"));
}
