/**
 * `Finisher` against a stub `Core` and a stub process probe: the branches of
 * the sweeps a real homeserver and process cannot reach on demand (015/41).
 */

import { hostname } from "node:os";
import { describe, expect, it } from "bun:test";
import { Finisher, STALE_MS, isUnnamed } from "../../apps/chatd/finish.ts";
import type { Core } from "../../apps/chatd/types.ts";

const SERVER = "test.local";
const PEERS = "!peers:test.local";
const OTHER = "!other:test.local";
const SUB = "subagent-0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a";
const USER = `@pi-${SUB}:${SERVER}`;
const UNNAMED = "pi-0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a";
const UNNAMED_USER = `@pi-${UNNAMED}:${SERVER}`;
const NOW = 1_000_000_000_000;

type Probe = { exists: (pid: number) => boolean; startToken: (pid: number) => string | null; isZombie: (pid: number) => boolean };
const alive: Probe = { exists: () => true, startToken: () => "tok", isZombie: () => false };

interface Stub {
	finisher: Finisher;
	/** Rooms `@pi-system` kicked the puppet from, in order. */
	kicked: string[];
	stamped: string[];
	logs: string[];
	profiles: Record<string, Record<string, string>>;
	/** Profile writes, in order. */
	writes: string[];
}

/** `profiles` are mutable: a write to a field updates what the next read returns. `failOnce` names a field whose first write throws. */
function stub(
	names: Record<string, string>,
	profiles: Record<string, Record<string, string>>,
	probe: Probe,
	opts: { now?: number; failOnce?: string; registered?: string[]; reads?: (user: string, n: number) => Record<string, string> | undefined } = {},
): Stub {
	const kicked: string[] = [];
	const stamped: string[] = [];
	const logs: string[] = [];
	const writes: string[] = [];
	const reads = new Map<string, number>();
	let failed = false;
	const core = {
		hs: {
			profile: async (user: string) => {
				const n = (reads.get(user) ?? 0) + 1;
				reads.set(user, n);
				return opts.reads?.(user, n) ?? profiles[user];
			},
			joinedRooms: async () => [PEERS, OTHER],
			sync: async () => ({}),
			putAccountData: async () => {},
			kick: async (_as: string, room: string) => void kicked.push(room),
			setProfileField: async (user: string, field: string, value: string) => {
				if (field === opts.failOnce && !failed) {
					failed = true;
					throw new Error(`write of ${field} failed`);
				}
				writes.push(field);
				if (profiles[user]) profiles[user][field] = value;
			},
		},
		systemUser: `@pi-system:${SERVER}`,
		peersRoom: PEERS,
		deps: {},
		now: () => opts.now ?? NOW,
		log: (line: string) => logs.push(line),
		serial: <T>(_key: string, fn: () => Promise<T>) => fn(),
		regByUser: (user: string) => (opts.registered?.includes(user) ? {} : undefined),
		regByName: () => undefined,
		peerNames: async () => new Map(Object.entries(names)),
		stamp: async (user: string) => void stamped.push(user),
	} as unknown as Core;
	return { finisher: new Finisher(core, probe), kicked, stamped, logs, profiles, writes };
}

const watched = { "dev.pi.pid": "4242", "dev.pi.pid_start": "tok", "dev.pi.kind": "subagent", "dev.pi.cwd": "/w", "dev.pi.last_seen": "1" };

describe("Finisher.sweepExits", () => {
	it("a live pid whose start token cannot be read fails that puppet's check: neither finished nor treated as alive", async () => {
		const s = stub({ [SUB]: USER }, { [USER]: { ...watched } }, { ...alive, startToken: () => null });
		await s.finisher.sweepExits();
		expect(s.kicked).toEqual([]);
		expect(s.logs.some((l) => l.includes(USER) && l.includes("cannot be read"))).toBe(true);
	});

	it("a pid that exists with the recorded token is alive; a different token, a missing pid and a zombie are exited", async () => {
		const run = async (probe: Probe) => {
			const s = stub({ [SUB]: USER }, { [USER]: { ...watched } }, probe);
			await s.finisher.sweepExits();
			return s.kicked;
		};
		expect(await run(alive)).toEqual([]);
		expect(await run({ ...alive, startToken: () => "other" })).toEqual([OTHER, PEERS]);
		expect(await run({ ...alive, exists: () => false })).toEqual([OTHER, PEERS]);
		expect(await run({ ...alive, isZombie: (pid) => pid === 4242 })).toEqual([OTHER, PEERS]);
	});

	it("the finish re-reads the profile under the key: a session whose process came back between the sweep's read and the key is not finished", async () => {
		const dead = { ...watched, "dev.pi.pid_start": "old" };
		const s = stub({ [SUB]: USER }, { [USER]: dead }, alive, { reads: (_u, n) => (n === 1 ? dead : { ...watched }) });
		await s.finisher.sweepExits();
		expect(s.kicked).toEqual([]);
	});

	it("a finish that stops part way leaves the puppet in #peers with its markers, and the next sweep finishes it", async () => {
		const gone: Probe = { ...alive, exists: () => false };
		const s = stub({ [SUB]: USER }, { [USER]: { ...watched } }, gone, { failOnce: "dev.pi.cwd" });
		await s.finisher.sweepExits();
		// The other room is left, `#peers` is not, and the markers the sweep keys on are intact.
		expect(s.kicked).toEqual([OTHER]);
		expect(s.profiles[USER]["dev.pi.pid"]).toBe("4242");
		expect(s.logs.some((l) => l.includes("write of dev.pi.cwd failed"))).toBe(true);
		await s.finisher.sweepExits();
		expect(s.kicked).toEqual([OTHER, OTHER, PEERS]);
		expect(s.profiles[USER]["dev.pi.pid"]).toBe("");
		expect(s.profiles[USER]["dev.pi.last_seen"]).toBe("");
	});

	it("a session a registration holds is not finished, however dead its recorded process", async () => {
		const s = stub({ [SUB]: USER }, { [USER]: { ...watched } }, { ...alive, exists: () => false }, { registered: [USER] });
		await s.finisher.sweepExits();
		expect(s.kicked).toEqual([]);
	});
});

