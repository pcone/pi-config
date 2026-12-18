/**
 * Each ledger row names its seat, role and work order, written when it is spent (WO-spend-why
 * stage 2: S2a, S2b, S2c, S2d, S2f, S2g). The recorder's hooks are driven on a fake `pi`, so each
 * row's env and session name are set exactly. S2i, the unscrubbed run, is spend-pace-unstamped.test.ts.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { GO_PROVIDER } from "../extensions/lib/quota.ts";
import { installRecorder } from "../extensions/lib/spend-recorder.ts";
import { BAD_NAME_SEAT, recordSpend, UNSTAMPED_SEAT } from "../extensions/lib/spend-pace/index.ts";
import spendPace, { GATE_KEY } from "../extensions/spend-pace.ts";
import { scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";

// `.env.test` sets PI_SUBAGENT_DEPTH=1 for every run; each row sets the env it needs.
const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-recorder-attr-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const SID = "5f1c9b2e-7a3d-4c8e-9b1f-0a2d3e4f5a6b";
const MODEL = "deepseek-v4.1-flash";

type Hook = (...args: any[]) => unknown;

/** A fake pi with a session name. Every handler registered under a name runs, in registration order. */
function fakePi(sessionName: string | undefined) {
	const hooks = new Map<string, Hook[]>();
	const events = new Map<string, Hook[]>();
	const pi = {
		on: (name: string, fn: Hook) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
		events: { on: (name: string, fn: Hook) => events.set(name, [...(events.get(name) ?? []), fn]) },
		getSessionName: () => sessionName,
	};
	const fire = (name: string, ...args: unknown[]): void => {
		for (const fn of hooks.get(name) ?? []) fn(...args);
	};
	const fireEvent = (name: string, ...args: unknown[]): void => {
		for (const fn of events.get(name) ?? []) fn(...args);
	};
	return { pi: pi as unknown as ExtensionAPI, fire, fireEvent };
}

/** Set each env name for one row (undefined unsets it), run the body, restore. */
function withEnv(vars: Record<string, string | undefined>, body: () => void): void {
	const restores = Object.entries(vars).map(([name, value]) => setEnvForRow(name, value));
	try {
		body();
	} finally {
		for (const restore of restores.reverse()) restore();
	}
}

/** A recorder on a fake pi whose session has `sessionName`; `reports` collects each typed error it reports. */
function session(sessionName: string | undefined) {
	const { pi, fire, fireEvent } = fakePi(sessionName);
	const reports: Error[] = [];
	let entries: unknown[] = [];
	const handle = installRecorder(pi, (err) => reports.push(err));
	const ctx = {
		sessionManager: { getSessionId: () => SID, getEntries: () => entries },
		model: { provider: GO_PROVIDER, id: MODEL },
	};
	fire("session_start", {}, ctx);
	return {
		handle,
		reports,
		input: (source: string, text = "hi", mode = "tui") => fire("input", { source, text }, { mode }),
		turn: (cost = 0.1) =>
			fire("message_end", { message: { role: "assistant", provider: GO_PROVIDER, model: MODEL, usage: { cost: { total: cost } } } }),
		compaction: (cost = 0.2) => fireEvent(FLEET_COMPACTION_EVENT, { sessionId: SID, usage: { cost: { total: cost } } }),
		branchSummary: (cost = 0.3) => fire("session_tree", { summaryEntry: { usage: { cost: { total: cost } } }, fromExtension: false }, ctx),
		cacheWarm: (cost = 0.4) => {
			entries = [
				{
					type: "usage",
					kind: "cache_warm",
					provider: GO_PROVIDER,
					model: MODEL,
					timestamp: new Date().toISOString(),
					usage: { cost: { total: cost } },
				},
			];
			handle.scanWarm(ctx as any);
		},
	};
}

interface WrittenRow {
	kind: string;
	cls: string;
	seat: string;
	role: string;
	wo: string | null;
}

/** Every row in `dir`, as written. */
function rowsIn(dir: string): WrittenRow[] {
	const ledger = join(dir, "ledger");
	if (!existsSync(ledger)) return [];
	return readdirSync(ledger)
		.flatMap((file) => readFileSync(join(ledger, file), "utf8").split("\n"))
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as WrittenRow);
}

