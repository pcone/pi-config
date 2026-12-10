/**
 * Tests for the subagent live-session lifetime contract (decision 026).
 *
 * `pi -p` (print mode) disposes the session when the run ends:
 * `runtimeHost.dispose()` emits `session_shutdown` and then invalidates the
 * extension runner, so any captured spawn-time `ctx` (and `pi`) throws on use.
 * Async subagents are designed to outlive the turn that spawned them, so the
 * child's socket `data` / close handlers must not assume the spawning session
 * is still live. Before this fix they called `updateFooter(ctx)` /
 * `ctx.ui.notify(...)` / `pi.sendUserMessage(...)` with the spawn-time ctx and
 * crashed the parent process from inside a socket handler.
 *
 * Coverage:
 *  1. `session_start` records the live ctx; `updateFooter` renders on it.
 *  2. Regression: with a live session, `deliverResult` still sends exactly
 *     once (same message shape / delivery behavior).
 *  3. With a live session, `notifyChildDetached` emits the exact child-end
 *     notification (pins the byte-identical claim).
 *  4. With a live session, `detach` restores/clears the attach UI and resets
 *     module attach state.
 *  5. After `session_shutdown`, `updateFooter`, `deliverResult`,
 *     `notifyChildDetached`, and `detach` are inert: no throw, no `ui` touch
 *     on either the live-ctx or `pi` surface, no `sendUserMessage` — the
 *     deliberate drop, not a swallowed exception — while module attach state
 *     is still reset.
 *  6. The stale-turn watchdog timer skips its `pi.sendUserMessage` wake-up
 *     when no live session exists (and still sends on a live session).
 *  7. The `wait` tool's timer does the same.
 *  8. After a `/reload` (BT6): the result, every stale-turn wake-up branch
 *     (nested wait, tool in flight, streaming, stalled), the wait timer and the
 *     worktree cleanup warning each reach the instance that owns the session
 *     now — through its API, exactly once — while the instance whose timers are
 *     still armed sends nothing. With no live slot each sends nothing and throws
 *     nothing. A second `session_start` (the reload) refills the slot, so the
 *     result reaches the instance that started last.
 *  9. Shape: `sendUserMessage` is called in exactly one place in the extension —
 *     inside `deliverToParent` — so a caller cannot grow its own send.
 *
 * Not covered: the funnel's drop log line. `debugLog` reads `PI_ASYNC_DEBUG` at
 * module load, which this file's static import has already done; a row for it
 * needs its own file. The behaviour is pinned by the `no-live-session` arms here.
 *
 * Run: bun test tests/subagent-session-lifetime.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extension, {
	_testAttachSessionId,
	_testLiveSessionCtx,
	_testRunning,
	_testSetAttachState,
	_testSetLiveSessionCtx,
	_testSetLiveSessionCtxFor,
	bumpStaleWatchdog,
	clearActiveWait,
	detach,
	deliverResult,
	notifyChildDetached,
	updateFooter,
} from "../extensions/subagent-async/index.ts";
import { postDeliveryCleanup } from "../extensions/subagent-async/worktree.ts";
import { _testSetReaperHome } from "../extensions/lib/checkout-reaper.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { stubRunningSubagent } from "./helpers/running-subagent.ts";

// ── Stubs ──────────────────────────────────────────────────────────────────

type UiCall = any[];

interface UiRecorder {
	status: UiCall[];
	notify: UiCall[];
	widget: UiCall[];
	editor: UiCall[];
}

function createUiRecorder(): UiRecorder {
	return { status: [], notify: [], widget: [], editor: [] };
}

/** Build an object with the `ctx.ui` surface backed by `recorder`. */
function recorderUi(recorder: UiRecorder): any {
	return {
		setStatus: (...args: UiCall) => { recorder.status.push(args); },
		notify: (...args: UiCall) => { recorder.notify.push(args); },
		setWidget: (...args: UiCall) => { recorder.widget.push(args); },
		setEditorComponent: (...args: UiCall) => { recorder.editor.push(args); },
	};
}

