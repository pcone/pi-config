/**
 * A pending wait is session state (WO-2026-064, decision checkpoint/003).
 *
 * Every row here drives the real extensions against stub `pi`/ctx objects: no
 * model, no network. The session branch is a real `SessionManager` (in memory
 * unless a row needs a file), so `pi.appendEntry` behaves exactly as it does in
 * a live session — durable, on the branch, invisible to the model.
 *
 * The rows are the work order's acceptance list, in order. Each one fails with
 * its mechanism reverted; the revert that turns it red is named in the row.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { appendFile, writeFile } from "node:fs/promises";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { takePendingGo } from "../extensions/go.ts";
import subagentAsyncFactory from "../extensions/subagent-async/index.ts";
import {
	DECLARED_DERIVED,
	WAIT_ENTRY_TYPE,
	WAIT_KINDS,
	WAIT_SCOPES,
	WAIT_USE_HINT,
	_testClearWaitSources,
	manualWaits,
	registerDiskSource,
	registerWaitSource,
	resolveContinuation,
	type Wait,
} from "../extensions/lib/waits.ts";
import { describePending, waitKickoff } from "../extensions/lib/wait-render.ts";
import { DISK_COLLECTORS, diskDerivedWaits } from "../extensions/lib/derived-waits.ts";
import { PI_SUBAGENT_META_DIR_ENV, inFlightWaits, listInFlightSubagents } from "../extensions/lib/subagent-state.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";
import {
	type Harness,
	SUMMARY,
	freshHarness,
	makeHarness,
	removeTmpDirs,
	seedConversation,
	sentKickoff,
	tmp,
} from "./helpers/checkpoint-harness.ts";


/** Set by a row that needs its own registry; `afterEach` restores the preload's. */
let restoreRegistry: (() => void) | undefined;

beforeEach(() => {
	_testClearWaitSources();
});

afterEach(() => {
	_testClearWaitSources();
	// Rows that point the in-flight reader at their own registry restore it here;
	// the preload's temp dir is what the rest of the file expects.
	restoreRegistry?.();
	restoreRegistry = undefined;
});

afterAll(async () => {
	await removeTmpDirs();
});

/**
 * Run the action `/go` would run after `checkpoint_fork` (session switching is
 * command-only in pi), capturing what the new session is sent. Same seam the
 * recoverability rows use; here the new session's sender is the observable.
 */
async function runFork(h: Harness): Promise<{ sent: string[]; file: string | null }> {
	const action = takePendingGo();
	if (!action) throw new Error("/go has no pending action");
	const sentToNewSession: string[] = [];
	let newSessionFile: string | null = null;
	const cmdCtx = {
		cwd: h.ctx.cwd,
		ui: { notify: () => {} },
		sessionManager: {
			getEntries: () => h.ctx.sessionManager.getEntries(),
			getSessionId: () => h.ctx.sessionManager.getSessionId(),
			getCwd: () => h.ctx.cwd,
		},
		switchSession: async (file: string, opts?: { withSession?: (n: any) => Promise<void> }) => {
			newSessionFile = file;
			await opts?.withSession?.({
				sendUserMessage: async (text: string) => {
					sentToNewSession.push(text);
				},
			});
		},
	};
	await action.run(cmdCtx as any);
	return { sent: sentToNewSession, file: newSessionFile };
}

/** A child the meta registry reports as running: same-process owner, fresh log. */
async function runningChild(registry: string, sid: string): Promise<void> {
	await writeFile(
		join(registry, `pi-subagent-${sid}.meta.json`),
		JSON.stringify({ ownerPid: process.pid, agentName: "implement", task: "do the thing", startedAt: 1000 }),
	);
	await writeFile(join(registry, `pi-subagent-${sid}.log`), "── Turn 1 ──\nworking…\n");
}

/** Register the subagent wait source; its own handlers are not driven here. */
function registerSubagentSource(): void {
	subagentAsyncFactory({
		on: () => {},
		registerTool: () => {},
		registerCommand: () => {},
		events: { emit: () => {} },
		ui: {},
	} as any);
}

/** Drive `checkpoint_fork` through its tool, then through `/go`. */
async function fork(
	h: Harness,
	newCwd: string,
	args: Record<string, unknown> = {},
): Promise<{ text: string; sent: string[]; file: string | null }> {
	const res = await h.tools
		.get("checkpoint_fork")
		.execute("call-f", { newCwd, summary: SUMMARY, nextSteps: "NEXT-STEP", ...args }, undefined, undefined, h.ctx);
	const { sent, file } = await runFork(h);
	return { text: String(res.content[0].text), sent, file };
}

// ---------------------------------------------------------------------------
// Row 1 — wait_for records a manual wait, and says so
// ---------------------------------------------------------------------------

