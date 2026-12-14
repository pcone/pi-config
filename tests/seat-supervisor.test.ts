/**
 * The seat-supervisor pass. Decision rows drive `superviseOnce` with a fixture
 * `SupervisorIo`; acceptance rows drive `bin/supervise-seats` as a subprocess
 * against a fixture chatd, a fixture tmux server and a `pi` shim on PATH.
 */

import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, watch as watchFs, writeFileSync, type FSWatcher } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeClock } from "./helpers/fake-clock.ts";
import { childEnv } from "./helpers/subagent-env.ts";
import { chatdEnv, startFakeChatd, type FakeChatd, type FakeSeat } from "./helpers/fake-chatd.ts";
import { stubDirs, writeSeatStub } from "./helpers/seat-stub.ts";
import { watchTmux, type TmuxWatch } from "./helpers/tmux-watch.ts";
import { chatdRequest } from "../extensions/lib/chatd-socket.ts";
import {
	ALERT_REPEAT_MS,
	seatSupervisorDir,
	GRACE_MS,
	statePath,
	superviseOnce,
	wakeDir,
	type SeatRow,
	type SeatState,
	type SupervisorIo,
} from "../extensions/lib/seat-supervisor.ts";
import { lockLine } from "../extensions/lib/run-lock.ts";
import { CLAUDE_SEATS, INTEGRATORS, LANES, PERMANENT_EXTRA, PERMANENT_SEATS, TRIAGE_SEATS, permanentSeats } from "../extensions/lib/triage-seats.ts";