describe("S2a: a seat turn names the seat", () => {
	it("the session name, slugged, is the seat", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
			session("My Seat").turn();
		});
		expect(rowsIn(dir)).toMatchObject([{ kind: "turn", seat: "my-seat", role: "seat", wo: null }]);
	});

	it("unnamed, the seat is pi-<session id>", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
			session(undefined).turn();
		});
		expect(rowsIn(dir)).toMatchObject([{ seat: `pi-${SID}` }]);
	});

	it("PI_PEER_NAME wins over the session name", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: "given-seat" }, () => {
			session("other name").turn();
		});
		expect(rowsIn(dir)).toMatchObject([{ seat: "given-seat" }]);
	});
});

describe("S2b: a subagent turn writes its seat, role, work order and class, for each kind", () => {
	it("turn, cache_warm, compaction and branch_summary each carry the stamps", () => {
		const dir = tempDir();
		withEnv(
			{
				SPEND_PACE_DIR: dir,
				PI_SUBAGENT_DEPTH: "1",
				PI_SPEND_SEAT: "seat-a",
				PI_SPEND_ROLE: "implement",
				PI_SPEND_WORK_ORDER: "WO-spend-why",
			},
			() => {
				const s = session(undefined);
				s.turn();
				s.cacheWarm();
				s.compaction();
				s.branchSummary();
			},
		);
		const rows = rowsIn(dir);
		expect(rows.map((r) => r.kind).sort()).toEqual(["branch_summary", "cache_warm", "compaction", "turn"]);
		for (const r of rows)
			expect({ seat: r.seat, role: r.role, cls: r.cls, wo: r.wo }).toEqual({
				seat: "seat-a",
				role: "implement",
				cls: "subagent",
				wo: "WO-spend-why",
			});
	});
});

describe("S2c: an unstamped subagent writes unattributed:unstamped and hands its cause to the sink", () => {
	it("each of the four kinds writes the unstamped seat, role subagent, wo null; each reports UnstampedSubagent", () => {
		const dir = tempDir();
		let reports: Error[] = [];
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: "1", PI_SPEND_SEAT: undefined, PI_SPEND_ROLE: undefined, PI_SPEND_WORK_ORDER: undefined }, () => {
			const s = session(undefined);
			s.turn();
			s.cacheWarm();
			s.compaction();
			s.branchSummary();
			reports = s.reports;
		});
		const rows = rowsIn(dir);
		expect(rows.map((r) => r.kind).sort()).toEqual(["branch_summary", "cache_warm", "compaction", "turn"]);
		for (const r of rows)
			expect({ seat: r.seat, role: r.role, cls: r.cls, wo: r.wo }).toEqual({
				seat: UNSTAMPED_SEAT,
				role: "subagent",
				cls: "subagent",
				wo: null,
			});
		expect(reports.map((e) => e.name)).toEqual(["UnstampedSubagent", "UnstampedSubagent", "UnstampedSubagent", "UnstampedSubagent"]);
		expect(reports[0]!.message).toContain("PI_SPEND_SEAT");
	});

	it("a report that throws does not drop the row: the row is written before the report", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: "1", PI_SPEND_SEAT: undefined, PI_SPEND_ROLE: undefined, PI_SPEND_WORK_ORDER: undefined }, () => {
			const { pi, fire } = fakePi(undefined);
			installRecorder(pi, () => {
				throw new Error("notice failed");
			});
			const ctx = { sessionManager: { getSessionId: () => SID, getEntries: () => [] }, model: { provider: GO_PROVIDER, id: MODEL } };
			fire("session_start", {}, ctx);
			expect(() =>
				fire("message_end", { message: { role: "assistant", provider: GO_PROVIDER, model: MODEL, usage: { cost: { total: 0.1 } } } }),
			).toThrow("notice failed");
		});
		expect(rowsIn(dir)).toMatchObject([{ kind: "turn", seat: UNSTAMPED_SEAT }]);
	});

	it("a session name that slugs to nothing writes unattributed:bad-name, role the class, and reports BadSessionName", () => {
		const dir = tempDir();
		let reports: Error[] = [];
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
			const s = session("!!!");
			s.turn();
			reports = s.reports;
		});
		expect(rowsIn(dir)).toEqual([expect.objectContaining({ seat: BAD_NAME_SEAT, role: "seat", cls: "seat", wo: null })]);
		expect(reports.map((e) => e.name)).toEqual(["BadSessionName"]);
	});
});

