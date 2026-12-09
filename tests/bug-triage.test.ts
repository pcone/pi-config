/**
 * Unit tests for the bug-triage seat trigger, the seat table, and the role extension.
 *
 * The trigger keys on the session DISPLAY NAME (set via `pi --name
 * bug-triage-tfd`), not on PI_PEER_NAME — because an env var is ambient and
 * can outlive the session (export + reuse terminal → silent reactivation).
 * The first group pins that invariant: a stale PI_PEER_NAME without the
 * matching name must NOT activate the role.
 */
import { describe, it, expect } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bugTriageExt from "../extensions/bug-triage";
import { handoffRooms, integratorOf, LANES, TRIAGE_SEATS, triageRoomFor, triageSeatOf } from "../extensions/lib/triage-seats";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";

const TFD = "bug-triage-tfd";
const TOOLS = "bug-triage-tools";
const SEAT_NAMES = [TFD, TOOLS];

type Result = { systemPrompt?: string; message?: { content: string } } | undefined;

/** Runs `fn` with `vars` on process.env and the subagent env scrubbed, then restores both. */
async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
	const restoreScrub = scrubSubagentEnv();
	const saved = Object.keys(vars).map((k) => [k, process.env[k]] as const);
	Object.assign(process.env, vars);
	try {
		return await fn();
	} finally {
		for (const [k, v] of saved) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		restoreScrub();
	}
}

/** A pi session with the extension loaded: its handlers, its status tags and its notices. */
function session(startName: string) {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
	const statuses: Array<string | undefined> = [];
	const notices: string[] = [];
	let current = startName;
	const pi = {
		on: (event: string, fn: (event: unknown, ctx: unknown) => Promise<unknown>) => {
			handlers.set(event, fn);
		},
		getSessionName: () => current,
		events: { emit() {} },
	};
	bugTriageExt(pi as never);
	const ctx = {
		ui: {
			setStatus: (_key: string, text: string | undefined) => {
				statuses.push(text);
			},
			notify: (message: string) => {
				notices.push(message);
			},
			theme: { fg: (_color: string, s: string) => s },
		},
	};
	const fire = (event: string, payload: unknown = {}) => handlers.get(event)!(payload, ctx);
	return {
		statuses,
		notices,
		start: () => fire("session_start"),
		beforeAgentStart: () => fire("before_agent_start", { systemPrompt: "" }) as Promise<Result>,
		/** `/name`: the session's name changes and `session_info_changed` fires. */
		rename: (next: string) => {
			current = next;
			return fire("session_info_changed", { type: "session_info_changed", name: next });
		},
	};
}

describe("triageSeatOf — name-based trigger", () => {
	it("returns the seat for each seat name", () => {
		expect(triageSeatOf({}, TFD)?.name).toBe(TFD);
		expect(triageSeatOf({}, TOOLS)?.name).toBe(TOOLS);
	});

	it("rejects the old single name, a suffixed name and a prefix", () => {
		expect(triageSeatOf({}, "bug-triage")).toBeUndefined();
		expect(triageSeatOf({}, "bug-triage-tfd-2")).toBeUndefined();
		expect(triageSeatOf({}, "bug-triage-t")).toBeUndefined();
	});

	it("trims surrounding whitespace in the name", () => {
		expect(triageSeatOf({}, `  ${TFD}  `)?.name).toBe(TFD);
	});

	it("is undefined when there is no session name", () => {
		expect(triageSeatOf({}, undefined)).toBeUndefined();
		expect(triageSeatOf({}, "")).toBeUndefined();
		expect(triageSeatOf({}, "   ")).toBeUndefined();
	});

	it("is undefined when PI_PEER_NAME names a seat but the session has no matching name", () => {
		// The bug: a stale PI_PEER_NAME lingering in the shell must not quietly
		// reactivate the role in an unrelated session reusing the terminal.
		expect(triageSeatOf({ PI_PEER_NAME: TFD }, undefined)).toBeUndefined();
		expect(triageSeatOf({ PI_PEER_NAME: TOOLS }, "refactor-auth")).toBeUndefined();
	});

	it("is undefined for a subagent named after a seat", () => {
		for (const name of SEAT_NAMES) expect(triageSeatOf({ PI_IS_SUBAGENT: "1" }, name)).toBeUndefined();
	});
});

describe("TRIAGE_SEATS", () => {
	it("puts each repo in exactly one seat", () => {
		const repos = Object.values(TRIAGE_SEATS).flatMap((seat) => Object.keys(seat.repos));
		expect(new Set(repos).size).toBe(repos.length);
	});

	it("routes each repo to its seat's room, and a repo no seat covers to the owner by DM", () => {
		expect(triageRoomFor("tfd")).toEqual({ kind: "room", seat: TFD, room: `#${TFD}` });
		expect(triageRoomFor("agent-chat")).toEqual({ kind: "room", seat: TOOLS, room: `#${TOOLS}` });
		expect(triageRoomFor("pi-config")).toEqual({ kind: "room", seat: TOOLS, room: `#${TOOLS}` });
		expect(triageRoomFor("infra")).toEqual({ kind: "owner-dm", repo: "infra" });
	});

	it("renders the hand-off mapping from the table, every seat and repo in order", () => {
		expect(handoffRooms()).toBe("#bug-triage-tfd for tfd, #bug-triage-tools for agent-chat and pi-config");
		const three = {
			...TRIAGE_SEATS,
			"bug-triage-infra": { repos: { infra: {}, "smart-suggestion": {}, dotfiles: {} } },
		};
		expect(handoffRooms(three)).toBe(
			"#bug-triage-tfd for tfd, #bug-triage-tools for agent-chat and pi-config, #bug-triage-infra for infra, smart-suggestion and dotfiles",
		);
		expect(() => handoffRooms({})).toThrow("handoffRooms: the seat table is empty");
	});

	it("APPEND_SYSTEM's hand-off sentence names the rooms handoffRooms() renders", () => {
		const text = readFileSync(join(import.meta.dir, "..", "APPEND_SYSTEM.md"), "utf8");
		const line = text.split("\n").find((l) => l.includes("post the hand-off with `chat_send` to the triage room"));
		expect(line).toBeDefined();
		expect(line?.replaceAll("`", "")).toContain(handoffRooms());
	});
});