describe("wait_for", () => {
	it("row 1: records a manual wait and lists it on the tool result", async () => {
		const { h, sm } = await freshHarness();

		const res = await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		expect(res.isError).toBeUndefined();
		expect(res.text).toContain("1 wait pending");
		expect(res.text).toContain("restart — restart to pick up the new extension");
		expect(res.text).toContain("(manual");

		// Persisted as a snapshot on the branch, not held in process memory.
		// Revert: drop host.persist from addManualWait → no entry, and the next
		// process sees nothing.
		const snapshots = sm.getBranch().filter(
			(e: any) => e.type === "custom" && e.customType === WAIT_ENTRY_TYPE,
		);
		expect(snapshots).toHaveLength(1);
		expect((snapshots[0] as any).data.waits[0]).toMatchObject({
			kind: "restart",
			reason: "restart to pick up the new extension",
			source: "manual",
		});
	}, 30_000);

	it("row 8: clear drops it, and the next checkpoint continues", async () => {
		const { h } = await freshHarness();

		await h.waitFor({ reason: "the owner's ruling on the retry policy", kind: "owner", blocks: "retry-policy" });
		const cleared = await h.waitFor({ clear: true });
		expect(cleared.text).toContain("No waits pending");
		expect(h.waits()).toHaveLength(0);

		// Revert: make clearManualWaits a no-op → this checkpoint stops.
		const { kickoff } = await h.checkpoint({});
		expect(kickoff).toContain("NEXT-STEP");
	}, 30_000);

	it("accepts every kind and rejects one outside the enum (the schema, not a runtime check)", async () => {
		const { h } = await freshHarness();
		const schema = h.tools.get("wait_for").parameters;
		for (const kind of WAIT_KINDS) {
			expect(Value.Check(schema, { reason: "x", kind })).toBe(true);
		}
		expect(Value.Check(schema, { reason: "x", kind: "someday" })).toBe(false);
	}, 30_000);

	it("clears one manual wait by id and leaves the other", async () => {
		const { h } = await freshHarness();
		const first = await h.waitFor({ reason: "the owner's ruling on the retry policy", kind: "owner", blocks: "retry-policy" });
		const id = /\[id ([^\]]+)\]/.exec(first.text)?.[1];
		expect(id).toBeTruthy();
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// Revert: invert the filter in clearManualWaits → it keeps the cleared wait
		// and drops the other one, so both assertions below flip.
		const after = await h.waitFor({ clear: true, id });
		expect(after.text).toContain("1 wait pending");
		expect(after.text).toContain("restart — restart to pick up the new extension");
		expect(after.text).not.toContain("the owner's ruling on the retry policy");
		expect(h.waits().map((w) => w.kind)).toEqual(["restart"]);
	}, 30_000);

	it("refuses a wait with no reason, and an unknown id to clear", async () => {
		const { h } = await freshHarness();

		const blank = await h.waitFor({ reason: "   ", lane: true });
		expect(blank.isError).toBe(true);
		expect(blank.text).toContain("reason");

		await h.waitFor({ reason: "something", lane: true });
		const unknown = await h.waitFor({ clear: true, id: "no-such-id" });
		expect(unknown.isError).toBe(true);
		expect(unknown.text).toContain("no-such-id");
		// The failed clear left the wait in place.
		expect(h.waits()).toHaveLength(1);
	}, 30_000);
});

// ---------------------------------------------------------------------------
// Rows 2–4 — what `continue` does with and without a wait
// ---------------------------------------------------------------------------

describe("continuation", () => {
	it("row 2: a pending manual wait stops an unset continue", async () => {
		const { h } = await freshHarness();
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// Revert: resolveContinuation ignores its waits argument, or the tool
		// passes [] → a kickoff is sent and the seat starts new work.
		const { text } = await h.checkpoint({});
		expect(sentKickoff(h)).toBe(false);
		expect(text).toContain("1 wait pending: restart — restart to pick up the new extension → not continuing");
	}, 30_000);

	it("row 3: continue: true is sent anyway, and the kickoff names the wait", async () => {
		const { h } = await freshHarness();
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// Revert: drop the waits argument from sendKickoff's compose → the
		// kickoff is sent without WAITING ON.
		const { kickoff } = await h.checkpoint({ continue: true });
		expect(kickoff).not.toBeNull();
		expect(kickoff!.startsWith("WAITING ON: restart — restart to pick up the new extension")).toBe(true);
		expect(kickoff).toContain("Start nothing else. Answer what arrives.");
		expect(kickoff).toContain("NEXT-STEP");
	}, 30_000);

	it("continue: false stops with and without a wait, and the result says which arm", async () => {
		const bare = await freshHarness();
		// Revert: return `true` from the explicit arm → both of these send a kickoff.
		const stopped = await bare.h.checkpoint({ continue: false });
		expect(sentKickoff(bare.h)).toBe(false);
		expect(stopped.text).toContain("No wait pending → not continuing (continue: false)");

		const waiting = await freshHarness();
		await waiting.h.waitFor({ reason: "the owner's ruling on the retry policy", kind: "owner", blocks: "retry-policy" });
		const overridden = await waiting.h.checkpoint({ continue: false });
		expect(sentKickoff(waiting.h)).toBe(false);
		expect(overridden.text).toContain("not continuing (continue: false)");
	}, 40_000);

	it("never infers a wait from prose", async () => {
		const { h } = await freshHarness();
		// The incident's shape: prose that names a hold while the state holds none.
		// Revert: sniff `nextSteps` for "hold"/"restart" → no kickoff, and a
		// WAITING ON block appears.
		const { text, kickoff } = await h.checkpoint({ nextSteps: "hold for the restart — start nothing else" });
		expect(text).toContain("No wait pending → continuing");
		expect(kickoff).not.toBeNull();
		expect(kickoff).toContain("hold for the restart");
		expect(kickoff).not.toContain("WAITING ON");
	}, 30_000);

	it("refuses to read a malformed snapshot as 'nothing pending'", async () => {
		const { h, sm } = await freshHarness();
		sm.appendCustomEntry(WAIT_ENTRY_TYPE, {
			waits: [{ id: "x", kind: "someday", reason: "r", since: null, source: "manual" }],
		});
		// Revert: `return []` on a bad snapshot → the checkpoint continues and
		// reports "No wait pending", the one answer that starts work.
		await expect(
			h.tools.get("checkpoint").execute("call-1", { summary: SUMMARY }, undefined, undefined, h.ctx),
		).rejects.toThrow(/Malformed checkpoint-wait snapshot/);
	}, 30_000);

	it("row 4: with no wait, an unset continue still continues", async () => {
		const { h } = await freshHarness();

		// The pre-existing default, pinned so the derivation cannot silently
		// flip it. Revert: make the no-wait arm return doContinue: false.
		const { text, kickoff } = await h.checkpoint({});
		expect(text).toContain("No wait pending → continuing");
		expect(kickoff).not.toBeNull();
		expect(kickoff).toContain("NEXT-STEP");
		expect(kickoff).not.toContain("WAITING ON");
	}, 30_000);
});