const REPO = join(import.meta.dir, "..");
const roots: string[] = [];
/** What a fixture started that outlives its row: the tmux servers, chatd and every stub process. */
const teardown: Array<() => void | Promise<void>> = [];
afterEach(async () => {
	for (const stop of teardown.splice(0)) await stop();
});
afterAll(() => {
	for (const stop of teardown) stop();
	for (const dir of stubDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	for (const root of roots) {
		try {
			rmSync(root, { recursive: true, force: true });
		} catch {
			/* a fixture a row already removed needs no second removal */
		}
	}
});

const piSeat = (name: string, session: string, overrides: Partial<SeatRow> = {}): SeatRow => ({
	name,
	kind: "pi",
	online: false,
	session,
	cwd: `/work/${name}`,
	sessionFile: `/work/${name}/session.json`,
	...overrides,
});

interface DecisionFixture {
	root: string;
	io: SupervisorIo;
	calls: {
		ensured: Array<[string, string]>;
		sent: Array<[string, string]>;
		windows: string[];
		alerts: string[];
		cleared: string[];
	};
	wakes: string[];
	advance(ms: number): void;
	now(): number;
	state(): Record<string, SeatState>;
	pass(): Promise<string[]>;
}

function quarantine(root: string, kind: string): string {
	const matches = readdirSync(root).filter((name) => name.startsWith(`state.json.bad-${kind}-`));
	if (matches.length !== 1) throw new Error(`${root} has ${matches.length} quarantines for ${kind}: ${matches.join(", ")}`);
	return join(root, matches[0]);
}

function decisionFixture(opts: {
	rows?: SeatRow[];
	wakes?: string[];
	permanent?: readonly string[];
	window?: (seat: string) => { pane: string; command: string; path: string } | undefined;
	now?: number;
	sessionError?: string;
	rejectAlerts?: boolean;
	seed?: Record<string, SeatState>;
} = {}): DecisionFixture {
	const root = mkdtempSync(join(tmpdir(), "seat-sup-decision-"));
	roots.push(root);
	const clock = fakeClock(opts.now ?? 1_000);
	const wakes = [...(opts.wakes ?? [])];
	const calls: DecisionFixture["calls"] = { ensured: [], sent: [], windows: [], alerts: [], cleared: [] };
	if (opts.seed !== undefined) writeFileSync(statePath(root), `${JSON.stringify({ seats: opts.seed }, null, 2)}\n`);
	const io: SupervisorIo = {
		seats: async () => opts.rows ?? [],
		wakeFiles: () => [...wakes],
		clearWake: (name) => {
			calls.cleared.push(name);
			wakes.splice(wakes.indexOf(name), 1);
		},
		window: (seat) => {
			calls.windows.push(seat);
			return opts.window?.(seat);
		},
		ensureWindow: (seat, cwd) => void calls.ensured.push([seat, cwd]),
		sendText: async (seat, text) => void calls.sent.push([seat, text]),
		sessionReadable: () => opts.sessionError,
		alert: async (text) => {
			calls.alerts.push(text);
			if (opts.rejectAlerts) throw new Error("chatd refused the alert");
		},
		now: () => clock.now(),
	};
	return {
		root,
		io,
		calls,
		wakes,
		advance: (ms) => clock.advance(ms),
		now: () => clock.now(),
		state: () => JSON.parse(readFileSync(statePath(root), "utf8")).seats,
		pass: () => superviseOnce(io, { root, permanent: opts.permanent ?? [] }),
	};
}

describe("the cache root and the socket", () => {
	it("C1 — the root is ~/.cache/seat-supervisor unless the env says otherwise", () => {
		expect(seatSupervisorDir({}, "/home/x")).toBe("/home/x/.cache/seat-supervisor");
		expect(seatSupervisorDir({ SEAT_SUPERVISOR_DIR: "/tmp/elsewhere" }, "/home/x")).toBe("/tmp/elsewhere");
		expect(() => seatSupervisorDir({ SEAT_SUPERVISOR_DIR: "" }, "/home/x")).toThrow(/is empty/);
	});

	it("C2 — a socket that is not there throws naming it, not a bare ENOENT", async () => {
		await expect(chatdRequest("/nonexistent/seat-sup-c2.sock", { verb: "who" })).rejects.toThrow(/chatd who on \/nonexistent\/seat-sup-c2\.sock/);
	});

	it("C3 — a failed start is retried on the next pass once the grace has passed", async () => {
		const root = mkdtempSync(join(tmpdir(), "seat-sup-retry-"));
		roots.push(root);
		const sent: string[] = [];
		const alerts: string[] = [];
		const clock = fakeClock(1_000);
		let failing = true;
		const io: SupervisorIo = {
			seats: async () => [piSeat("alpha", "s1")],
			wakeFiles: () => [],
			clearWake: () => {},
			window: () => undefined,
			ensureWindow: () => void (failing ? (() => { throw new Error("tmux new-session failed"); })() : undefined),
			sendText: async (seat, text) => void sent.push(text),
			sessionReadable: () => undefined,
			alert: async (text) => void alerts.push(text),
			now: () => clock.now(),
		};
		await superviseOnce(io, { root, permanent: ["alpha"] });
		expect(alerts).toHaveLength(1);
		expect(sent).toEqual([]);
		failing = false;
		clock.advance(GRACE_MS + 1);
		await superviseOnce(io, { root, permanent: ["alpha"] });
		expect(sent).toEqual(["pi --session s1"]);
	});

	it("S20 — a failed start is retried inside the grace", async () => {
		const root = mkdtempSync(join(tmpdir(), "seat-sup-retry-inside-"));
		roots.push(root);
		const sent: string[] = [];
		const clock = fakeClock(1_000);
		let failing = true;
		const io: SupervisorIo = {
			seats: async () => [piSeat("alpha", "s1")],
			wakeFiles: () => [],
			clearWake: () => {},
			window: () => undefined,
			ensureWindow: () => {
				if (failing) throw new Error("tmux new-session failed");
			},
			sendText: async (_seat, text) => void sent.push(text),
			sessionReadable: () => undefined,
			alert: async () => {},
			now: () => clock.now(),
		};
		await superviseOnce(io, { root, permanent: ["alpha"] });
		expect(sent).toEqual([]);
		failing = false;
		clock.advance(GRACE_MS - 1);
		await superviseOnce(io, { root, permanent: ["alpha"] });
		expect(sent).toEqual(["pi --session s1"]);
	});

	it("C4 — a state file that is not JSON is quarantined with its bytes, alerts once, then leaves fresh state", async () => {
		const fx = decisionFixture();
		const text = "{not json\n";
		writeFileSync(statePath(fx.root), text);
		expect((await fx.pass()).join("\n")).toContain("cannot read its state");
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("not JSON");
		expect(readFileSync(quarantine(fx.root, "not-JSON"), "utf8")).toBe(text);
		expect(fx.state()).toEqual({});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});

	it("C5 — a state file with no seats table is quarantined with its bytes, alerts once, then leaves fresh state", async () => {
		const fx = decisionFixture();
		const text = '{"rows":{}}\n';
		writeFileSync(statePath(fx.root), text);
		expect((await fx.pass()).join("\n")).toContain("cannot read its state");
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("no seats table");
		expect(readFileSync(quarantine(fx.root, "no-seats-table"), "utf8")).toBe(text);
		expect(fx.state()).toEqual({});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});

	it("C7 — a seats array is quarantined: one alert, then a quiet pass", async () => {
		const fx = decisionFixture();
		const text = '{"seats":[]}\n';
		writeFileSync(statePath(fx.root), text);
		expect((await fx.pass()).join("\n")).toContain("cannot read its state");
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("no seats table");
		expect(readFileSync(quarantine(fx.root, "no-seats-table"), "utf8")).toBe(text);
		expect(fx.state()).toEqual({});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});

	it("C6 — an unreadable state file alerts once, then leaves fresh state", async () => {
		const fx = decisionFixture();
		mkdirSync(statePath(fx.root));
		expect((await fx.pass()).join("\n")).toContain("cannot read its state");
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("cannot read");
		expect(fx.state()).toEqual({});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});
});

describe("permanent seats", () => {
	it("T1 — the union of lanes, triage seats and extras, each name once", () => {
		const all = [...Object.values(LANES).flat(), ...Object.keys(TRIAGE_SEATS), ...PERMANENT_EXTRA];
		expect(PERMANENT_SEATS).toEqual([...new Set(all)]);
		// Two lanes naming one lane seat is the case the roster's dedupe exists for.
		expect(permanentSeats({ a: ["x", "y"], b: ["y"] }, { y: {}, z: {} }, ["z", "w"])).toEqual(["x", "y", "z", "w"]);
	});

	it("T2 — no project seat is permanent", () => {
		for (const name of ["release-ci", "pi-config-qa"]) expect(PERMANENT_SEATS).not.toContain(name);
	});

	it("T3 — the roster extra is one pi seat; the Claude seats are the alert-only integrators", () => {
		expect(PERMANENT_EXTRA).toEqual(["pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae"]);
		expect(CLAUDE_SEATS).toEqual([...new Set(Object.values(INTEGRATORS))]);
		for (const name of Object.values(INTEGRATORS)) expect(PERMANENT_SEATS).not.toContain(name);
		for (const name of CLAUDE_SEATS) expect(PERMANENT_SEATS).not.toContain(name);
	});

	it("T4 — a new integrator becomes an alert-only seat and is never started", async () => {
		// Import a copy of the source with one more integrator: the module's own derivation decides,
		// not a list written in the test (the same copy technique as tests/git-fetch-module-identity.test.ts).
		const source = readFileSync(join(REPO, "extensions", "lib", "triage-seats.ts"), "utf8");
		const start = source.indexOf("export const INTEGRATORS");
		const close = source.indexOf("\n};", start);
		if (start < 0 || close < 0) throw new Error("no INTEGRATORS table in extensions/lib/triage-seats.ts");
		const dir = mkdtempSync(join(tmpdir(), "seat-sup-integrators-"));
		roots.push(dir);
		const copy = join(dir, "triage-seats.ts");
		writeFileSync(copy, `${source.slice(0, close)}\n\t"new-repo": "new-claude",\n\t"other-repo": "rokusho",${source.slice(close)}`);
		const derived = (await import(copy)).CLAUDE_SEATS as readonly string[];
		// The added name is last; an integrator already named by another repo stays once, in place.
		expect(derived).toEqual([...CLAUDE_SEATS, "new-claude"]);

		const fx = decisionFixture({
			rows: [
				...derived.filter((name) => name !== "new-claude").map((name) => piSeat(name, `s-${name}`, { kind: "claude", online: true })),
				piSeat("new-claude", "s-new", { kind: "claude" }),
			],
			permanent: derived,
		});
		expect(await fx.pass()).toEqual(["seat-supervisor: alerted the owner: new-claude is down; it is a claude seat, so start it yourself"]);
		expect(fx.calls.alerts).toEqual(["new-claude is down; it is a claude seat, so start it yourself"]);
		expect(fx.calls.ensured).toEqual([]);
		expect(fx.calls.sent).toEqual([]);
	});
});

describe("superviseOnce — seat and alert rules", () => {
	it("S1 — a down permanent pi seat with no wake file is started on its session", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "s1")], permanent: ["alpha"] });
		expect(await fx.pass()).toEqual([]);
		expect(fx.calls.ensured).toEqual([["alpha", "/work/alpha"]]);
		expect(fx.calls.sent).toEqual([["alpha", "pi --session s1"]]);
		expect(fx.state().alpha).toMatchObject({ startedAt: 1_000, command: "pi --session s1" });
		expect(fx.state().alpha.error).toBeUndefined();
	});

	it("S2 — a down non-permanent seat with no wake file gets nothing", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "s1")] });
		expect(await fx.pass()).toEqual([]);
		expect(fx.calls).toEqual({ ensured: [], sent: [], windows: [], alerts: [], cleared: [] });
		expect(existsSync(statePath(fx.root))).toBe(true);
		expect(fx.state()).toEqual({});
	});

	it("S3 — a woken down seat starts and says so once", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "s1")], wakes: ["alpha"] });
		const lines = await fx.pass();
		expect(fx.calls.sent).toEqual([["alpha", "pi --session s1"]]);
		expect(fx.calls.alerts).toEqual(["alpha was down, starting it with pi --session s1"]);
		expect(lines).toEqual(["seat-supervisor: alerted the owner: alpha was down, starting it with pi --session s1"]);
	});

	it("S4 — two passes before a pi pane appears send the command once", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "s1")], permanent: ["alpha"] });
		await fx.pass();
		await fx.pass();
		expect(fx.calls.sent).toEqual([["alpha", "pi --session s1"]]);
		expect(fx.calls.ensured).toHaveLength(1);
	});

	it("S5 — a pi pane already in main:<seat> gets no start and no window work", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			permanent: ["alpha"],
			window: (seat) => ({ pane: `%${seat}`, command: "pi", path: "/work/alpha" }),
		});
		await fx.pass();
		expect(fx.calls.sent).toEqual([]);
		expect(fx.calls.ensured).toEqual([]);
		expect(fx.calls.alerts).toEqual([]);
	});

	it("S6 — an online seat loses its state entry and its wake file", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1", { online: true })],
			wakes: ["alpha"],
			seed: { alpha: { startedAt: 1_000, command: "pi --session s1" } },
		});
		expect(await fx.pass()).toEqual(["seat-supervisor: alpha is online"]);
		expect(fx.calls.cleared).toEqual(["alpha"]);
		expect(fx.wakes).toEqual([]);
		expect(fx.state()).toEqual({});
		expect(fx.calls.alerts).toEqual([]);
	});

	it("S7 — after the grace the owner hears once, then no sooner than 30 minutes", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			permanent: ["alpha"],
			seed: { alpha: { startedAt: 1_000, command: "pi --session s1" } },
			window: (seat) => ({ pane: `%${seat}`, command: "pi", path: "/work/alpha" }),
			now: 1_000 + GRACE_MS + 1,
		});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("alpha");
		expect(fx.calls.alerts[0]).toContain("pi --session s1");
		expect(fx.calls.alerts[0]).toContain("no wake file");
		const early = ALERT_REPEAT_MS - 60_000;
		const late = ALERT_REPEAT_MS + 60_000;
		fx.advance(early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		fx.advance(late - early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(2);
	});

	it("S8 — an unreadable session file alerts with the seat, command and error, then repeats", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			permanent: ["alpha"],
			sessionError: "session.json: ENOENT",
		});
		await fx.pass();
		expect(fx.calls.sent).toEqual([]);
		expect(fx.state().alpha.error).toBe("session.json: ENOENT");
		expect(fx.calls.alerts).toHaveLength(1);
		for (const text of fx.calls.alerts) {
			expect(text).toContain("alpha");
			expect(text).toContain("pi --session s1");
			expect(text).toContain("ENOENT");
		}
		const alertAt = fx.state().alpha.alertedAt!;
		const early = ALERT_REPEAT_MS - 60_000;
		const late = ALERT_REPEAT_MS + 60_000;
		fx.advance(alertAt - fx.now() + early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		fx.advance(late - early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(2);
	});

	it("S9 — a permanent name with no who row alerts once, never starts", async () => {
		const fx = decisionFixture({ permanent: ["missing"] });
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("missing");
		expect(fx.calls.sent).toEqual([]);
		expect(fx.state().missing.noSessionAlerted).toBe(true);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});

	it("S10 — a pi row with no session id alerts once and starts nothing", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "")], permanent: ["alpha"] });
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("alpha");
		expect(fx.calls.sent).toEqual([]);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
	});

	it("S11 — a down permanent Claude seat alerts and is never started", async () => {
		const fx = decisionFixture({
			rows: [piSeat("vps-setup", "s-claude", { kind: "claude" })],
			permanent: ["vps-setup"],
		});
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("vps-setup is down; it is a claude seat");
		expect(fx.calls.sent).toEqual([]);
		expect(fx.calls.ensured).toEqual([]);
	});

	it("S12 — a down non-permanent Claude seat with no wake file gets nothing", async () => {
		const fx = decisionFixture({ rows: [piSeat("other-claude", "s-claude", { kind: "claude" })] });
		await fx.pass();
		expect(fx.calls).toEqual({ ensured: [], sent: [], windows: [], alerts: [], cleared: [] });
	});

	it("S14 — a pi pane plus a recorded start error alerts with the error and starts nothing", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			permanent: ["alpha"],
			window: (seat) => ({ pane: `%${seat}`, command: "pi", path: "/work/alpha" }),
			seed: { alpha: { startedAt: 1_000, command: "pi --session s1", error: "session.json: ENOENT" } },
			now: 1_000 + GRACE_MS + 1,
		});
		await fx.pass();
		expect(fx.calls.sent).toEqual([]);
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("alpha could not start");
		expect(fx.calls.alerts[0]).toContain("ENOENT");
		const alertedAt = fx.state().alpha.alertedAt!;
		const early = ALERT_REPEAT_MS - 60_000;
		const late = ALERT_REPEAT_MS + 60_000;
		fx.advance(alertedAt - fx.now() + early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		fx.advance(late - early);
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(2);
	});

	it("S15 — a pi row with no cwd alerts and starts nothing", async () => {
		const fx = decisionFixture({ rows: [piSeat("alpha", "s1", { cwd: "" })], permanent: ["alpha"] });
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("no cwd");
		expect(fx.calls.ensured).toEqual([]);
		expect(fx.calls.sent).toEqual([]);
	});

	it("S16 — a sendText that throws is the start's error, alerted with its text", async () => {
		const root = mkdtempSync(join(tmpdir(), "seat-sup-send-"));
		roots.push(root);
		const alerts: string[] = [];
		const io: SupervisorIo = {
			seats: async () => [piSeat("alpha", "s1")],
			wakeFiles: () => [],
			clearWake: () => {},
			window: () => undefined,
			ensureWindow: () => {},
			sendText: async () => {
				throw new Error("pi did not start in main:alpha");
			},
			sessionReadable: () => undefined,
			alert: async (text) => void alerts.push(text),
			now: () => 1_000,
		};
		await superviseOnce(io, { root, permanent: ["alpha"] });
		expect(alerts).toHaveLength(1);
		expect(alerts[0]).toContain("alpha could not start: pi --session s1");
		expect(alerts[0]).toContain("did not start in main:alpha");
	});

	it("S17 — a woken non-pi seat alerts and starts nothing", async () => {
		const fx = decisionFixture({ rows: [piSeat("other-claude", "s-c", { kind: "claude" })], wakes: ["other-claude"] });
		await fx.pass();
		expect(fx.calls.alerts).toHaveLength(1);
		expect(fx.calls.alerts[0]).toContain("it is a claude seat");
		expect(fx.calls.sent).toEqual([]);
	});

	it("S18 — a state write that fails throws after the alert it already sent", async () => {
		const root = mkdtempSync(join(tmpdir(), "seat-sup-state-"));
		roots.push(root);
		// A read-only root blocks the rename. The target's own mode would not: rename ignores it.
		writeFileSync(statePath(root), '{"seats":{}}\n');
		chmodSync(root, 0o500);
		const alerts: string[] = [];
		const io: SupervisorIo = {
			seats: async () => [],
			wakeFiles: () => [],
			clearWake: () => {},
			window: () => undefined,
			ensureWindow: () => {},
			sendText: async () => {},
			sessionReadable: () => undefined,
			alert: async (text) => void alerts.push(text),
			now: () => 1_000,
		};
		chmodSync(statePath(root), 0o400);
		try {
			await expect(superviseOnce(io, { root, permanent: ["missing"] })).rejects.toThrow(/EACCES|EPERM|EISDIR/);
			expect(alerts).toHaveLength(1);
			expect(readFileSync(statePath(root), "utf8")).toBe('{"seats":{}}\n');
		} finally {
			chmodSync(root, 0o700);
		}
	});

	it("S21 — a read-only state file is replaced by rename, not truncated", async () => {
		const root = mkdtempSync(join(tmpdir(), "seat-sup-atomic-"));
		roots.push(root);
		const file = statePath(root);
		writeFileSync(file, `${JSON.stringify({ seats: { old: { startedAt: 1 } } }, null, 2)}\n`);
		chmodSync(file, 0o400);
		const io: SupervisorIo = {
			seats: async () => [piSeat("alpha", "s1")],
			wakeFiles: () => [],
			clearWake: () => {},
			window: () => undefined,
			ensureWindow: () => {},
			sendText: async () => {},
			sessionReadable: () => undefined,
			alert: async () => {},
			now: () => 1_000,
		};
		try {
			expect(await superviseOnce(io, { root, permanent: ["alpha"] })).toEqual([]);
			const seats = JSON.parse(readFileSync(file, "utf8")).seats;
			expect(seats.old).toMatchObject({ startedAt: 1 });
			expect(seats.alpha).toMatchObject({ startedAt: 1_000, command: "pi --session s1" });
			expect(existsSync(`${file}.${process.pid}.tmp`)).toBe(false);
		} finally {
			chmodSync(file, 0o600);
		}
	});

	it("S22 — two down permanent seats both start in roster order", async () => {
		// The who rows are in the reverse of the roster order: the roster decides the order of actions.
		const fx = decisionFixture({
			rows: [piSeat("beta", "s2"), piSeat("alpha", "s1")],
			permanent: ["alpha", "beta"],
		});
		expect(await fx.pass()).toEqual([]);
		expect(fx.calls.sent).toEqual([["alpha", "pi --session s1"], ["beta", "pi --session s2"]]);
		expect(fx.calls.ensured).toEqual([["alpha", "/work/alpha"], ["beta", "/work/beta"]]);
		expect(Object.keys(fx.state())).toEqual(["alpha", "beta"]);
		expect(fx.state().alpha.startedAt).toBe(1_000);
		expect(fx.state().beta.startedAt).toBe(1_000);
		expect(fx.calls.alerts).toEqual([]);
	});

	it("S23 — one pass starts a woken seat and alerts for a seat with no who row", async () => {
		const fx = decisionFixture({
			rows: [piSeat("beta", "s2")],
			wakes: ["beta"],
			permanent: ["missing"],
		});
		const lines = await fx.pass();
		expect(fx.calls.sent).toEqual([["beta", "pi --session s2"]]);
		expect(fx.calls.alerts).toHaveLength(2);
		expect(fx.calls.alerts[0]).toContain("missing");
		expect(fx.calls.alerts[1]).toContain("beta was down, starting it");
		expect(lines).toEqual(["seat-supervisor: alerted the owner: missing is down and chatd has no session row for it; start it yourself",
			"seat-supervisor: alerted the owner: beta was down, starting it with pi --session s2"]);
		expect(Object.keys(fx.state())).toEqual(["missing", "beta"]);
	});

	it("S24 — a seat both permanent and woken gets one decision, one start and one alert", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			wakes: ["alpha"],
			permanent: ["alpha"],
		});
		await fx.pass();
		expect(fx.calls.windows).toEqual(["alpha"]);
		expect(fx.calls.sent).toEqual([["alpha", "pi --session s1"]]);
		expect(fx.calls.alerts).toEqual(["alpha was down, starting it with pi --session s1"]);
		expect(Object.keys(fx.state())).toEqual(["alpha"]);
	});

	it("S19 — a seat that is inside its grace clears the once-only flag without a start", async () => {
		const fx = decisionFixture({
			rows: [piSeat("alpha", "s1")],
			permanent: ["alpha"],
			window: (seat) => ({ pane: `%${seat}`, command: "pi", path: "/work/alpha" }),
			seed: { alpha: { noSessionAlerted: true, startedAt: 1_000, command: "pi --session s1" } },
			now: 1_500,
		});
		await fx.pass();
		expect(fx.calls.sent).toEqual([]);
		expect(fx.state().alpha.noSessionAlerted).toBeUndefined();
	});

	it("S13 — a rejected alert is a journal line; the pass writes state and exits 0", async () => {
		const fx = decisionFixture({ permanent: ["missing"], rejectAlerts: true });
		const lines = await fx.pass();
		expect(lines).toContain("seat-supervisor: the owner alert failed: chatd refused the alert");
		expect(fx.state().missing.noSessionAlerted).toBe(true);
	});
});

