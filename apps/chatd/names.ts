/**
 * Peer names and the Matrix localparts of their puppets (docs/design/chat.md
 * § Names).
 *
 * A peer name is 1–64 characters of `[A-Za-z0-9._-]` starting with a letter or
 * digit. `localpart(name)` is `pi-`
 * plus the name with `A–Z` written `_` + lowercase and `_` written `__`, so the
 * map is injective under Matrix's lowercase-only localparts.
 */

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ALPHABET_RE = /^[A-Za-z0-9._-]*$/;

export type SessionKind = "pi" | "claude" | "subagent";

/** The shape of a pi or Claude Code session id: the one `unnamed` builds names from and `isUnnamed` recognises. */
export const SESSION_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Lowercase; each run of characters outside `[a-z0-9._-]` becomes `-`; leading and trailing `-` are trimmed. */
export function slugName(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** A session's own name (pi `--name`, Claude `session_title`) as a peer name; throws naming the input. */
function slugged(what: string, raw: string): string {
	const slug = slugName(raw);
	if (slug === "") throw new Error(`${what} ${JSON.stringify(raw)} slugs to nothing: name the session with letters or digits`);
	try {
		return validatePeerName(slug);
	} catch (err) {
		throw new Error(`${what} ${JSON.stringify(raw)} slugs to ${JSON.stringify(slug)}: ${(err as Error).message}`);
	}
}

function unnamed(kind: "pi" | "claude", sessionId: string): string {
	if (!new RegExp(`^${SESSION_ID}$`).test(sessionId)) {
		throw new Error(`the ${kind} session id ${JSON.stringify(sessionId)} makes no peer name: it is not a session id (8-4-4-4-12 lowercase hex)`);
	}
	return validatePeerName(`${kind}-${sessionId}`);
}

/**
 * The one rule that names a session for chat (docs/design/chat.md § Names),
 * called by the pi extension and the Claude hooks. What it cannot decide
 * throws, naming the input.
 *
 * - `PI_PEER_NAME` set, for a pi session or subagent: that, as given.
 * - A subagent: `PI_PEER_NAME` is required.
 * - A pi session: its session name, slugged; unnamed, `pi-<session id>`.
 * - A Claude session: its `session_title`, slugged; absent, `claude-<session id>`.
 */
export function peerNameFor(a: {
	kind: SessionKind;
	sessionId: string;
	/** pi's session name or Claude's `session_title`; undefined when the session has none. */
	sessionName: string | undefined;
	env: NodeJS.ProcessEnv;
}): string {
	if (a.kind === "claude") {
		return a.sessionName === undefined ? unnamed("claude", a.sessionId) : slugged("Claude session_title", a.sessionName);
	}
	const given = a.env.PI_PEER_NAME;
	if (given !== undefined) {
		if (!isValidPeerName(given.trim())) {
			throw new Error(`PI_PEER_NAME ${JSON.stringify(given)} is not a valid peer name: use 1-64 chars of [A-Za-z0-9._-], starting with a letter or digit`);
		}
		return given.trim();
	}
	if (a.kind === "subagent") throw new Error("a subagent needs PI_PEER_NAME: its launcher sets it to the session id");
	return a.sessionName === undefined ? unnamed("pi", a.sessionId) : slugged("pi session name", a.sessionName);
}

/** The one localpart in the namespace that is no peer's. */
export const SYSTEM_LOCALPART = "pi-system";
export const SYSTEM_NAME = "system";

/** A valid peer name, trimmed; throws naming the rule. */
export function validatePeerName(name: string): string {
	const trimmed = name.trim();
	if (!NAME_RE.test(trimmed)) {
		throw new Error(`Invalid peer name ${JSON.stringify(trimmed)}: use 1-64 chars of [A-Za-z0-9._-]`);
	}
	return trimmed;
}

export function isValidPeerName(name: string): boolean {
	return NAME_RE.test(name);
}

/** `pi-` plus the encoded name. Defined on the whole alphabet; validity is checked at the boundary. */
export function localpart(name: string): string {
	if (!ALPHABET_RE.test(name)) throw new Error(`localpart: ${JSON.stringify(name)} is outside [A-Za-z0-9._-]`);
	let out = "pi-";
	for (const ch of name) {
		if (ch >= "A" && ch <= "Z") out += `_${ch.toLowerCase()}`;
		else if (ch === "_") out += "__";
		else out += ch;
	}
	return out;
}

/** The peer name a puppet localpart encodes, or undefined for a localpart outside the scheme. */
export function peerName(local: string): string | undefined {
	if (!local.startsWith("pi-")) return undefined;
	let out = "";
	const s = local.slice(3);
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (ch === "_") {
			const next = s[i + 1];
			if (next === "_") out += "_";
			else if (next !== undefined && next >= "a" && next <= "z") out += next.toUpperCase();
			else return undefined;
			i++;
		} else if (/[a-z0-9.-]/.test(ch)) out += ch;
		else return undefined;
	}
	return out;
}

export function userId(local: string, serverName: string): string {
	return `@${local}:${serverName}`;
}

/** The localpart of a user id on `serverName`, or undefined for another server's user. */
export function localOf(id: string, serverName: string): string | undefined {
	const suffix = `:${serverName}`;
	if (!id.startsWith("@") || !id.endsWith(suffix)) return undefined;
	return id.slice(1, -suffix.length);
}