// ---------------------------------------------------------------------------
// Row 5 — a running subagent is a wait
// ---------------------------------------------------------------------------

describe("derived: subagent", () => {
	it("row 5: a running child stops an unset continue; with the child gone, it continues", async () => {
		const { h } = await freshHarness();
		const registry = await tmp("wo064-registry-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		registerSubagentSource();
		const sid = "3f2a11cd-1111-2222-3333-444455556666";
		await runningChild(registry, sid);

		// Revert: filter the source to nothing (or drop registerWaitSource) → the
		// first checkpoint sends a kickoff over a live child.
		const first = await h.checkpoint({});
		expect(sentKickoff(h)).toBe(false);
		expect(first.text).toContain("subagent — implement 55556666 is still running");
		expect(first.text).toContain("→ not continuing");

		// The child finishes: its log ends with the completion footer, so the
		// registry no longer reports it as running. Same call, now continues.
		await appendFile(join(registry, `pi-subagent-${sid}.log`), "── Completed (1 turn) ──\n");
		const second = await h.checkpoint({});
		expect(second.kickoff).toContain("NEXT-STEP");
		expect(second.text).toContain("No wait pending → continuing");
	}, 30_000);
});

// ---------------------------------------------------------------------------
// checkpoint_fork — the same rule, and the kickoff carries the wait
// ---------------------------------------------------------------------------

describe("fork", () => {
	it("resolves the same rule, and its kickoff names the wait it carries", async () => {
		const { h } = await freshHarness();
		const target = await tmp("wo064-fork-");
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// (i) continue unset with a wait pending: nothing is sent into the new
		// session, and the new session's branch carries the snapshot.
		// Revert: force the explicit-continue arm at the fork's resolution → a kickoff appears.
		const stopped = await fork(h, target);
		expect(stopped.text).toContain("1 wait pending");
		expect(stopped.text).toContain("not continuing");
		expect(stopped.sent).toEqual([]);

		// Row 12 (decision checkpoint/003, ruling 4): the copy is a real
		// `checkpoint-wait` entry on the new branch, so a store over that branch
		// replays it. Revert: drop the appendCustomEntry → nothing replays.
		const copied = manualWaits(SessionManager.open(stopped.file!).getBranch());
		expect(copied.map((w) => w.kind)).toEqual(["restart"]);
		expect(copied[0].reason).toBe("restart to pick up the new extension");

		// (ii) continue true: the new session's first prompt names the wait.
		// Revert: pass an empty wait list to the fork's kickoff → no WAITING ON line.
		const continued = await fork(h, target, { continue: true });
		expect(continued.sent).toHaveLength(1);
		expect(continued.sent[0].startsWith("WAITING ON: restart — restart to pick up the new extension")).toBe(true);
		expect(continued.sent[0]).toContain("NEXT-STEP");
	}, 40_000);

	it("fork does not write its new session into the real agent sessions directory", async () => {
		const { h } = await freshHarness();
		const target = await tmp("wo064-fork-leak-");
		const realDir = join(
			homedir(),
			".pi",
			"agent",
			"sessions",
			`--${target.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`,
		);
		expect(existsSync(realDir)).toBe(false);
		try {
			await fork(h, target);
			expect(existsSync(realDir)).toBe(false);
		} finally {
			if (existsSync(realDir)) rmSync(realDir, { recursive: true, force: true });
		}
	}, 40_000);

	it("row 12: the continuing fork's prompt names the copied waits, not the source's derived ones", async () => {
		const { h } = await freshHarness();
		const target = await tmp("wo064-fork-kickoff-");
		const registry = await tmp("wo064-fork-registry-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		registerSubagentSource();
		await runningChild(registry, "5c4d3e2f-1111-2222-3333-444455556666");
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// Revert: hand the kickoff the unfiltered `waits` → it also announces the
		// subagent wait, which the new session can never clear.
		const forked = await fork(h, target, { continue: true });
		expect(forked.sent).toHaveLength(1);
		expect(forked.sent[0]).toContain("WAITING ON: restart — restart to pick up the new extension");
		expect(forked.sent[0]).not.toContain("subagent");
	}, 40_000);

	it("row 12: the copied wait stops the new session's first checkpoint", async () => {
		const { h } = await freshHarness();
		const target = await tmp("wo064-fork-new-");
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		const stopped = await fork(h, target);

		// A store over the new session's branch, started the way a resumed
		// session starts: the copied wait is what decides its first checkpoint.
		// Revert: drop the appendCustomEntry → the new session continues.
		const newSession = SessionManager.open(stopped.file!);
		const fresh = makeHarness(newSession, target);
		await fresh.emit("session_start");
		const { text } = await fresh.checkpoint({});
		expect(sentKickoff(fresh)).toBe(false);
		expect(text).toContain("restart — restart to pick up the new extension");
		expect(text).toContain("not continuing");
	}, 40_000);

	it("row 12: only manual waits travel with the fork", async () => {
		const { h } = await freshHarness();
		const target = await tmp("wo064-fork-manual-");
		const registry = await tmp("wo064-fork-registry-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		registerSubagentSource();
		await runningChild(registry, "9a8b7c6d-1111-2222-3333-444455556666");
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// The source session is holding for two things: a manual wait and a
		// running child. Revert: copy `waits` instead of its manual subset → the
		// subagent wait lands in the new session's snapshot.
		expect(h.waits().map((w) => w.source).sort()).toEqual(["derived", "manual"]);
		const forked = await fork(h, target);
		const copied = manualWaits(SessionManager.open(forked.file!).getBranch());
		expect(copied.map((w) => w.source)).toEqual(["manual"]);
		expect(copied.map((w) => w.kind)).toEqual(["restart"]);
	}, 40_000);
});

// ---------------------------------------------------------------------------
// Row 7 — the wait survives the process
// ---------------------------------------------------------------------------

describe("durability", () => {
	it("row 7: a snapshot is replayed from the session file, and session_start announces it", async () => {
		const cwd = await tmp("wo064-durable-");
		const sessionDir = await tmp("wo064-session-");
		const first = SessionManager.create(cwd, sessionDir);
		seedConversation(first);
		const h1 = makeHarness(first, cwd);

		await h1.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		const file = first.getSessionFile()!;
		expect(existsSync(file)).toBe(true);

		// A new process: same session file, no shared memory.
		const second = SessionManager.open(file);
		const h2 = makeHarness(second, cwd);
		await h2.emit("session_start");
		const [injectedMessage] = await h2.emit("before_agent_start");

		// Revert: read manual waits from a module-level cache instead of the
		// branch → this process sees nothing.
		const content = String((injectedMessage as any)?.message?.content ?? "");
		expect(content.startsWith("WAITING ON: restart — restart to pick up the new extension")).toBe(true);
		expect(content).toContain("Start nothing else. Answer what arrives.");

		// And the replayed state decides: unset continue stops.
		const { text } = await h2.checkpoint({});
		expect(sentKickoff(h2)).toBe(false);
		expect(text).toContain("→ not continuing");
	}, 30_000);
});

// ---------------------------------------------------------------------------
// A cleared wait stays cleared across a restart
// ---------------------------------------------------------------------------

describe("durability of a clear", () => {
	it("a cleared wait does not come back when the session is reopened", async () => {
		const cwd = await tmp("wo064-cleared-");
		const sessionDir = await tmp("wo064-cleared-session-");
		const sm = SessionManager.create(cwd, sessionDir);
		seedConversation(sm);
		const h = makeHarness(sm, cwd);

		await h.waitFor({ reason: "the owner's ruling on the retry policy", kind: "owner", blocks: "retry-policy" });
		await h.waitFor({ clear: true });
		const file = sm.getSessionFile()!;

		// A new process reads the branch: the last snapshot is the empty one.
		// Revert: drop the persist from clearManualWaits → the wait resurrects
		// here, the announcement fires (BLOCKED ITEM), and the checkpoint lists it.
		const reopened = SessionManager.open(file);
		const h2 = makeHarness(reopened, cwd);
		await h2.emit("session_start");
		const [injected] = await h2.emit("before_agent_start");
		expect(injected).toBeUndefined();

		const { text } = await h2.checkpoint({});
		expect(text).toContain("No wait pending → continuing");
	}, 30_000);
});

// ---------------------------------------------------------------------------
// Row 10 — the tool result states the wait and the outcome
// ---------------------------------------------------------------------------

describe("the tool result", () => {
	it("row 10: names the pending wait and the resolved outcome, explicit continue included", async () => {
		const { h } = await freshHarness();
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		// Revert: drop describePending from the tool result → the model that
		// forgot the wait learns nothing.
		const stopped = await h.checkpoint({});
		expect(stopped.text).toContain(
			"1 wait pending: restart — restart to pick up the new extension → not continuing",
		);

		const overridden = await h.checkpoint({ continue: true });
		expect(overridden.text).toContain("1 wait pending");
		expect(overridden.text).toContain("→ continuing anyway (continue: true overrides the wait)");
	}, 30_000);

	it("names several waits in one line", async () => {
		const { h } = await freshHarness();
		await h.waitFor({ reason: "the owner's ruling", kind: "owner", blocks: "retry-policy" });
		await h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });

		const { text } = await h.checkpoint({});
		expect(text).toContain(
			"2 waits pending: owner — the owner's ruling; restart — restart to pick up the new extension → not continuing",
		);

		// The kickoff arm for more than one wait, which the single-wait rows miss.
		const overridden = await h.checkpoint({ continue: true });
		// The owner wait is item-scoped, so it reads as a blocked item after the lane wait (WO-idle-lanes § B).
		expect(overridden.kickoff!.startsWith("WAITING ON: restart — restart to pick up the new extension")).toBe(true);
		expect(overridden.kickoff).toContain("BLOCKED ITEM retry-policy: owner — the owner's ruling");
	}, 30_000);
});

describe("waitKickoff: the clear line", () => {
	const manual: Wait = { id: "m1", kind: "restart", reason: "restart to pick up the new extension", since: null, source: "manual", scope: { kind: "lane" } };
	const derived: Wait = { id: "subagent-async:s1", kind: "subagent", reason: "a running child", since: null, source: "derived", scope: { kind: "lane" } };
	const CLEAR_LINE = "If what you waited for has already happened, clear the wait with wait_for({ clear: true }) and carry on.";

	it("a kickoff naming a manual wait tells the seat to clear it once it has happened", () => {
		expect(waitKickoff([manual])).toContain(CLEAR_LINE);
		expect(waitKickoff([derived, manual])).toContain(CLEAR_LINE);
	});

	it("a kickoff naming only a derived wait has no clear line and keeps the manual/derived sentence", () => {
		const kickoff = waitKickoff([derived]);
		expect(kickoff).not.toContain("has already happened");
		expect(kickoff).toContain("A manual wait clears only through wait_for({ clear: true }); a derived wait clears when its source ends.");
	});
});

// ---------------------------------------------------------------------------
// Scoped waits (WO-idle-lanes stage 2, decision checkpoint/003 as narrowed by sessions/007)
// ---------------------------------------------------------------------------

/** A snapshot entry, written as a session of before scopes did: no `scope` field. */
function legacyWait(kind: string, reason: string): Record<string, unknown> {
	return { id: `legacy-${kind}`, kind, reason, since: null, source: "manual" };
}

describe("scoped waits", () => {
	it("an item wait leaves an unset continue continuing; a lane wait stops it", async () => {
		const item = await freshHarness();
		await item.h.waitFor({ reason: "the owner's ruling on TH167", kind: "owner", blocks: "TH167" });
		// Revert: resolveContinuation pends on every wait → this stops.
		const continued = await item.h.checkpoint({});
		expect(continued.kickoff).toContain("NEXT-STEP");

		const lane = await freshHarness();
		await lane.h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		await lane.h.checkpoint({});
		expect(sentKickoff(lane.h)).toBe(false);
	}, 40_000);

	it("the item kickoff says to start nothing that depends on it; the lane kickoff to start nothing else", async () => {
		const item = await freshHarness();
		await item.h.waitFor({ reason: "the owner's ruling on TH167", kind: "owner", blocks: "TH167" });
		const itemKickoff = (await item.h.checkpoint({})).kickoff!;
		// Revert: one text for both scopes → each assertion below flips for one of them.
		expect(itemKickoff).toContain("BLOCKED ITEM TH167: owner — the owner's ruling on TH167");
		expect(itemKickoff).toContain("Start nothing that depends on a blocked item.");
		expect(itemKickoff).not.toContain("Start nothing else.");

		const lane = await freshHarness();
		await lane.h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		const laneKickoff = (await lane.h.checkpoint({ continue: true })).kickoff!;
		expect(laneKickoff).toContain("Start nothing else. Answer what arrives.");
		expect(laneKickoff).not.toContain("depends on a blocked item");
	}, 40_000);

	it("two lane waits read WAITING ON and ALSO WAITING ON; a lane and an item wait carry both rules", () => {
		const lane = (id: string, kind: Wait["kind"], reason: string): Wait => ({ id, kind, reason, since: null, source: "manual", scope: { kind: "lane" } });
		const two = waitKickoff([lane("a", "restart", "one"), lane("b", "peer", "two")]);
		expect(two).toContain("WAITING ON: restart — one\nALSO WAITING ON: peer — two");
		const both = waitKickoff([
			lane("a", "restart", "one"),
			{ id: "i", kind: "owner", reason: "ruling", since: null, source: "manual", scope: { kind: "item", item: "PM1" } },
		]);
		expect(both).toContain("Start nothing else. Answer what arrives.");
		expect(both).toContain("BLOCKED ITEM PM1: owner — ruling");
		expect(both).toContain("Start nothing that depends on a blocked item.");
	});

	it("wait_for refuses neither blocks nor lane, both, and an empty label", async () => {
		const { h } = await freshHarness();
		const base = { reason: "something", kind: "other" };
		// Revert: drop one check in scopeFromParams → that call is accepted.
		for (const args of [base, { ...base, blocks: "X", lane: true }, { ...base, blocks: "  " }]) {
			const res = await h.waitFor(args);
			expect(res.isError).toBe(true);
			expect(res.text).toContain("wait_for:");
		}
		expect(h.waits()).toHaveLength(0);
	}, 30_000);

	it("the scope table decides which kind may be lane-wide: owner item only, restart lane only, peer and other either", async () => {
		const { h } = await freshHarness();
		// Revert: read the rule from the tool instead of WAIT_SCOPES, or loosen one row.
		const ownerLane = await h.waitFor({ reason: "ruling", kind: "owner", lane: true });
		expect(ownerLane.isError).toBe(true);
		expect(ownerLane.text).toContain("the owner kind cannot be lane-wide");
		const restartItem = await h.waitFor({ reason: "restart", kind: "restart", blocks: "X" });
		expect(restartItem.isError).toBe(true);
		expect(restartItem.text).toContain("the restart kind cannot be item-scoped");
		for (const kind of ["peer", "other"]) {
			expect((await h.waitFor({ reason: `${kind} item`, kind, blocks: "X" })).isError).toBeUndefined();
			expect((await h.waitFor({ reason: `${kind} lane`, kind, lane: true })).isError).toBeUndefined();
		}
		expect(h.waits()).toHaveLength(4);
	}, 30_000);

	it("every kind has a scope row, and its unscoped scope is allowed", () => {
		// Revert: add a kind with no row, or set owner.unscoped to "lane".
		expect(Object.keys(WAIT_SCOPES).sort()).toEqual([...WAIT_KINDS].sort());
		for (const kind of WAIT_KINDS) expect(WAIT_SCOPES[kind].allowed).toContain(WAIT_SCOPES[kind].unscoped);
	});

	it("a replayed snapshot with a scope its kind does not allow throws, naming the entry", async () => {
		const { h, sm } = await freshHarness();
		const entryId = sm.appendCustomEntry(WAIT_ENTRY_TYPE, {
			waits: [{ ...legacyWait("owner", "ruling"), scope: { kind: "lane" } }],
		});
		// Revert: skip the table check on replay → the owner wait replays as lane-wide and stops.
		await expect(h.checkpoint({})).rejects.toThrow(new RegExp(`Malformed checkpoint-wait snapshot \\(entry ${entryId}\\).*the owner kind cannot be lane-wide`));
	}, 30_000);

	it("a lane-era owner wait with no scope replays as an item wait labelled by its reason, and the checkpoint continues", async () => {
		const { h, sm } = await freshHarness();
		sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: [legacyWait("owner", "TH167 and TH168 and PM1 ruling")] });
		// Revert: reject a missing scope, or read it as lane → this throws or stops.
		expect(h.waits().map((w) => w.scope)).toEqual([{ kind: "item", item: "TH167 and TH168 and PM1 ruling" }]);
		const { kickoff } = await h.checkpoint({});
		expect(kickoff).toContain("NEXT-STEP");
	}, 30_000);

	it("a lane-era other wait with no scope replays as lane and still stops", async () => {
		const { h, sm } = await freshHarness();
		sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: [legacyWait("other", "spend-pace hold #10 to lift")] });
		// Revert: read every missing scope as item → this continues.
		expect(h.waits().map((w) => w.scope)).toEqual([{ kind: "lane" }]);
		await h.checkpoint({});
		expect(sentKickoff(h)).toBe(false);
	}, 30_000);

	it("derived waits from the subagent and peer sources arrive as lane waits", async () => {
		const { h } = await freshHarness();
		const registry = await tmp("idle2-registry-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		registerSubagentSource();
		await runningChild(registry, "5a5a5a5a-1111-2222-3333-444455556666");
		registerWaitSource({
			id: "chat",
			collect: () => [{ id: "peer:1", kind: "peer", reason: "reply from bob", since: 1, source: "derived" }],
		});
		// Revert: stamp derived waits item → both read item and the checkpoint continues.
		const derived = h.waits().filter((w) => w.source === "derived");
		expect(derived.map((w) => w.kind).sort()).toEqual(["peer", "subagent"]);
		expect(derived.map((w) => w.scope)).toEqual([{ kind: "lane" }, { kind: "lane" }]);
		await h.checkpoint({});
		expect(sentKickoff(h)).toBe(false);
	}, 30_000);

	it("a derived wait of an item-scoped kind with no reason to label it throws", async () => {
		const { h } = await freshHarness();
		registerWaitSource({ id: "chat", collect: () => [{ id: "x", kind: "owner", reason: "", since: null, source: "derived" }] });
		expect(() => h.waits()).toThrow(/no reason to label its item/);
	}, 30_000);

	it("a fork carries an item wait with its item", async () => {
		const { h } = await freshHarness();
		const target = await tmp("idle2-fork-");
		await h.waitFor({ reason: "the owner's ruling on TH167", kind: "owner", blocks: "TH167" });
		// Revert: copy the wait without `scope` → it replays with the owner kind's unscoped label (its reason), not "TH167".
		const forked = await fork(h, target);
		const copied = manualWaits(SessionManager.open(forked.file!).getBranch());
		expect(copied.map((w) => w.scope)).toEqual([{ kind: "item", item: "TH167" }]);
	}, 40_000);

	it("describePending names item waits and the outcome continuing (blocked items: …)", async () => {
		const { h } = await freshHarness();
		await h.waitFor({ reason: "the owner's ruling on TH167", kind: "owner", blocks: "TH167" });
		await h.waitFor({ reason: "reply from bug-triage", kind: "peer", blocks: "PM1" });
		const waits = h.waits();
		// Revert: list lane waits only → the line loses both waits and the outcome.
		expect(describePending(waits, resolveContinuation(undefined, waits))).toBe(
			"2 waits pending: owner — the owner's ruling on TH167; peer — reply from bug-triage → continuing (blocked items: TH167, PM1)",
		);
		const { text } = await h.checkpoint({});
		expect(text).toContain("continuing (blocked items: TH167, PM1)");
	}, 30_000);

	it("the checkpoint and checkpoint_fork nextSteps descriptions and the wait_for description carry WAIT_USE_HINT", async () => {
		const { h } = await freshHarness();
		// Revert: inline the sentence at one site → that tool's description loses it.
		for (const name of ["checkpoint", "checkpoint_fork"]) {
			expect(h.tools.get(name).parameters.properties.nextSteps.description).toContain(WAIT_USE_HINT);
		}
		expect(String(h.tools.get("wait_for").description)).toContain(WAIT_USE_HINT);
		expect(WAIT_USE_HINT).toContain("Name the item a wait blocks");
	}, 30_000);
});