interface Stub {
	pi: any;
	handlers: Map<string, (event: any, ctx: any) => Promise<any> | any>;
	tools: Map<string, any>;
	sentMessages: string[];
	/** The options each send carried: the delivery option is part of the
	 *  contract (`deliverAs: "steer"`), and a stub that took only the text would
	 *  let a dropped argument pass every row. */
	sentOptions: any[];
	/** The `pi.ui` surface — NOT used by the guarded post-turn paths, but a
	 *  faithful stub API and a place to prove nothing leaks to it. */
	piUi: UiRecorder;
	/** The live-session `ctx.ui` surface — the only UI surface the guarded
	 *  post-turn paths may touch. Separate from `piUi` so assertions pin the
	 *  routing unambiguously. */
	ctxUi: UiRecorder;
}

/**
 * Minimal `ExtensionAPI` stub: captures event handlers and the `ui` surface.
 */
function createPiStub(): Stub {
	const handlers = new Map<string, (event: any, ctx: any) => Promise<any> | any>();
	const tools = new Map<string, any>();
	const sentMessages: string[] = [];
	const sentOptions: any[] = [];
	const piUi = createUiRecorder();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => { tools.set(def.name, def); },
		registerCommand: () => {},
		on: (event: string, handler: any) => { handlers.set(event, handler); },
		sendUserMessage: (message: string, options?: any) => { sentMessages.push(message); sentOptions.push(options); },
		ui: recorderUi(piUi),
	});
	return { pi, handlers, tools, sentMessages, sentOptions, piUi, ctxUi: createUiRecorder() };
}

/** A ctx stub backed by the given UI recorder. */
function createCtx(recorder: UiRecorder): any {
	return {
		cwd: "/tmp",
		sessionManager: { getSessionId: () => `test-${randomUUID()}` },
		ui: recorderUi(recorder),
	};
}

/** `stubRunningSubagent` (shared with the drop-log row, which runs in its own
 *  process) lives in `tests/helpers/running-subagent.ts`. */

// ── Timer spy ──────────────────────────────────────────────────────────────
//
// The timer-path guards are only observable by firing the scheduled callback
// after the session has shut down. bun's spyOn wraps-and-calls-through, so the
// real (5-min / N-s) timer is also scheduled; we clear it after each use.
const realSetTimeout = globalThis.setTimeout;
let setTimeoutSpy: ReturnType<typeof spyOn> | null = null;

function installSetTimeoutSpy(): void {
	setTimeoutSpy = spyOn(globalThis, "setTimeout");
}

afterEach(() => {
	if (setTimeoutSpy) {
		for (const result of setTimeoutSpy.mock.results) {
			try { clearTimeout((result as any).value); } catch { /* best-effort */ }
		}
		globalThis.setTimeout = realSetTimeout;
		setTimeoutSpy = null;
	}
});

/** Poll `condition` until it holds, throwing after `boundMs`. A row that waited on a timer
 *  says what it waited for instead of sleeping past it. */
async function until(condition: () => boolean, boundMs: number, what: string): Promise<void> {
	const started = Date.now();
	while (!condition()) {
		if (Date.now() - started > boundMs) throw new Error(`timed out after ${boundMs}ms waiting for ${what}`);
		await new Promise((resolve) => realSetTimeout(resolve, 2));
	}
}

/** Callback of the most recently scheduled timeout. */
function lastTimeoutCallback(): () => void {
	const calls = setTimeoutSpy!.mock.calls;
	return calls[calls.length - 1]![0] as () => void;
}

// ── Suite ──────────────────────────────────────────────────────────────────