describe("S2c: the notice reaches the seat's UI once, and the console never", () => {
	it("two unstamped turns call ui.notify once with the cause, and console.warn zero times", () => {
		const dir = tempDir();
		const notes: Array<{ text: string; level: string }> = [];
		const warns: unknown[] = [];
		const realWarn = console.warn;
		console.warn = (...args: unknown[]) => {
			warns.push(args);
		};
		try {
			withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: "1", PI_SPEND_SEAT: undefined, PI_SPEND_ROLE: undefined, PI_SPEND_WORK_ORDER: undefined }, () => {
				const { pi, fire } = fakePi(undefined);
				spendPace(pi);
				const ui = { notify: (text: string, level: string) => notes.push({ text, level }), setStatus: () => undefined };
				const ctx = { ui, hasUI: true, sessionManager: { getSessionId: () => SID, getEntries: () => [] }, model: undefined };
				fire("session_start", {}, ctx);
				const turn = () =>
					fire("message_end", { message: { role: "assistant", provider: GO_PROVIDER, model: MODEL, usage: { cost: { total: 0.1 } } } });
				turn();
				turn();
				fire("session_shutdown", {}, ctx);
			});
		} finally {
			console.warn = realWarn;
		}
		expect(notes).toHaveLength(1);
		expect(notes[0]).toMatchObject({ level: "error" });
		expect(notes[0]!.text).toContain("PI_SPEND_SEAT");
		expect(warns).toEqual([]);
		expect(rowsIn(dir).map((r) => r.seat)).toEqual([UNSTAMPED_SEAT, UNSTAMPED_SEAT]);
	});
});

describe("the extension's notice names the program once", () => {
	it("a blank SPEND_PACE_DIR is one error notice, with no doubled label", async () => {
		const notes: Array<{ text: string; level: string }> = [];
		const { pi, fire } = fakePi(undefined);
		spendPace(pi);
		const ctx = {
			ui: { notify: (text: string, level: string) => notes.push({ text, level }), setStatus: () => undefined },
			hasUI: true,
			sessionManager: { getSessionId: () => SID, getEntries: () => [] },
			model: { provider: GO_PROVIDER, id: MODEL },
		};
		const restore = setEnvForRow("SPEND_PACE_DIR", "");
		try {
			fire("session_start", {}, ctx);
			// `session_start` kicks an async refresh; its rejection is what reports.
			await Bun.sleep(0);
			expect(notes).toHaveLength(1);
			expect(notes[0]).toEqual({ text: "spend pace: SPEND_PACE_DIR is set but empty", level: "error" });
		} finally {
			restore();
			fire("session_shutdown", {}, ctx);
		}
	});

	it("a corrupt anchor.json is one notice, with no doubled label", async () => {
		const dir = tempDir();
		writeFileSync(join(dir, "anchor.json"), "{}");
		const notes: Array<{ text: string; level: string }> = [];
		const { pi, fire } = fakePi(undefined);
		spendPace(pi);
		const ctx = {
			ui: { notify: (text: string, level: string) => notes.push({ text, level }), setStatus: () => undefined },
			hasUI: true,
			modelRegistry: { getApiKeyForProvider: async () => "sk-test" },
			sessionManager: { getSessionId: () => SID, getEntries: () => [] },
			model: { provider: GO_PROVIDER, id: MODEL },
		};
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		try {
			fire("session_start", {}, ctx);
			await Bun.sleep(20);
			// `anchor.ts` throws its own `spend pace: …`; the notice carries the label once.
			expect(notes).toHaveLength(1);
			expect(notes[0]).toEqual({ text: `spend pace: anchor.json has no \`at\`: ${join(dir, "anchor.json")}`, level: "error" });
		} finally {
			restore();
			fire("session_shutdown", {}, ctx);
		}
	});
});

describe("S2d: recordSpend refuses a row with no seat or no role", () => {
	const base = {
		t: Date.parse("2026-12-04T12:00:00Z"),
		sid: SID,
		cls: "seat" as const,
		model: "m",
		cost: 0.5,
		kind: "turn",
		plan: "opencode-go",
		seat: "seat-a",
		role: "seat",
		wo: null,
	};

	it("an empty seat or role throws naming it and writes nothing", () => {
		const dir = tempDir();
		expect(() => recordSpend(dir, { ...base, seat: "" })).toThrow("no seat");
		expect(() => recordSpend(dir, { ...base, role: "" })).toThrow("no role");
		expect(existsSync(join(dir, "ledger", "2026-12-04.jsonl"))).toBe(false);
	});

	it("a non-finite cost still writes nothing", () => {
		const dir = tempDir();
		expect(() => recordSpend(dir, { ...base, cost: Number.NaN })).toThrow("non-finite");
		expect(existsSync(join(dir, "ledger", "2026-12-04.jsonl"))).toBe(false);
	});
});