// ---------------------------------------------------------------------------
// Scope table: text, outcome and replay rows (sessions/007)
// ---------------------------------------------------------------------------

type ScopeRow = (typeof WAIT_SCOPES)[keyof typeof WAIT_SCOPES];

/** Run `fn` with rows of the shared scope table swapped, then put them back. */
async function withScopeRows(patch: Partial<Record<Wait["kind"], ScopeRow>>, fn: () => Promise<void> | void): Promise<void> {
	const saved = { ...WAIT_SCOPES };
	Object.assign(WAIT_SCOPES, patch);
	try {
		await fn();
	} finally {
		Object.assign(WAIT_SCOPES, saved);
	}
}

describe("scope table surfaces", () => {
	it("the wait_for description states every kind's allowed scopes, read from WAIT_SCOPES at registration", async () => {
		const expected: Record<string, string> = {
			owner: "owner: `blocks`",
			peer: "peer: `lane: true` or `blocks`",
			restart: "restart: `lane: true`",
			subagent: "subagent: `lane: true`",
			other: "other: `lane: true` or `blocks`",
		};
		const { h } = await freshHarness();
		const text = String(h.tools.get("wait_for").description);
		for (const kind of WAIT_KINDS) expect(text).toContain(expected[kind]);

		// Revert: write the sentence by hand in registerWaitSurface → the swapped
		// table below does not reach the description.
		await withScopeRows({ owner: { allowed: ["lane", "item"], unscoped: "item" } }, async () => {
			const swapped = String((await freshHarness()).h.tools.get("wait_for").description);
			expect(swapped).toContain("owner: `lane: true` or `blocks`");
			expect(swapped).not.toContain("owner: `blocks`;");
		});
	}, 30_000);

	it("continue: true with only item waits still names the blocked items; with a lane wait it says it overrides", async () => {
		const items = await freshHarness();
		await items.h.waitFor({ reason: "the owner's ruling on TH167", kind: "owner", blocks: "TH167" });
		// Revert: drop the blocked items from the explicit-continue arm of outcomeLabel.
		const { text } = await items.h.checkpoint({ continue: true });
		expect(text).toContain("→ continuing (continue: true; blocked items: TH167)");

		const lane = await freshHarness();
		await lane.h.waitFor({ reason: "restart to pick up the new extension", kind: "restart", lane: true });
		expect((await lane.h.checkpoint({ continue: true })).text).toContain("→ continuing anyway (continue: true overrides the wait)");
	}, 40_000);
});