describe("subagent live-session lifetime (decision 026)", () => {
	let stub: Stub;
	let ctx: any;
	let wiringHome: string;

	beforeAll(async () => {
		stub = createPiStub();
		extension(stub.pi);
		ctx = createCtx(stub.ctxUi);
		// The real handler also runs WO-2026-092's checkout reaper. Pin its home,
		// or this file walks (and may reap) the box's own `~/Developer/wt`.
		wiringHome = mkdtempSync(join(tmpdir(), "pi-lifetime-home-"));
		_testSetReaperHome(wiringHome);
		// Fire the real session_start handler: it must record the live ctx.
		await stub.handlers.get("session_start")!({ type: "session_start", reason: "new" }, ctx);
		// The real handler scans /tmp and may connect to pre-existing orphan
		// sockets. Destroy those client connections immediately — leaving them
		// tracked (or clearing the map without destroying them) left their
		// close/error handlers armed, so one closing mid-test could deliver a
		// recovered result into the stub and flake the exactly-once assertion.
		for (const rs of [..._testRunning.values()]) {
			for (const socket of [...rs.sockClients]) {
				try { socket.destroy(); } catch { /* best-effort */ }
			}
		}
		_testRunning.clear();
		// Let the destroyed sockets' close handlers run (they see the live ctx
		// and may deliver a recovered result / touch the footer), then reset the
		// recorders so every test starts from a clean snapshot.
		await new Promise((resolve) => setTimeout(resolve, 10));
		_testRunning.clear();
		stub.sentMessages.length = 0;
		stub.ctxUi.status.length = 0;
		stub.ctxUi.notify.length = 0;
		stub.ctxUi.widget.length = 0;
		stub.ctxUi.editor.length = 0;
	});

	afterAll(() => {
		// Clear the live ctx, drop the running map, and stop the sleep-guard
		// timers/caffeinate the footer may have started.
		void stub.handlers.get("session_shutdown")?.({ type: "session_shutdown" }, ctx);
		_testRunning.clear();
		_testSetReaperHome(undefined);
		rmSync(wiringHome, { recursive: true, force: true });
		updateFooter();
	});

	it("1: session_start records the live ctx and updateFooter renders on it", () => {
		expect(_testLiveSessionCtx()).toBe(ctx);

		// Ignore entries the /tmp recovery scan picked up; assert against a
		// single injected entry so the footer text is deterministic.
		_testRunning.clear();
		_testRunning.set("s1", stubRunningSubagent("footer-agent"));
		stub.ctxUi.status.length = 0;

		updateFooter();

		// The assertion is on the *ctx* recorder (routing), which is separate
		// from the pi recorder, so a `pi.ui` implementation cannot satisfy it.
		expect(stub.ctxUi.status).toContainEqual(["subagent-async", "subagents: footer-agent (3t)"]);
		expect(stub.piUi.status.length).toBe(0);
	});

	it("2: regression — with a live session, deliverResult sends exactly once", () => {
		stub.sentMessages.length = 0;
		const rs = stubRunningSubagent("deliver-agent");

		deliverResult(rs, 0);

		expect(stub.sentMessages.length).toBe(1);
		expect(stub.sentMessages[0]).toContain("[Subagent deliver-agent finished]");
		expect(stub.sentMessages[0]).toContain(`session: ${rs.sessionId}`);
	});

	it("3: with a live session, notifyChildDetached emits the exact child-end notification", () => {
		const rs = stubRunningSubagent("notify-agent");
		stub.ctxUi.notify.length = 0;

		notifyChildDetached(rs);

		expect(stub.ctxUi.notify).toEqual([
			[`Subagent ${rs.sessionId.slice(-8)} ended — detached.`, "info"],
		]);
		expect(stub.piUi.notify.length).toBe(0);
	});

	it("4: with a live session, detach restores/clears the attach UI and resets module state", () => {
		_testSetAttachState("attached-session", { ui: {} });
		stub.ctxUi.editor.length = 0;
		stub.ctxUi.widget.length = 0;
		stub.ctxUi.status.length = 0;

		expect(() => detach()).not.toThrow();

		expect(stub.ctxUi.editor).toContainEqual([undefined]);
		expect(stub.ctxUi.widget).toContainEqual(["subagent-attach", undefined]);
		expect(stub.ctxUi.status).toContainEqual(["subagent-attach", undefined]);
		expect(_testAttachSessionId()).toBeNull();
		expect(stub.piUi.editor.length).toBe(0);
		expect(stub.piUi.widget.length).toBe(0);
	});

	it("5: after session_shutdown, updateFooter / deliverResult / notifyChildDetached / detach are inert (no throw, no ui, no send)", async () => {
		// `session_shutdown` fires before the extension is invalidated, so this
		// is the exact ordering that precedes the stale-ctx throw.
		await stub.handlers.get("session_shutdown")!({ type: "session_shutdown" }, ctx);
		expect(_testLiveSessionCtx()).toBeNull();

		const rs = stubRunningSubagent("dead-session-agent");
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);
		_testSetAttachState("attached-session", { ui: {} });

		const ctxCounts = {
			status: stub.ctxUi.status.length,
			notify: stub.ctxUi.notify.length,
			widget: stub.ctxUi.widget.length,
			editor: stub.ctxUi.editor.length,
		};
		const sentBefore = stub.sentMessages.length;

		expect(() => updateFooter()).not.toThrow();
		expect(deliverResult(rs, 0)).toBe("no-live-session");
		expect(() => notifyChildDetached(rs)).not.toThrow();
		expect(() => detach()).not.toThrow();

		// The deliberate drop: no UI touch and no delivery after shutdown.
		expect(stub.ctxUi.status.length).toBe(ctxCounts.status);
		expect(stub.ctxUi.notify.length).toBe(ctxCounts.notify);
		expect(stub.ctxUi.widget.length).toBe(ctxCounts.widget);
		expect(stub.ctxUi.editor.length).toBe(ctxCounts.editor);
		expect(stub.piUi.status.length).toBe(0);
		expect(stub.piUi.notify.length).toBe(0);
		expect(stub.sentMessages.length).toBe(sentBefore);
		// detach still resets module attach state even without a live session.
		expect(_testAttachSessionId()).toBeNull();
	});

	it("6: bumpStaleWatchdog skips the wake-up with no live session (live session sends once)", () => {
		const sent: string[] = [];
		const localPi: any = testPi({ sendUserMessage: (m: string) => { sent.push(m); } });
		const rs = stubRunningSubagent("stale-agent");
		rs.progress.currentActivity = "wait"; // first branch: nested-wait wake-up
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);

		// Live session → the nested-wait wake-up still fires, through that
		// session's API.
		_testSetLiveSessionCtx(ctx, localPi);
		installSetTimeoutSpy();
		bumpStaleWatchdog(rs);
		lastTimeoutCallback()();
		expect(sent.length).toBe(1);
		expect(sent[0]).toContain("[Subagent waiting] stale-agent");

		// No live session → the same callback is inert (no throw, no send).
		_testSetLiveSessionCtx(null);
		bumpStaleWatchdog(rs);
		const deadCallback = lastTimeoutCallback();
		expect(() => deadCallback()).not.toThrow();
		expect(sent.length).toBe(1);
	});

	it("7: wait timer skips the wake-up with no live session (live session sends once)", async () => {
		const rs = stubRunningSubagent("wait-agent");
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);
		const waitTool = stub.tools.get("wait");
		expect(waitTool).toBeDefined();

		// Live session → the timer fires a "still running" wake-up.
		_testSetLiveSessionCtx(ctx, stub.pi);
		installSetTimeoutSpy();
		stub.sentMessages.length = 0;
		await waitTool.execute("call-1", { seconds: 30 });
		lastTimeoutCallback()();
		expect(stub.sentMessages.length).toBe(1);
		expect(stub.sentMessages[0]).toContain("[wait timer] 30s elapsed");

		// No live session → the same callback is inert.
		_testSetLiveSessionCtx(null);
		await waitTool.execute("call-2", { seconds: 30 });
		const deadCallback = lastTimeoutCallback();
		const sentBefore = stub.sentMessages.length;
		expect(() => deadCallback()).not.toThrow();
		expect(stub.sentMessages.length).toBe(sentBefore);
	});

	it("8: clearActiveWait cancels the armed timer — real timers, the call the child's close handler makes", async () => {
		// The timer path above fires the scheduled callback by hand. This row
		// leaves the real timer to run: a completion arrives and the close
		// handler cancels the timer, so the "still running" steer it would have
		// sent never arrives.
		_testSetLiveSessionCtx(ctx, stub.pi);
		const rs = stubRunningSubagent("cancel-agent");
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);
		stub.sentMessages.length = 0;
		const waitTool = stub.tools.get("wait");

		// Not vacuous, and the calibration for the negative below: the same arm without the
		// cancel does fire, and its lateness is how long a cancelled timer would have needed.
		const armedAt = Date.now();
		await waitTool.execute("call-1", { seconds: 0.05 });
		await until(() => stub.sentMessages.length >= 1, 2_000, "the still-running steer");
		expect(stub.sentMessages.length).toBe(1);
		expect(stub.sentMessages[0]).toContain("[wait timer]");
		const lateness = Date.now() - armedAt;

		// Nothing is sent on the cancelled arm, so there is no condition to observe: wait until
		// the timer it armed is past the deadline this box actually took, and no further.
		stub.sentMessages.length = 0;
		const cancelledAt = Date.now();
		await waitTool.execute("call-2", { seconds: 0.05 });
		clearActiveWait();
		await until(() => Date.now() - cancelledAt > lateness + 20, 2_000, "the cancelled timer's deadline");
		expect(stub.sentMessages).toEqual([]);
	});

	it("9: a second arm replaces the first, so one wait leaves one timer", async () => {
		_testSetLiveSessionCtx(ctx, stub.pi);
		const rs = stubRunningSubagent("rearm-agent");
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);
		stub.sentMessages.length = 0;
		const waitTool = stub.tools.get("wait");

		const armedAt = Date.now();
		await waitTool.execute("call-1", { seconds: 0.05 });
		await waitTool.execute("call-2", { seconds: 0.05 });
		await until(() => stub.sentMessages.length >= 1, 2_000, "the rearmed wait timer's steer");
		const lateness = Date.now() - armedAt;
		// Wait past the deadline the steer above took: a replaced timer that still fired would
		// have sent its own by now.
		await until(() => Date.now() - armedAt > lateness + 20, 2_000, "the replaced wait timer's deadline");

		expect(stub.sentMessages.length).toBe(1);
	});

	it("10: the child's close handler cancels the wait timer before delivering the result", () => {
		// The wiring, not the mechanism: the close handler is registered inside
		// `spawnSubagent` against a real child process, so no unit row can drive
		// it. The cancel's effect is unobservable end to end once the only child
		// has completed — the timer callback's own `running.size === 0` guard
		// skips the steer anyway — so the call site is pinned directly.
		const source = readFileSync(join(import.meta.dir, "..", "extensions", "subagent-async", "spawn.ts"), "utf8");
		const closeHandler = source.indexOf('proc.on("close"');
		expect(closeHandler).toBeGreaterThan(-1);
		const cancel = source.indexOf("clearActiveWait();", closeHandler);
		const deliver = source.indexOf("deliverCloseResult(", closeHandler);
		expect(cancel).toBeGreaterThan(closeHandler);
		expect(deliver).toBeGreaterThan(cancel);
	});

	it("10b: the funnel is the extension's only send site", () => {
		// Every behavioural row reaches the funnel through a caller, so a caller
		// that grew its own send would bypass all of them. Pin the shape instead:
		// across the extension's modules exactly one `sendUserMessage` call exists,
		// in sleep-guard.ts, inside `deliverToParent`.
		//
		// A text scan sees only the literal call form. It cannot see
		// `pi["sendUserMessage"]`, an alias (`const send = api.sendUserMessage`), or
		// `.bind` — write those instead and this row goes blind.
		const dir = join(import.meta.dir, "..", "extensions", "subagent-async");
		const calls: { file: string; index: number }[] = [];
		for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts"))) {
			const source = readFileSync(join(dir, file), "utf8");
			const call = /\.sendUserMessage\s*\(/g;
			for (let hit = call.exec(source); hit; hit = call.exec(source)) {
				calls.push({ file, index: hit.index });
			}
		}
		expect(calls.map((c) => c.file)).toEqual(["sleep-guard.ts"]);

		const sleepGuard = readFileSync(join(dir, "sleep-guard.ts"), "utf8");
		const funnel = sleepGuard.indexOf("export function deliverToParent(");
		expect(funnel).toBeGreaterThan(-1);
		const funnelEnd = sleepGuard.indexOf("\n}\n", funnel);
		expect(funnelEnd).toBeGreaterThan(funnel);
		expect(calls[0]!.index).toBeGreaterThan(funnel);
		expect(calls[0]!.index).toBeLessThan(funnelEnd);
	});

	// ── The reloaded seat (BT6, issue #42) ─────────────────────────────
	//
	// `/reload` replaces the extension instance: the new one's `session_start`
	// refills the slot, the old one's timers and child handlers keep running.
	// Every row below installs a slot owned by ANOTHER evaluation — the state no
	// test could reach before `_testSetLiveSessionCtxFor` — and asserts the
	// delivery reaches that instance's API, exactly once, without throwing.
	//
	// Each arm restores the empty slot itself: a foreign owner survives
	// `clearLiveSession` (by design), so leaving one behind would be visible to
	// the next file in this worker.

	it("11: post-reload — a completed child's result arrives once, through the live instance's API, and the replaced instance sends nothing", () => {
		const foreignSends: string[] = [];
		const foreignOptions: any[] = [];
		const foreign: any = testPi({
			sendUserMessage: (m: string, options?: any) => { foreignSends.push(m); foreignOptions.push(options); },
		});
		_testSetLiveSessionCtxFor("evaluation-loaded-by-the-reload", createCtx(stub.ctxUi), foreign);
		stub.sentMessages.length = 0;
		const rs = stubRunningSubagent("post-reload-agent");

		try {
			expect(deliverResult(rs, 0)).toBe("delivered");
			expect(foreignSends.length).toBe(1);
			expect(foreignSends[0]).toContain("[Subagent post-reload-agent finished]");
			expect(foreignSends[0]).toContain(`session: ${rs.sessionId}`);
			expect(foreignOptions).toEqual([{ deliverAs: "steer" }]);
			// The instance whose timers are still armed does not send at all.
			expect(stub.sentMessages).toEqual([]);
		} finally {
			_testSetLiveSessionCtx(null);
		}
	});

	it("12: a stale instance with no live slot delivers nothing and throws nothing — the drop is an answer", () => {
		_testSetLiveSessionCtx(null);
		stub.sentMessages.length = 0;
		const rs = stubRunningSubagent("no-slot-agent");

		expect(deliverResult(rs, 0)).toBe("no-live-session");
		expect(stub.sentMessages).toEqual([]);
	});

	/** Both arms of one stale-turn wake-up, for an `rs` parked in a given shape:
	 *  with a foreign slot the wake-up reaches that API exactly once and the
	 *  replaced instance sends nothing; with no slot at all it sends nothing and
	 *  throws nothing. Returns nothing — the assertions are the contract. */
	function staleWakeUpBothArms(rs: any, marker: string): void {
		const foreignSends: string[] = [];
		const foreignOptions: any[] = [];
		const foreign: any = testPi({
			sendUserMessage: (m: string, options?: any) => { foreignSends.push(m); foreignOptions.push(options); },
		});
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);

		try {
			_testSetLiveSessionCtxFor("evaluation-loaded-by-the-reload", createCtx(stub.ctxUi), foreign);
			stub.sentMessages.length = 0;
			installSetTimeoutSpy();
			bumpStaleWatchdog(rs);
			lastTimeoutCallback()();
			expect(foreignSends.length).toBe(1);
			expect(foreignSends[0]).toContain(marker);
			expect(foreignOptions).toEqual([{ deliverAs: "steer" }]);
			expect(stub.sentMessages).toEqual([]);

			// No live slot at all: the same callback is still inert.
			_testSetLiveSessionCtx(null);
			bumpStaleWatchdog(rs);
			const deadCallback = lastTimeoutCallback();
			expect(() => deadCallback()).not.toThrow();
			expect(foreignSends.length).toBe(1);
			expect(stub.sentMessages).toEqual([]);
		} finally {
			_testSetLiveSessionCtx(null);
			_testRunning.clear();
		}
	}

	it("13: post-reload — the nested-wait wake-up reaches the live instance once; with no slot it sends nothing", () => {
		const rs = stubRunningSubagent("post-reload-stale-agent");
		rs.progress.currentActivity = "wait"; // first branch: nested-wait wake-up
		staleWakeUpBothArms(rs, "[Subagent waiting] post-reload-stale-agent");
	});

	it("13a: post-reload — the tool-in-flight wake-up reaches the live instance once; with no slot it sends nothing", () => {
		const rs = stubRunningSubagent("post-reload-tool-agent");
		rs.progress.currentActivity = "testing"; // not parked in a nested wait
		rs.toolInFlight = 1; // second branch: a tool is mid-execution
		staleWakeUpBothArms(rs, "[Subagent working] post-reload-tool-agent");
	});

	it("13b: post-reload — the streaming wake-up reaches the live instance once; with no slot it sends nothing", () => {
		const rs = stubRunningSubagent("post-reload-streaming-agent");
		rs.progress.currentActivity = "testing";
		rs.toolInFlight = 0;
		rs.lastActivityMs = Date.now(); // activity inside the softening window
		staleWakeUpBothArms(rs, "[Subagent streaming] post-reload-streaming-agent");
	});

	it("13c: post-reload — the stalled wake-up reaches the live instance once; with no slot it sends nothing", () => {
		const rs = stubRunningSubagent("post-reload-stalled-agent");
		rs.progress.currentActivity = "testing";
		rs.toolInFlight = 0;
		rs.lastActivityMs = Date.now() - 2 * 60 * 1000; // well past STALL_SOFTEN_ACTIVITY_MS
		staleWakeUpBothArms(rs, "[Subagent stalled] post-reload-stalled-agent");
	});

	it("14: post-reload — the wait timer's wake-up reaches the live instance once; with no slot it sends nothing", async () => {
		const rs = stubRunningSubagent("post-reload-wait-agent");
		_testRunning.clear();
		_testRunning.set(rs.sessionId, rs);
		const waitTool = stub.tools.get("wait");
		const foreignSends: string[] = [];
		const foreignOptions: any[] = [];
		const foreign: any = testPi({
			sendUserMessage: (m: string, options?: any) => { foreignSends.push(m); foreignOptions.push(options); },
		});

		try {
			_testSetLiveSessionCtxFor("evaluation-loaded-by-the-reload", createCtx(stub.ctxUi), foreign);
			stub.sentMessages.length = 0;
			installSetTimeoutSpy();
			await waitTool.execute("call-1", { seconds: 30 });
			lastTimeoutCallback()();
			expect(foreignSends.length).toBe(1);
			expect(foreignSends[0]).toContain("[wait timer] 30s elapsed");
			expect(foreignOptions).toEqual([{ deliverAs: "steer" }]);
			expect(stub.sentMessages).toEqual([]);

			// No live slot at all: the timer is inert.
			_testSetLiveSessionCtx(null);
			await waitTool.execute("call-2", { seconds: 30 });
			const deadCallback = lastTimeoutCallback();
			expect(() => deadCallback()).not.toThrow();
			expect(foreignSends.length).toBe(1);
			expect(stub.sentMessages).toEqual([]);
		} finally {
			_testSetLiveSessionCtx(null);
		}
	});

	it("15: a reload refills the slot — the result reaches the instance that started last", async () => {
		// The real handler stamps whichever instance registered it, so a second
		// registration of the extension is the second half of a `/reload`.
		const first = createPiStub();
		const second = createPiStub();
		extension(first.pi);
		extension(second.pi);
		const firstCtx = createCtx(stub.ctxUi);
		const secondCtx = createCtx(stub.ctxUi);

		try {
			await first.handlers.get("session_start")!({ type: "session_start", reason: "new" }, firstCtx);
			await second.handlers.get("session_start")!({ type: "session_start", reason: "reload" }, secondCtx);
			// Each start runs its own recovery pass, which can adopt children from
			// /tmp; their late delivery is not this row's subject.
			for (const rs of [..._testRunning.values()]) {
				for (const socket of [...rs.sockClients]) {
					try { socket.destroy(); } catch { /* best-effort */ }
				}
			}
			_testRunning.clear();
			await new Promise((resolve) => setTimeout(resolve, 10));
			_testRunning.clear();
			first.sentMessages.length = 0;
			first.sentOptions.length = 0;
			second.sentMessages.length = 0;
			second.sentOptions.length = 0;

			expect(_testLiveSessionCtx()).toBe(secondCtx);
			const rs = stubRunningSubagent("refill-agent");
			expect(deliverResult(rs, 0)).toBe("delivered");
			expect(second.sentMessages.length).toBe(1);
			expect(second.sentMessages[0]).toContain("[Subagent refill-agent finished]");
			expect(second.sentOptions).toEqual([{ deliverAs: "steer" }]);
			expect(first.sentMessages).toEqual([]);
		} finally {
			_testSetLiveSessionCtx(ctx, stub.pi);
		}
	});

	it("16: the worktree cleanup warning goes through the funnel — once to the live instance, nothing with no slot", async () => {
		// A removal that fails at its first step: the temp dir is not a git repo,
		// so `git worktree unlock` fails and the steer warning is the only output.
		const dir = mkdtempSync(join(tmpdir(), "pi-lifetime-cleanup-"));
		const cleanupRs = (agentName: string) => {
			const rs = stubRunningSubagent(agentName);
			rs.worktreePath = join(dir, "gone");
			rs.isolationBranch = `subagent/${agentName}`;
			rs.parentHeadCommit = "0".repeat(40);
			rs.parentCwd = dir;
			return rs;
		};

		try {
			const foreignSends: string[] = [];
			const foreignOptions: any[] = [];
			const foreign: any = testPi({
				sendUserMessage: (m: string, options?: any) => { foreignSends.push(m); foreignOptions.push(options); },
			});
			_testSetLiveSessionCtxFor("evaluation-loaded-by-the-reload", createCtx(stub.ctxUi), foreign);
			const rs = cleanupRs("cleanup-agent");
			await postDeliveryCleanup(rs, "0".repeat(40), false);
			expect(foreignSends.length).toBe(1);
			expect(foreignSends[0]).toContain("warning: worktree cleanup failed");
			expect(foreignOptions).toEqual([{ deliverAs: "steer" }]);

			// No live slot: the removal still fails, and nothing is sent or thrown.
			_testSetLiveSessionCtx(null);
			const deadRs = cleanupRs("no-slot-cleanup-agent");
			await expect(postDeliveryCleanup(deadRs, "0".repeat(40), false)).resolves.toBeUndefined();
			expect(foreignSends.length).toBe(1);
		} finally {
			_testSetLiveSessionCtx(null);
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
