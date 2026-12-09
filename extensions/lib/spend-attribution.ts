/**
 * Who a row is spent for: the seat, role and work order a process writes, and the class of
 * its requests. The one reader of the `PI_SPEND_*` stamps (docs/design/spend-pace.md § Ledger).
 *
 * A stamp is set when non-empty; an empty value reads as unset, as `PI_SUBAGENT_DEPTH` does.
 */
import { basename, extname } from "node:path";
import type { ClassName } from "./spend-pace/config.ts";
import { piPeerName } from "./peer-name.ts";
import { subagentDepth } from "./subagent-depth.ts";

export const SPEND_SEAT_ENV = "PI_SPEND_SEAT";
export const SPEND_ROLE_ENV = "PI_SPEND_ROLE";
export const SPEND_WORK_ORDER_ENV = "PI_SPEND_WORK_ORDER";

/** The process whose attribution is computed: its env, its session name and id. */
export interface Dispatcher {
	env: NodeJS.ProcessEnv;
	/** pi's session name; undefined when the session has none. */
	sessionName: string | undefined;
	sid: string;
}

export interface Attribution {
	seat: string;
	role: string;
	wo: string | null;
}

/** A subagent (depth 1 or more) with no `PI_SPEND_SEAT`: its dispatcher did not stamp it. */
export class UnstampedSubagent extends Error {
	constructor(sid: string) {
		super(`subagent ${sid} has PI_SUBAGENT_DEPTH set but no ${SPEND_SEAT_ENV}: the dispatcher did not stamp it`);
		this.name = "UnstampedSubagent";
	}
}

/** A top-level session whose name `piPeerName` rejects. */
export class BadSessionName extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = "BadSessionName";
	}
}

/** `PI_SPEND_SEAT` is set and `PI_SPEND_ROLE` is not. */
export class MissingSpendRole extends Error {
	constructor() {
		super(`${SPEND_SEAT_ENV} is set but ${SPEND_ROLE_ENV} is not: the dispatcher stamped a seat without a role`);
		this.name = "MissingSpendRole";
	}
}

function stamp(env: NodeJS.ProcessEnv, name: string): string | undefined {
	const v = env[name];
	return v === undefined || v === "" ? undefined : v;
}

/** The class of a request: subagent at depth 1 or more, seat for a headless run, else the input's class. */
export function classOf(env: NodeJS.ProcessEnv, inputClass: "seat" | "owner"): ClassName {
	if (subagentDepth(env) >= 1) return "subagent";
	if (stamp(env, SPEND_SEAT_ENV) !== undefined) return "seat";
	return inputClass;
}

/** The seat and work order a process spends for. The one home of that rule. */
export function seatWoOf(d: Dispatcher): { seat: string; wo: string | null } {
	const seat = stamp(d.env, SPEND_SEAT_ENV);
	if (seat !== undefined) return { seat, wo: stamp(d.env, SPEND_WORK_ORDER_ENV) ?? null };
	if (subagentDepth(d.env) >= 1) throw new UnstampedSubagent(d.sid);
	try {
		return { seat: piPeerName({ sessionId: d.sid, sessionName: d.sessionName, env: d.env }), wo: null };
	} catch (err) {
		throw new BadSessionName(err);
	}
}

/** The attribution of one row written by this process. */
export function attributionOf(d: Dispatcher & { inputClass: "seat" | "owner" }): Attribution {
	const { seat, wo } = seatWoOf(d);
	if (stamp(d.env, SPEND_SEAT_ENV) === undefined) {
		return { seat, role: classOf(d.env, d.inputClass), wo };
	}
	const role = stamp(d.env, SPEND_ROLE_ENV);
	if (role === undefined) throw new MissingSpendRole();
	return { seat, role, wo };
}

/**
 * Where a child's work order comes from: its declared `workOrderPath`, the dispatcher's own
 * work order, or (for a resume) the value the spawn persisted.
 */
export type WorkOrderSource =
	| { kind: "declared"; workOrderPath: string }
	| { kind: "inherit" }
	| { kind: "persisted"; workOrder: string | null };

/** The attribution of a child a dispatcher spawns. The only composition of a child's attribution. */
export function childAttribution(dispatcher: Dispatcher, agentName: string, woSource: WorkOrderSource): Attribution {
	const parent = seatWoOf(dispatcher);
	switch (woSource.kind) {
		case "declared":
			return { seat: parent.seat, role: agentName, wo: basename(woSource.workOrderPath, extname(woSource.workOrderPath)) };
		case "inherit":
			return { seat: parent.seat, role: agentName, wo: parent.wo };
		case "persisted":
			return { seat: parent.seat, role: agentName, wo: woSource.workOrder };
	}
}