describe("snapshot replay and the scope table", () => {
	it("a pre-scope snapshot takes each kind's unscoped scope: owner item, every other kind lane", async () => {
		const { h, sm } = await freshHarness();
		const kinds = ["owner", "restart", "subagent", "peer", "other"];
		sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: kinds.map((k) => legacyWait(k, `${k} reason`)) });
		expect(h.waits().map((w) => [w.kind, w.scope])).toEqual([
			["owner", { kind: "item", item: "owner reason" }],
			["restart", { kind: "lane" }],
			["subagent", { kind: "lane" }],
			["peer", { kind: "lane" }],
			["other", { kind: "lane" }],
		]);
	}, 30_000);

	it("the unscoped scope is read from the table: swapped rows change a replayed pre-scope peer and subagent wait", async () => {
		const { h, sm } = await freshHarness();
		sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: [legacyWait("peer", "reply from bob"), legacyWait("subagent", "child"), legacyWait("owner", "ruling")] });
		// Revert: hard-code `kind === "owner"` in unscopedScope → peer and subagent stay lane, owner stays item.
		await withScopeRows(
			{
				peer: { allowed: ["lane", "item"], unscoped: "item" },
				subagent: { allowed: ["lane", "item"], unscoped: "item" },
				owner: { allowed: ["lane", "item"], unscoped: "lane" },
			},
			() => {
				expect(h.waits().map((w) => w.scope)).toEqual([
					{ kind: "item", item: "reply from bob" },
					{ kind: "item", item: "child" },
					{ kind: "lane" },
				]);
			},
		);
	}, 30_000);

	it("a restart wait with an item scope in a snapshot throws, naming the entry", async () => {
		const { h, sm } = await freshHarness();
		const entryId = sm.appendCustomEntry(WAIT_ENTRY_TYPE, {
			waits: [{ ...legacyWait("restart", "restart"), scope: { kind: "item", item: "X" } }],
		});
		// Revert: hard-code `kind === "owner"` as the only item-only row in assertScopeAllowed.
		expect(() => h.waits()).toThrow(new RegExp(`entry ${entryId}\\).*the restart kind cannot be item-scoped`));
	}, 30_000);

	it("a pre-scope owner wait with an empty reason throws, naming the entry", async () => {
		const { h, sm } = await freshHarness();
		const entryId = sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: [legacyWait("owner", "")] });
		// Revert: let unscopedScope's throw escape manualWaits unwrapped → no entry id in the message.
		expect(() => h.waits()).toThrow(new RegExp(`Malformed checkpoint-wait snapshot \\(entry ${entryId}\\).*no reason to label its item`));
	}, 30_000);

	it("a malformed scope shape throws, naming the entry", async () => {
		const { h, sm } = await freshHarness();
		for (const scope of [{ kind: "item" }, "lane", { kind: "galaxy" }, null]) {
			const entryId = sm.appendCustomEntry(WAIT_ENTRY_TYPE, { waits: [{ ...legacyWait("other", "r"), scope }] });
			// Revert: accept any object as a scope in isStoredWait → the shape error becomes a later table error, so the message changes.
			expect(() => h.waits()).toThrow(new RegExp(`Malformed checkpoint-wait snapshot \\(entry ${entryId}\\): expected \\{ waits: Wait\\[\\] \\}`));
		}
	}, 30_000);
});