describe("a Claude session's recorded process (WO-chat-clean-restarts)", () => {
	const CLAUDE = "claude-0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a";
	const CLAUDE_USER = `@pi-${CLAUDE}:${SERVER}`;
	const recorded = { "dev.pi.kind": "claude", "dev.pi.pid": "4242", "dev.pi.pid_start": "tok", "dev.pi.last_seen": "1" };

	it("its exit does not finish it: the record serves the restore, and the 3-day mark stays the backstop", async () => {
		const s = stub({ [CLAUDE]: CLAUDE_USER }, { [CLAUDE_USER]: { ...recorded } }, { ...alive, exists: () => false });
		await s.finisher.sweepExits();
		expect(s.kicked).toEqual([]);
	});

	it("its recorded process does not stop the 3-day mark either", async () => {
		const run = async (seen: number) => {
			const s = stub({ [CLAUDE]: CLAUDE_USER }, { [CLAUDE_USER]: { ...recorded, "dev.pi.last_seen": String(seen) } }, alive);
			await s.finisher.sweepStale();
			return s.kicked;
		};
		expect(await run(NOW - STALE_MS - 1)).toEqual([OTHER, PEERS]);
		expect(await run(NOW - STALE_MS + 1)).toEqual([]);
	});

	it("liveProcess is the recorded pid while its process runs, and undefined once it has exited or when none is recorded", () => {
		const f = (probe: Probe) => stub({}, {}, probe).finisher;
		expect(f(alive).liveProcess(CLAUDE_USER, recorded)).toBe(4242);
		expect(f({ ...alive, exists: () => false }).liveProcess(CLAUDE_USER, recorded)).toBeUndefined();
		expect(f({ ...alive, startToken: () => "other" }).liveProcess(CLAUDE_USER, recorded)).toBeUndefined();
		expect(f(alive).liveProcess(CLAUDE_USER, { "dev.pi.kind": "claude" })).toBeUndefined();
		expect(() => f(alive).liveProcess(CLAUDE_USER, { ...recorded, "dev.pi.pid_start": "" })).toThrow("no recorded start token");
	});
});

describe("Finisher.recordProcess", () => {
	it("writes the start token before the pid, so a sweep never sees a pid without its token", async () => {
		const s = stub({}, { [USER]: {} }, alive);
		await s.finisher.recordProcess(USER, { pid: "4242", start: "tok" });
		expect(s.writes).toEqual(["dev.pi.pid_start", "dev.pi.pid"]);
	});
});

describe("Finisher.sweepStale", () => {
	it("a session with a watched process is not finished by the clock, however old its last_seen", async () => {
		const s = stub({ [UNNAMED]: UNNAMED_USER }, { [UNNAMED_USER]: { "dev.pi.pid": "4242", "dev.pi.pid_start": "tok", "dev.pi.last_seen": "1" } }, alive);
		await s.finisher.sweepStale();
		expect(s.kicked).toEqual([]);
		expect(s.stamped).toEqual([]);
	});

	it("a session with no last_seen has its clock started, and is not finished", async () => {
		const s = stub({ [UNNAMED]: UNNAMED_USER }, { [UNNAMED_USER]: {} }, alive);
		await s.finisher.sweepStale();
		expect(s.stamped).toEqual([UNNAMED_USER]);
		expect(s.kicked).toEqual([]);
	});

	it("a last_seen older than 3 days is finished; one inside it is not", async () => {
		const run = async (seen: number) => {
			const s = stub({ [UNNAMED]: UNNAMED_USER }, { [UNNAMED_USER]: { "dev.pi.last_seen": String(seen) } }, alive);
			await s.finisher.sweepStale();
			return s.kicked;
		};
		expect(await run(NOW - STALE_MS - 1)).toEqual([OTHER, PEERS]);
		expect(await run(NOW - STALE_MS + 1)).toEqual([]);
	});

	it("this host's <host>-<pid> name is no longer special: a named session, never finished by the clock", async () => {
		const name = `${hostname()}-4242`;
		const user = `@pi-${name}:${SERVER}`;
		expect(isUnnamed(name)).toBe(false);
		const s = stub({ [name]: user }, { [user]: { "dev.pi.last_seen": "1" } }, alive);
		await s.finisher.sweepStale();
		expect(s.kicked).toEqual([]);
		const other = stub({ "named-session-x": `@pi-named-session-x:${SERVER}` }, { [`@pi-named-session-x:${SERVER}`]: { "dev.pi.last_seen": "1" } }, alive);
		await other.finisher.sweepStale();
		expect(other.kicked).toEqual([]);
	});
});
