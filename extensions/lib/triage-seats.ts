/**
 * The bug-triage seats: which seat triages which repo, and where each seat
 * keeps its state. This table is the one source of the seat set. The role
 * extension reads it; the chat rooms and the role text derive from it.
 */

export interface TriageRepo {
	/** The branch a seat pins its bugs against. */
	readonly mainline: string;
	/** The form of the failing test a seat writes first. */
	readonly pin: string;
	/** Where the seat keeps its clone of the repo. */
	readonly clone: string;
}

export const TRIAGE_SEATS = {
	"bug-triage-tfd": {
		seatFile: "tfd:docs/seats/bug-triage-tfd.md",
		repos: { tfd: { mainline: "origin/hamster", pin: "a failing `.cases` fixture", clone: "~/Developer/tfd-triage" } },
	},
	"bug-triage-tools": {
		seatFile: "pi-config:docs/seats/bug-triage-tools.md",
		repos: {
			"agent-chat": { mainline: "origin/main", pin: "a failing bun test row", clone: "~/Developer/tools-triage/agent-chat" },
			"pi-config": { mainline: "origin/main", pin: "a failing bun test row", clone: "~/Developer/tools-triage/pi-config" },
		},
	},
} as const;

export type TriageSeatName = keyof typeof TRIAGE_SEATS;

export type TriageSeat = {
	[K in TriageSeatName]: { name: K } & (typeof TRIAGE_SEATS)[K];
}[TriageSeatName];

/**
 * The seat a session carries, from its display name. Subagents carry no seat:
 * PI_PEER_NAME names them. Exact match after trimming, so `bug-triage-2` and
 * a prefix do not match.
 */
export function triageSeatOf(env: NodeJS.ProcessEnv = process.env, sessionName?: string): TriageSeat | undefined {
	if (env.PI_IS_SUBAGENT === "1") return undefined;
	const name = (sessionName ?? "").trim();
	if (!Object.hasOwn(TRIAGE_SEATS, name)) return undefined;
	const key = name as TriageSeatName;
	return { name: key, ...TRIAGE_SEATS[key] } as TriageSeat;
}

/**
 * Where a bug in `repo` goes. A repo no seat covers goes to the owner by DM
 * (015/54, owner 2026-12-01: Q1 (a)), so the caller must handle that value.
 */
export type TriageTarget = { kind: "room"; seat: TriageSeatName; room: string } | { kind: "owner-dm"; repo: string };

export function triageRoomFor(repo: string): TriageTarget {
	for (const seat of Object.keys(TRIAGE_SEATS) as TriageSeatName[]) {
		if (Object.hasOwn(TRIAGE_SEATS[seat].repos, repo)) return { kind: "room", seat, room: `#${seat}` };
	}
	return { kind: "owner-dm", repo };
}

/**
 * Each repo's integrator: the session that records the owner's answer to a question whose asker has
 * ended (WO-owner-asks-room Q2 A; owner 2026-12-05). Keyed by the repo name a registry row carries.
 */
export const INTEGRATORS: Readonly<Record<string, string>> = {
	tfd: "charlie",
	"agent-chat": "rokusho",
	"pi-config": "rokusho",
};

/**
 * The lane seats of each repo: the pi orchestrator sessions chatd watches for idleness
 * (decision sessions/005 names them). Keyed like `INTEGRATORS`, and a repo here has an
 * integrator to tell (tests/bug-triage.test.ts).
 */
export const LANES: Readonly<Record<string, readonly string[]>> = {
	tfd: ["delta", "sigma", "theta"],
};

/** Seats the supervisor keeps up. Roster names: the name `who` lists and a DM addresses. */
export const PERMANENT_EXTRA: readonly string[] = [
	"pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae", // this pi seat: a pi session cannot run `/`-commands, so it cannot rename itself to `pi-aux`
];

/**
 * Alert-only seats: sessions/008 item 4. Nothing starts a Claude process for them. Every Claude
 * integrator is such a seat, so the integrator table answers this too. Deriving keeps a new
 * integrator alert-only without a second edit, which is the correct behaviour for a Claude seat.
 * A name in both this list and `PERMANENT_SEATS` is deduped by `superviseOnce`, then chatd's `who`
 * kind decides: a pi row would be started. No integrator is in the permanent roster today
 * (`PERMANENT_EXTRA` is the pi seat; `LANES` and `TRIAGE_SEATS` name none of them).
 */
export const CLAUDE_SEATS: readonly string[] = [...new Set(Object.values(INTEGRATORS))];

/** The permanent roster: lanes, triage seats and extras, first occurrence kept. */
export function permanentSeats(
	lanes: Record<string, readonly string[]>,
	triage: Record<string, unknown>,
	extra: readonly string[],
): readonly string[] {
	return [...Object.values(lanes).flat(), ...Object.keys(triage), ...extra].filter((name, i, all) => all.indexOf(name) === i);
}

/** The roster the sources name, first occurrence kept when they overlap. */
export const PERMANENT_SEATS: readonly string[] = permanentSeats(LANES, TRIAGE_SEATS, PERMANENT_EXTRA);

/** The integrator of `repo`. A repo with none throws naming it, and the mirror fails that repo's pass. */
export function integratorOf(repo: string): string {
	if (!Object.hasOwn(INTEGRATORS, repo)) throw new Error(`no integrator for repo ${repo}: add it to INTEGRATORS in extensions/lib/triage-seats.ts`);
	return INTEGRATORS[repo];
}

type SeatTable = Readonly<Record<string, { readonly repos: Readonly<Record<string, unknown>> }>>;

/** "a", "a and b", "a, b and c". */
function andList(items: readonly string[]): string {
	return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The hand-off mapping as one phrase: `#bug-triage-tfd for tfd, #bug-triage-tools for
 * agent-chat and pi-config`. The one writer of that text: APPEND_SYSTEM's sentence and
 * chatd's retired-`#bug-triage` notice both use it (WO-triage-split § 1).
 */
export function handoffRooms(table: SeatTable = TRIAGE_SEATS): string {
	const seats = Object.entries(table);
	if (seats.length === 0) throw new Error("handoffRooms: the seat table is empty");
	return seats.map(([seat, s]) => `#${seat} for ${andList(Object.keys(s.repos))}`).join(", ");
}