// ---------------------------------------------------------------------------
// Derived sources: the declared ids and the disk table (WO-idle-lanes stage 4)
// ---------------------------------------------------------------------------

describe("derived sources", () => {
	const nothing = () => [];

	it("registerWaitSource throws for an undeclared id and for a disk id; chat registers", async () => {
		// Revert: drop the declaration check in `register` -> the undeclared id registers.
		expect(() => registerWaitSource({ id: "mystery", collect: nothing })).toThrow(/"mystery" is not declared/);
		// Revert: drop the in-process check -> subagent-async registers through the plain function.
		expect(() => registerWaitSource({ id: "subagent-async", collect: nothing })).toThrow(/declared a disk source/);
		expect(() => registerWaitSource({ id: "chat", collect: nothing })).not.toThrow();
	});

	it("registerDiskSource throws for chat and for an undeclared id; subagent-async registers", async () => {
		// Revert: make the two functions one (no in-process check) -> chat registers as a disk source.
		expect(() => registerDiskSource({ id: "chat" as never, collect: nothing })).toThrow(/declared in-process/);
		expect(() => registerDiskSource({ id: "mystery" as never, collect: nothing })).toThrow(/"mystery" is not declared/);
		expect(() => registerDiskSource({ id: "subagent-async", collect: nothing })).not.toThrow();
	});

	it("DISK_COLLECTORS has a key for every declared disk id and no other, and is frozen", () => {
		// Revert: declare a disk id with no collector in DECLARED_DERIVED -> the key sets differ.
		const declaredDisk = Object.entries(DECLARED_DERIVED)
			.filter(([, declared]) => !declared.inProcess)
			.map(([id]) => id)
			.sort();
		expect(declaredDisk).toEqual(["subagent-async"]);
		expect(Object.keys(DISK_COLLECTORS).sort()).toEqual(declaredDisk);
		// Revert: drop Object.freeze -> the table can be reassigned.
		expect(Object.isFrozen(DISK_COLLECTORS)).toBe(true);
	});

	it("diskDerivedWaits returns a running child's wait for its session id and none for another", async () => {
		const registry = await tmp("idle4-registry-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		const sid = "7b7b7b7b-1111-2222-3333-444455556666";
		// Another live process owns the child, and the meta names the parent session: only that session adopts it.
		await runningChild(registry, sid);
		await writeFile(
			join(registry, `pi-subagent-${sid}.meta.json`),
			JSON.stringify({ ownerPid: process.ppid, parentSessionId: "parent-session", agentName: "implement", task: "t", startedAt: 1000 }),
		);
		// Revert: ignore `sessionId` in the collector -> the other session reads the child too.
		const mine = diskDerivedWaits({ sessionId: "parent-session" });
		expect(mine.map((w) => w.kind)).toEqual(["subagent"]);
		expect(mine[0].reason).toContain("is still running");
		expect(diskDerivedWaits({ sessionId: "another-session" })).toEqual([]);
	}, 30_000);

	// Known gap, pinned so a fix flips it on purpose: the seat's own source adopts a child whose `ownerPid`
	// is the seat's pid (a child started before `checkpoint_fork` or `/go` switched the session); the disk
	// reader has a session id and no pid. Revert: a fix that adopts by pid turns this red.
	it("KNOWN GAP: a child started before a session switch in the same process is missed by diskDerivedWaits", async () => {
		const registry = await tmp("idle4-gap-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		const sid = "8c8c8c8c-1111-2222-3333-444455556666";
		await runningChild(registry, sid);
		await writeFile(
			join(registry, `pi-subagent-${sid}.meta.json`),
			JSON.stringify({ ownerPid: process.ppid, parentSessionId: "old", agentName: "implement", task: "t", startedAt: 1000 }),
		);
		// The owning process, asking as its new session, sees the child; the disk reader does not.
		expect(listInFlightSubagents({ selfPid: process.ppid, selfSessionId: "new" }).map((c) => c.state)).toEqual(["running"]);
		expect(diskDerivedWaits({ sessionId: "new" })).toHaveLength(0);
	}, 30_000);

	it("diskDerivedWaits throws on a malformed meta, naming the file; the seat's own scan skips it", async () => {
		const registry = await tmp("idle4-bad-meta-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		await writeFile(join(registry, "pi-subagent-bad00000-1111-2222-3333-444455556666.meta.json"), "{not json");
		// Revert: pass no onDropped in diskDerivedWaits -> it returns [] silently.
		expect(() => diskDerivedWaits({ sessionId: "s" })).toThrow(/pi-subagent-bad00000-1111-2222-3333-444455556666\.meta\.json/);
		expect(inFlightWaits("s")).toEqual([]);
	}, 30_000);

	it("diskDerivedWaits throws on a registry path that exists and cannot be read", async () => {
		const base = await tmp("idle4-bad-dir-");
		const notADir = join(base, "file");
		await writeFile(notADir, "x");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, notADir);
		// Revert: treat every directory drop as missing -> an empty answer.
		expect(() => diskDerivedWaits({ sessionId: "s" })).toThrow(/cannot read the subagent registry directory/);
	}, 30_000);

	it("diskDerivedWaits reads a missing registry directory as no children", async () => {
		const base = await tmp("idle4-no-dir-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, join(base, "absent"));
		// Revert: drop the ENOENT branch in `onDropped` -> it throws.
		expect(diskDerivedWaits({ sessionId: "s" })).toEqual([]);
	}, 30_000);

	it("diskDerivedWaits runs every table entry it is given, and skips in-process sources", () => {
		const marker = { id: "stub:1", kind: "other" as const, reason: "stub", since: null, source: "derived" as const };
		registerWaitSource({ id: "chat", collect: () => [{ ...marker, id: "chat:1" }] });
		// Revert: hard-code the list (call inFlightWaits directly) -> the stub's wait is missing.
		expect(diskDerivedWaits({ sessionId: "s" }, { "subagent-async": () => [marker] })).toEqual([marker]);
	});

	it("the subagent-async extension registers its source through the table", async () => {
		const registry = await tmp("idle4-reg-ext-");
		restoreRegistry = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, registry);
		await runningChild(registry, "6c6c6c6c-1111-2222-3333-444455556666");
		const { h } = await freshHarness();
		registerSubagentSource();
		// Revert: register the source under another id or not at all -> no subagent wait.
		expect(h.waits().map((w) => w.kind)).toEqual(["subagent"]);
	}, 30_000);
});