interface SeatFixture {
	root: string;
	chatd: FakeChatd;
	cache: string;
	tmuxDir: string;
	binDir: string;
	startLog: string;
	stubErrors(): string[];
	pass(extra?: Record<string, string | undefined>): Promise<{ code: number; out: string; err: string }>;
	stub(session: string): ReturnType<typeof Bun.spawn>;
	/** The pane-event source; reading it on a fixture with no tmux server throws. */
	watch: TmuxWatch;
	waitSeat(name: string, online: boolean): Promise<void>;
	startInPane(seat: string, command: string): void;
	waitForPane(seat: string, command: string): Promise<void>;
	waitStarts(count: number): Promise<string[]>;
	starts(): string[];
	state(): Record<string, SeatState>;
	tmux(args: string[]): { code: number; out: string; err: string };
}

async function seatFixture(opts: {
	seats: FakeSeat[];
	sessions: Record<string, string>;
	wake?: string[];
	windows?: string[];
	hello?: boolean;
	refuseWho?: boolean;
	onWho?: () => void;
	seed?: Record<string, SeatState>;
	stateText?: string;
	sessionFileIsDirectory?: boolean;
	staleTmuxSocket?: boolean;
}): Promise<SeatFixture> {
	const root = mkdtempSync(join(tmpdir(), "seat-sup-e2e-"));
	roots.push(root);
	const cache = join(root, "cache");
	mkdirSync(cache, { recursive: true });
	const wake = wakeDir(cache);
	if (opts.wake) {
		mkdirSync(wake, { recursive: true });
		for (const name of opts.wake) writeFileSync(join(wake, name), "");
	}
	const tmuxDir = join(root, "tmux");
	mkdirSync(tmuxDir, { recursive: true });
	if (opts.staleTmuxSocket) {
		const uid = process.getuid();
		if (uid === undefined) throw new Error("a stale tmux socket needs a unix uid");
		const socketDir = join(tmuxDir, `tmux-${uid}`);
		mkdirSync(socketDir, { recursive: true, mode: 0o700 });
		writeFileSync(join(socketDir, "default"), "", { mode: 0o600 });
	}
	const home = join(root, "home");
	const work = join(root, "work");
	const binDir = join(home, "bin");
	mkdirSync(work, { recursive: true });
	mkdirSync(binDir, { recursive: true });
	// A bare shell with no rc runs zsh's new-user menu, which is a prompt no line editor reads keys
	// for: the seat windows of a real box have a configured shell, and the fixture's must too.
	writeFileSync(join(home, ".zshrc"), "# the fixture shell runs a plain prompt\n");
	const startLog = join(root, "starts.log");
	writeFileSync(startLog, "");
	const sessionFile = join(root, "session.log");
	if (opts.sessionFileIsDirectory) mkdirSync(sessionFile, { recursive: true });
	else writeFileSync(sessionFile, "{}\n");
	const named = new Set(opts.seats.map((s) => s.name));
	const seats = [
		...opts.seats.map((s) => ({ ...s, cwd: work, sessionFile: s.sessionFile === undefined ? undefined : s.sessionFile === "" ? "" : sessionFile })),
		...[...PERMANENT_SEATS, ...CLAUDE_SEATS].filter((name) => !named.has(name)).map((name) => ({
			name,
			kind: "pi",
			online: true,
			session: `online-${name}`,
			cwd: work,
			sessionFile: sessionFile,
		})),
	];
	const chatd = await startFakeChatd(join(root, "chatd"), seats, { refuseWho: opts.refuseWho, onWho: opts.onWho });
	teardown.push(() => chatd.stop());
	const stubEnv = writeSeatStub({ binDir, socket: chatd.socket, sessions: opts.sessions, startLog, hello: opts.hello });
	if (opts.stateText !== undefined) writeFileSync(statePath(cache), opts.stateText);
	else if (opts.seed !== undefined) writeFileSync(statePath(cache), `${JSON.stringify({ seats: opts.seed }, null, 2)}\n`);
	let tmuxWatch: TmuxWatch | undefined;
	teardown.push(() => {
		tmuxWatch?.stop();
		Bun.spawnSync(["tmux", "-f", "/dev/null", "kill-server"], { stdout: "ignore", stderr: "ignore", env: chatdEnv(chatd, { ...stubEnv, TMUX_TMPDIR: tmuxDir, TMUX: undefined }) });
	});
	const env: NodeJS.ProcessEnv = chatdEnv(chatd, {
		...stubEnv,
		HOME: home,
		SEAT_SUPERVISOR_DIR: cache,
		TMUX_TMPDIR: tmuxDir,
		TMUX: undefined,
		XDG_RUNTIME_DIR: join(root, "no-runtime"),
		PATH: `${binDir}:${process.env.PATH}`,
	});
	const tmux = (args: string[]) => {
		const p = Bun.spawnSync(["tmux", "-f", "/dev/null", ...args], { env, stdout: "pipe", stderr: "pipe" });
		return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
	};
	if (opts.windows) {
		const main = tmux(["new-session", "-d", "-s", "main", "-n", "main", "-c", work, "sh"]);
		if (main.code !== 0) throw new Error(`fixture tmux new-session: ${main.err}`);
		for (const name of opts.windows) {
			const r = tmux(["new-window", "-d", "-t", "main:", "-n", name, "-c", work]);
			if (r.code !== 0) throw new Error(`fixture tmux new-window ${name}: ${r.err}`);
		}
		const watch = watchTmux({ env, session: "main" });
		tmuxWatch = watch;
		// The client is attached and subscribed before a row can act on a pane.
		await watch.command("main", "sh");
	}
	const requireWatch = (): TmuxWatch => {
		if (tmuxWatch === undefined) throw new Error(`fixture ${root} has no tmux watch`);
		return tmuxWatch;
	};
	const starts = () => (existsSync(startLog) ? readFileSync(startLog, "utf8").trim().split("\n").filter(Boolean) : []);
	const startWatchers = new Set<FSWatcher>();
	const closeStartWatchers = (): void => {
		for (const watcher of startWatchers) {
			watcher.close();
			startWatchers.delete(watcher);
		}
	};
	teardown.push(closeStartWatchers);
	const children: ReturnType<typeof Bun.spawn>[] = [];
	const errors: string[] = [];
	return {
		root,
		chatd,
		cache,
		tmuxDir,
		binDir,
		startLog,
		pass: async (extra = {}) => {
			const p = Bun.spawn([join(REPO, "bin", "supervise-seats")], {
				cwd: REPO,
				env: chatdEnv(chatd, { ...stubEnv, ...extra, HOME: home, SEAT_SUPERVISOR_DIR: cache, TMUX_TMPDIR: tmuxDir, TMUX: undefined, XDG_RUNTIME_DIR: join(root, "no-runtime"), PATH: `${binDir}:${process.env.PATH}` }),
				stdout: "pipe",
				stderr: "pipe",
			});
			const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
			return { code, out, err };
		},
		stub: (session) => {
			const child = Bun.spawn([join(binDir, "pi"), "--session", session], { env, stdout: "pipe", stderr: "pipe" });
			children.push(child);
			teardown.push(() => void child.kill("SIGTERM"));
			void new Response(child.stderr).text().then((text) => errors.push(text));
			return child;
		},
		get watch() {
			return requireWatch();
		},
		waitSeat: (name, online) => chatd.watchSeat(name, online),
		startInPane: (seat, command) => {
			tmux(["send-keys", "-t", `main:${seat}`, "Enter"]);
			tmux(["send-keys", "-t", `main:${seat}`, "-l", command]);
			tmux(["send-keys", "-t", `main:${seat}`, "Enter"]);
		},
		waitForPane: (seat, command) => requireWatch().command(seat, command),
		waitStarts: (count) =>
			new Promise<string[]>((resolve, reject) => {
				const first = starts();
				if (first.length >= count) {
					resolve(first);
					return;
				}
				let settled = false;
				let watcher: FSWatcher;
				const finish = (lines: string[]): void => {
					if (settled) return;
					settled = true;
					watcher.close();
					startWatchers.delete(watcher);
					resolve(lines);
				};
				watcher = watchFs(root, () => {
					const lines = starts();
					if (lines.length >= count) finish(lines);
				});
				watcher.on("error", (error) => {
					if (settled) return;
					settled = true;
					watcher.close();
					startWatchers.delete(watcher);
					reject(error);
				});
				startWatchers.add(watcher);
				const sinceEntry = starts();
				if (sinceEntry.length >= count) finish(sinceEntry);
			}),
		starts,
		state: () => JSON.parse(readFileSync(statePath(cache), "utf8")).seats as Record<string, SeatState>,
		stubErrors: () => [...errors],
		tmux,
	};
}