describe("S2f: a stamped run is class seat for every input", () => {
	it("typed input and owner mail stay seat when PI_SPEND_SEAT is set", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: "seat-h", PI_SPEND_ROLE: "analysis" }, () => {
			const s = session(undefined);
			s.input("interactive");
			s.turn();
			expect(s.handle.currentClass()).toBe("seat");
			s.input("rpc", "[owner, $e] reply from chat");
			s.turn();
			expect(s.handle.currentClass()).toBe("seat");
		});
		expect(rowsIn(dir).map((r) => r.cls)).toEqual(["seat", "seat"]);
	});

	it("the control: an unstamped top-level session typed at the terminal is owner", () => {
		const dir = tempDir();
		withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
			const s = session("typed");
			s.input("interactive");
			s.turn();
		});
		expect(rowsIn(dir).map((r) => r.cls)).toEqual(["owner"]);
	});

	it("only a TUI interactive source is owner; print, json and rpc modes are seat", () => {
		for (const mode of ["print", "json", "rpc"]) {
			const dir = tempDir();
			withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
				const s = session("scripted");
				s.input("interactive", "Review the landing", mode);
				s.turn();
			});
			expect(rowsIn(dir).map((r) => r.cls)).toEqual(["seat"]);
		}
	});

	it("owner mail is owner in every mode", () => {
		for (const mode of ["tui", "print", "json", "rpc"]) {
			const dir = tempDir();
			withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
				const s = session("scripted");
				s.input("rpc", "[owner, $e] reply from chat", mode);
				s.turn();
			});
			expect(rowsIn(dir).map((r) => r.cls)).toEqual(["owner"]);
		}
	});

	it("the gate is asked for the class the row is written under", () => {
		const dir = tempDir();
		const asked: string[] = [];
		const realGate = (globalThis as Record<string, unknown>)[GATE_KEY];
		(globalThis as Record<string, unknown>)[GATE_KEY] = (_pace: unknown, cls: string) => {
			asked.push(cls);
			return { held: false };
		};
		try {
			withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: "seat-h", PI_SPEND_ROLE: "analysis", PI_PEER_NAME: undefined }, () => {
				const { pi, fire } = fakePi(undefined);
				spendPace(pi);
				const ctx = { model: { provider: GO_PROVIDER, id: MODEL }, sessionManager: { getEntries: () => [] }, ui: {}, hasUI: false };
				fire("input", { source: "interactive", text: "typed" }, { mode: "tui" });
				fire("cache_warming_decision", {}, ctx);
			});
			withEnv({ SPEND_PACE_DIR: dir, PI_SUBAGENT_DEPTH: undefined, PI_SPEND_SEAT: undefined, PI_PEER_NAME: undefined }, () => {
				const { pi, fire } = fakePi("typed");
				spendPace(pi);
				const ctx = { model: { provider: GO_PROVIDER, id: MODEL }, sessionManager: { getEntries: () => [] }, ui: {}, hasUI: false };
				fire("input", { source: "interactive", text: "typed" }, { mode: "tui" });
				fire("cache_warming_decision", {}, ctx);
			});
		} finally {
			(globalThis as Record<string, unknown>)[GATE_KEY] = realGate;
		}
		expect(asked).toEqual(["seat", "owner"]);
	});
});

describe("S2g: the scrub clears the three spend stamps", () => {
	it("PI_SPEND_SEAT, PI_SPEND_ROLE and PI_SPEND_WORK_ORDER are unset by scrubSubagentEnv and restored after", () => {
		const names = ["PI_SPEND_SEAT", "PI_SPEND_ROLE", "PI_SPEND_WORK_ORDER"] as const;
		const before = names.map((n) => [n, process.env[n]] as const);
		try {
			for (const n of names) process.env[n] = `value-of-${n}`;
			const restore = scrubSubagentEnv();
			for (const n of names) expect(process.env[n]).toBeUndefined();
			restore();
			for (const n of names) expect(process.env[n]).toBe(`value-of-${n}`);
		} finally {
			for (const [n, v] of before) {
				if (v === undefined) delete process.env[n];
				else process.env[n] = v;
			}
		}
	});
});
