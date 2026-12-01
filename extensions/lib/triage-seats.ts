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
	"bug-triage": {
		seatFile: "tfd:docs/seats/bug-triage.md",
		repos: { tfd: { mainline: "origin/hamster", pin: "a failing `.cases` fixture", clone: "~/Developer/tfd-triage" } },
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