describe("bin/supervise-seats — acceptance", () => {
	it("A1 — a killed permanent seat starts again on the same session id", async () => {
		const fx = await seatFixture({
			seats: [{ name: "delta", kind: "pi", online: false, session: "s-delta", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-delta": "delta" },
			windows: ["delta"],
		});
		const first = fx.stub("s-delta");
		await fx.waitSeat("delta", true);
		first.kill("SIGTERM");
		await first.exited;
		fx.chatd.markOffline("s-delta");
		await fx.waitSeat("delta", false);
		writeFileSync(fx.startLog, "");
		const pass = await fx.pass();
		expect(pass.err).toBe("");
		expect(pass.code).toBe(0);
		expect(await fx.waitStarts(1)).toEqual(["s-delta"]);
		await fx.waitSeat("delta", true);
	});

	it("A2 — a woken named seat starts, alerts once, and loses its wake file when online", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
		});
		const first = await fx.pass();
		expect(first.err).toBe("");
		expect(first.code).toBe(0);
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
		expect(fx.chatd.alerts.some((text) => text.includes("alpha") && text.includes("pi --session s-alpha"))).toBe(true);
		await fx.waitSeat("alpha", true);
		expect(existsSync(join(wakeDir(fx.cache), "alpha"))).toBe(true);
		const second = await fx.pass();
		expect(second.code).toBe(0);
		expect(existsSync(join(wakeDir(fx.cache), "alpha"))).toBe(false);
		expect(second.out).toContain("seat-supervisor: alpha is online");
	});

	it("A3 — the same seat with no wake file is left alone", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.starts()).toEqual([]);
		expect(fx.chatd.requests.map((r) => r.verb)).toEqual(["who"]);
		// No session and no window: a start would leave one behind before the stub could log.
		expect(fx.tmux(["list-panes", "-a", "-F", "#{session_name}"]).out).toBe("");
	});

	it("L1 — a stale 0600 tmux socket from a dead server is no server: the seat still starts", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			staleTmuxSocket: true,
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(pass.err).toBe("");
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
	});

	it("A4 — the grace holds a second start when the pane is gone between passes", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			hello: false,
		});
		expect((await fx.pass()).code).toBe(0);
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
		const startedAt = fx.state().alpha.startedAt;
		expect(startedAt).toBeNumber();
		expect(fx.tmux(["kill-window", "-t", "main:alpha"]).code).toBe(0);
		expect((await fx.pass()).code).toBe(0);
		expect(fx.starts()).toEqual(["s-alpha"]);
		expect(fx.state().alpha.startedAt).toBe(startedAt);
	});

	it("A10 — a who row that names no session file is no check: the seat starts", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(pass.err).toBe("");
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
		expect(fx.chatd.alerts.some((text) => text.includes("could not start"))).toBe(false);
	});

	it("A14 — an empty session file is no check: the seat starts", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(pass.err).toBe("");
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
		expect(fx.chatd.alerts.some((text) => text.includes("not readable"))).toBe(false);
	});

	it("A13 — an unreadable session file alerts with the read error and starts nothing", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			sessionFileIsDirectory: true,
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("alpha could not start: pi --session s-alpha");
		expect(fx.chatd.alerts[0]).toContain("not readable");
		expect(fx.starts()).toEqual([]);
	});

	it("A11 — a shell that never runs the command is the start's error, not a silence", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			windows: [],
		});
		// This shell has no stub on PATH: it prints "not found" and stays a shell, so the
		// confirmation after typing throws instead of reporting a start nobody saw.
		expect(fx.tmux(["new-window", "-d", "-t", "main:", "-n", "alpha", "-c", join(fx.root, "work"), "env", `PATH=${dirname(process.execPath)}:/usr/bin:/bin`, "sh"]).code).toBe(0);
		await fx.waitForPane("alpha", "sh");
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.starts()).toEqual([]);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("did not start in main:alpha");
	});

	it("A15 — a pane with no prompt gets no keys typed and alerts with that failure", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			windows: [],
		});
		// `sh` with an empty PS1 shows no prompt and reads what is typed, so the wait must fail.
		expect(fx.tmux(["new-window", "-d", "-t", "main:", "-n", "alpha", "-c", join(fx.root, "work"), "env", "PS1=", "sh"]).code).toBe(0);
		await fx.waitForPane("alpha", "sh");
		expect(fx.tmux(["capture-pane", "-p", "-t", "main:alpha"]).out.trim()).toBe("");
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.starts()).toEqual([]);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("no shell prompt");
	});

	it("A16 — a pane that only looks prompted gets no keys typed and names the program and cwd", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			windows: [],
		});
		// A program that prints a line then sleeps makes a non-empty pane that looks prompted.
		const program = join(fx.root, "noisy-sleeper");
		writeFileSync(program, "#!/bin/sh\necho fake-prompt\nexec sleep 60\n", { mode: 0o755 });
		expect(fx.tmux(["new-window", "-d", "-t", "main:", "-n", "alpha", "-c", join(fx.root, "work"), program]).code).toBe(0);
		await fx.waitForPane("alpha", "sleep");
		const watch = fx.watch;
		await watch.output("alpha", "fake-prompt");
		expect(fx.tmux(["capture-pane", "-p", "-t", "main:alpha"]).out).toContain("fake-prompt");
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.starts()).toEqual([]);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("sleep");
		expect(fx.chatd.alerts[0]).toContain(join(fx.root, "work"));
	});

	it("A17 — a non-shell pane in another cwd is reported, never repaired: no keys, one alert naming both paths", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			windows: [],
		});
		expect(fx.tmux(["new-window", "-d", "-t", "main:", "-n", "alpha", "-c", fx.root, "sh"]).code).toBe(0);
		await fx.waitForPane("alpha", "sh");
		fx.tmux(["send-keys", "-t", "main:alpha", "-l", "exec sleep 60"]);
		fx.tmux(["send-keys", "-t", "main:alpha", "Enter"]);
		await fx.waitForPane("alpha", "sleep");
		expect(fx.tmux(["list-panes", "-a", "-F", "#{window_name}\t#{pane_current_path}"]).out).toContain(`alpha\t${fx.root}`);
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(fx.starts()).toEqual([]);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toBe(
			`alpha could not start: pi --session s-alpha: main:alpha runs sleep in ${fx.root}, not a shell in ${join(fx.root, "work")}; no keys were typed for pi --session s-alpha`,
		);
	});

	it("A12 — a pass with nothing to do says so", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: true, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(pass.out.trim()).toBe("seat-supervisor: nothing to do");
	});

	it("A9 — a held pass lock prints one line and exits 0", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
		});
		mkdirSync(fx.cache, { recursive: true });
		const held = Bun.spawn(["sleep", "20"], { stdout: "ignore", stderr: "ignore", env: childEnv() });
		try {
			writeFileSync(join(fx.cache, "pass.lock"), lockLine(held.pid));
			const pass = await fx.pass();
			expect(pass.code).toBe(0);
			expect(pass.out.trim()).toBe("seat-supervisor: another pass is running");
			expect(fx.starts()).toEqual([]);
			expect(fx.chatd.requests).toEqual([]);
		} finally {
			held.kill("SIGTERM");
			await held.exited;
		}
	});

	it("A8 — a pi pane whose grace has expired gets no second start", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
			hello: false,
			windows: ["alpha"],
			seed: { alpha: { startedAt: 0, command: "pi --session s-alpha", alertedAt: Date.now() } },
		});
		fx.startInPane("alpha", "pi --session s-alpha");
		await fx.waitForPane("alpha", "pi");
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		expect(pass.err).toBe("");
		expect(await fx.waitStarts(1)).toEqual(["s-alpha"]);
		expect(fx.state().alpha.startedAt).toBe(0);
	});

	it("A5 — a down permanent Claude seat alerts; no stub starts", async () => {
		const seat = CLAUDE_SEATS[0];
		const fx = await seatFixture({
			seats: [{ name: seat, kind: "claude", online: false, session: "s-claude", cwd: "/work" }],
			sessions: { "s-claude": seat },
		});
		const pass = await fx.pass();
		expect(pass.err).toBe("");
		expect(pass.code).toBe(0);
		expect(pass.out).toContain(`${seat} is down; it is a claude seat`);
		expect(fx.starts()).toEqual([]);
	});

	it("F1 — a chatd that refuses who is the cannot-start path: one alert, in the journal, exit 1", async () => {
		const fx = await seatFixture({
			seats: [{ name: "delta", kind: "pi", online: false, session: "s-delta", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-delta": "delta" },
			refuseWho: true,
		});
		const pass = await fx.pass();
		expect(pass.code).toBe(1);
		expect(pass.err).toContain("cannot read chatd's roster");
		expect(pass.err).toContain("no registration");
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("cannot read chatd's roster");
		expect(fx.starts()).toEqual([]);
		// No state gate: the roster it could not read is still unread next pass, so it says so again
		// rather than waiting out the 30-minute repeat an answered `who` would observe.
		expect(existsSync(statePath(fx.cache))).toBe(false);
		const again = await fx.pass();
		expect(again.code).toBe(1);
		expect(fx.chatd.alerts).toHaveLength(2);
	});

	it("F2 — a corrupt state file alerts once in the journal, then a pass is quiet", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: true, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			stateText: "{not json\n",
		});
		const first = await fx.pass();
		expect(first.code).toBe(0);
		expect(first.err).toBe("");
		expect(first.out).toContain("cannot read its state");
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.chatd.alerts[0]).toContain("not JSON");
		const second = await fx.pass();
		expect(second.code).toBe(0);
		expect(second.out.trim()).toBe("seat-supervisor: nothing to do");
		expect(fx.chatd.alerts).toHaveLength(1);
	});

	it("F3 — a quarantine the filesystem refuses fails the pass, names the rename error and alerts once", async () => {
		let cache = "";
		// `who` is answered after the lock is taken and before the state is read: the rename
		// then fails on a read-only root without blocking the lock's own files.
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: true, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			stateText: "{not json\n",
			onWho: () => chmodSync(cache, 0o500),
		});
		cache = fx.cache;
		teardown.push(() => chmodSync(fx.cache, 0o700));
		try {
			const pass = await fx.pass();
			expect(pass.code).toBe(1);
			expect(pass.err).toMatch(/EACCES|EPERM/);
			expect(pass.err).toContain("rename");
			expect(fx.chatd.alerts).toHaveLength(1);
			expect(fx.chatd.alerts[0]).toContain("not JSON");
			expect(readFileSync(statePath(fx.cache), "utf8")).toBe("{not json\n");
		} finally {
			chmodSync(fx.cache, 0o700);
		}
	});

	it("A6 — the pass uses the fixture socket and tmux dir, and asks only who then alert", async () => {
		const fx = await seatFixture({
			seats: [{ name: "alpha", kind: "pi", online: false, session: "s-alpha", cwd: "/work", sessionFile: "/work/log" }],
			sessions: { "s-alpha": "alpha" },
			wake: ["alpha"],
		});
		expect(process.env.CHATD_SOCKET).not.toBe(fx.chatd.socket);
		expect(existsSync("/nonexistent/x.sock")).toBe(false);
		const pass = await fx.pass();
		expect(pass.code).toBe(0);
		// The stub's own hello is the seat registering, not the pass asking for anything.
		expect(fx.chatd.requests.filter((r) => r.verb !== "hello").map((r) => r.verb)).toEqual(["who", "alert"]);
		expect(fx.chatd.alerts).toHaveLength(1);
		expect(fx.tmuxDir.startsWith(fx.root)).toBe(true);
	});
});