describe("integratorOf", () => {
	it("names each repo's integrator: charlie for tfd, vps-setup for agent-chat and pi-config", () => {
		expect(integratorOf("tfd")).toBe("charlie");
		expect(integratorOf("agent-chat")).toBe("vps-setup");
		expect(integratorOf("pi-config")).toBe("vps-setup");
	});

	it("throws naming a repo it lacks", () => {
		expect(() => integratorOf("infra")).toThrow("no integrator for repo infra");
	});

	it("covers every repo a triage seat covers", () => {
		for (const seat of Object.values(TRIAGE_SEATS)) for (const repo of Object.keys(seat.repos)) expect(() => integratorOf(repo)).not.toThrow();
	});
});

describe("LANES", () => {
	// Revert: add a LANES repo with no INTEGRATORS entry -> integratorOf throws for it.
	it("every lane repo has an integrator to tell, and names at least one seat", () => {
		for (const [repo, seats] of Object.entries(LANES)) {
			expect(() => integratorOf(repo), repo).not.toThrow();
			expect(seats.length, repo).toBeGreaterThan(0);
		}
	});

	it("lists the tfd lane seats", () => {
		expect(LANES.tfd).toEqual(["delta", "sigma", "theta"]);
	});
});

describe("bug-triage role extension", () => {
	it("the kickoff names each seat's room and every repo of the seat", async () => {
		for (const seat of SEAT_NAMES) {
			const out = await withEnv({}, async () => {
				const s = session(seat);
				await s.start();
				return s.beforeAgentStart();
			});
			const content = out?.message?.content ?? "";
			expect(content).toContain(`Await handoffs in #${seat}`);
			expect(content).toContain(`chat_send to "#${seat}" with thread set to the handoff's event id`);
			for (const repo of Object.keys(TRIAGE_SEATS[seat].repos)) expect(content).toContain(repo);
		}
		const role = readFileSync(join(import.meta.dir, "..", "agents", "bug-triage.md"), "utf8");
		expect(role).toContain("`chat_send` to your room with `thread` set to that id");
	});

	it("the role text names no room, mainline or pin form: the seat section carries them", () => {
		const role = readFileSync(join(import.meta.dir, "..", "agents", "bug-triage.md"), "utf8");
		for (const fixed of ["#bug-triage", "origin/hamster", ".cases"]) expect(role).not.toContain(fixed);
	});

	it("appends a seat section carrying each repo's mainline, pin and clone", async () => {
		const toolsOut = await withEnv({}, async () => {
			const s = session(TOOLS);
			await s.start();
			return s.beforeAgentStart();
		});
		expect(toolsOut?.systemPrompt).toContain("## Your seat");
		expect(toolsOut?.systemPrompt).toContain("- agent-chat: mainline `origin/main`; pin: a failing bun test row; clone `~/Developer/tools-triage/agent-chat`.");
		expect(toolsOut?.systemPrompt).toContain("- pi-config: mainline `origin/main`; pin: a failing bun test row; clone `~/Developer/tools-triage/pi-config`.");

		const tfdOut = await withEnv({}, async () => {
			const s = session(TFD);
			await s.start();
			return s.beforeAgentStart();
		});
		expect(tfdOut?.systemPrompt).toContain("- tfd: mainline `origin/hamster`; pin: a failing `.cases` fixture; clone `~/Developer/tfd-triage`.");
	});

	it("a seat whose role file is missing fails loudly, naming the file", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "bug-triage-noRole-"));
		await withEnv({ PI_CODING_AGENT_DIR: agentDir }, async () => {
			const s = session(TFD);
			await s.start();
			await expect(s.beforeAgentStart()).rejects.toThrow(`bug-triage: cannot read the role file ${agentDir}/agents/bug-triage.md`);
		});
	});

	it("a session without a seat sets no status tag", async () => {
		await withEnv({}, async () => {
			const s = session("refactor-auth");
			await s.start();
			// toEqual([]) also passes for [undefined], so pin the call count.
			expect(s.statuses).toHaveLength(0);
		});
	});

	it("a /name rename to a seat name arms the kickoff and sets the tag", async () => {
		await withEnv({}, async () => {
			const s = session("bug-triage");
			await s.start();
			expect(await s.beforeAgentStart()).toBeUndefined();
			await s.rename(TFD);
			expect(s.statuses.at(-1)).toBe(`[${TFD}]`);
			const out = await s.beforeAgentStart();
			expect(out?.message?.content).toContain(`#${TFD}`);
		});
	});

	it("a /name rename away from a seat clears the tag and the kickoff", async () => {
		await withEnv({}, async () => {
			const s = session(TFD);
			await s.start();
			await s.rename("refactor-auth");
			expect(s.statuses.at(-1)).toBeUndefined();
			expect(await s.beforeAgentStart()).toBeUndefined();
		});
	});

	it("warns about a stale PI_PEER_NAME for each seat name", async () => {
		for (const seat of SEAT_NAMES) {
			await withEnv({ PI_PEER_NAME: seat }, async () => {
				const s = session("refactor-auth");
				await s.start();
				expect(s.notices.some((m) => m.includes(`PI_PEER_NAME is "${seat}"`))).toBe(true);
			});
		}
	});
});
