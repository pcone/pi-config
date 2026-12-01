/**
 * bug-triage seat — injects the role and the seat's section into the session
 * launched as a bug-triage seat.
 *
 * Seats: `bug-triage-tfd` and `bug-triage-tools`, both in extensions/lib/triage-seats.ts.
 *
 * Trigger: the session's DISPLAY NAME is a seat name (`pi --name
 * bug-triage-tfd`), and it's not a subagent. We trigger on the name, NOT on
 * PI_PEER_NAME, deliberately: an env var is ambient and outlives the
 * session — `export PI_PEER_NAME=bug-triage-tfd` then reusing the terminal
 * for an unrelated `pi` would quietly reactivate the role. `--name` is a
 * per-invocation CLI arg that can't leak into the shell, so the role
 * activates only for a session explicitly launched as a seat (and
 * reactivates correctly on `/resume` of that named session).
 *
 * The same `--name` also drives the chat identity — `peerNameFor` names the
 * session by its slugged session name when PI_PEER_NAME is unset — so
 * `pi --name bug-triage-tfd` is the complete launch: reporters `chat_send` to
 * "bug-triage-tfd" and it reaches this session, no env var needed. A stale
 * PI_PEER_NAME naming a seat would hijack that chat identity for an unrelated
 * session, so we warn if it's set without the name.
 *
 * A rename to a seat name (`/name`) activates the role in the renamed session.
 *
 * The role file agents/bug-triage.md is appended to the system prompt
 * (cache-stable, survives compaction), followed by the seat's section. A
 * one-shot kick-off primes the first turn. Non-triage sessions run trivial
 * no-op handlers (a name compare) — same pattern as modes.ts.
 *
 * Why a peer, not a 4th mode: see decisions/bug-triage/001-bug-triage-peer.md.
 */

import { readFileSync, statSync } from "node:fs";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { TRIAGE_SEATS, triageSeatOf, type TriageSeat, type TriageSeatName } from "./lib/triage-seats.ts";

const ROLE_FILE = "agents/bug-triage.md";

let cache: { mtimeMs: number; content: string } | undefined;

/** Read the role file, cached by mtime so edits apply live. Throws when it is missing or empty: a seat without its role is an error. */
function readRole(): string {
	const filePath = `${getAgentDir()}/${ROLE_FILE}`;
	let mtimeMs: number;
	let content: string;
	try {
		mtimeMs = statSync(filePath).mtimeMs;
		if (cache && cache.mtimeMs === mtimeMs) return cache.content;
		content = readFileSync(filePath, "utf-8").trim();
	} catch (cause) {
		throw new Error(`bug-triage: cannot read the role file ${filePath}`, { cause });
	}
	if (!content) throw new Error(`bug-triage: the role file ${filePath} is empty`);
	cache = { mtimeMs, content };
	return content;
}

function seatSection(seat: TriageSeat): string {
	const repos = Object.entries(seat.repos).map(
		([repo, r]) => `- ${repo}: mainline \`${r.mainline}\`; pin: ${r.pin}; clone \`${r.clone}\`.`,
	);
	return `## Your seat

Room: #${seat.name}. Seat state: \`${seat.seatFile}\`.

${repos.join("\n")}`;
}

function kickoffFor(seat: TriageSeat): string {
	const room = `#${seat.name}`;
	const repos = Object.keys(seat.repos).join(", ");
	return `## Role: ${seat.name} peer

You are the standing ${seat.name} peer. Repos in this seat: ${repos} (see your seat section for each repo's pin form and clone). Await handoffs in ${room} (each report is a top-level [peer:<caller> in ${room}, $event] message; the room pushes you every message). For each: reproduce, pin with a failing test, root-cause, file a gh issue. Ping the caller back ONLY if the bug affects their in-flight work, and reply in the report's thread: chat_send to "${room}" with thread set to the handoff's event id. Full role in your system prompt.`;
}

const SEAT_NAMES = Object.keys(TRIAGE_SEATS) as TriageSeatName[];

export default function bugTriageExt(pi: ExtensionAPI): void {
	let pendingKickoff = false;
	// Whether this session shows a seat tag. Clearing the tag only when we set it
	// leaves the "role" status key alone on every other session.
	let tagged = false;

	const activate = (ctx: { ui: { setStatus(key: string, text: string | undefined): void; theme: { fg(c: string, s: string): string } } }, seat: TriageSeat | undefined) => {
		if (seat) {
			ctx.ui.setStatus("role", ctx.ui.theme.fg("warning", `[${seat.name}]`));
			tagged = true;
			pendingKickoff = true;
		} else if (tagged) {
			ctx.ui.setStatus("role", undefined);
			tagged = false;
			pendingKickoff = false;
		}
	};

	pi.on("session_start", async (_event, ctx) => {
		const seat = triageSeatOf(process.env, pi.getSessionName());
		activate(ctx, seat);
		if (seat) {
			pi.events.emit("pi-config:startup-summary-item", {
				key: "bug-triage",
				order: 31,
				text: `[${seat.name}] Standing peer. Awaiting handoffs in #${seat.name}.`,
			});
		} else {
			const stale = (process.env.PI_PEER_NAME ?? "").trim();
			if (SEAT_NAMES.includes(stale as TriageSeatName)) {
				// Stale PI_PEER_NAME in the shell: chat would give this unrelated
				// session the seat's identity (PI_PEER_NAME wins) and hijack
				// reporters' handoffs, while the role stays inactive (no --name).
				ctx.ui.notify(
					`PI_PEER_NAME is "${stale}" but this session isn't named "${stale}" — it would hijack the "${stale}" chat identity. Launch the peer with --name (pi --name ${stale}), or unset the stale PI_PEER_NAME in your shell.`,
					"warning",
				);
			}
		}
	});

	pi.on("session_info_changed", async (event, ctx) => {
		activate(ctx, triageSeatOf(process.env, event.name));
	});

	pi.on("before_agent_start", async (event) => {
		const seat = triageSeatOf(process.env, pi.getSessionName());
		if (!seat) return;
		const out: { systemPrompt: string; message?: unknown } = {
			systemPrompt: `${event.systemPrompt}\n\n${readRole()}\n\n${seatSection(seat)}`,
		};
		if (pendingKickoff) {
			out.message = { customType: "bug-triage-kickoff", content: kickoffFor(seat), display: false };
			pendingKickoff = false;
		}
		return out;
	});
}
