/**
 * The pi session's peer name (agent-chat docs/design/chat.md § Names). This module is the
 * one home of the pi rule; agent-chat's copy in apps/chatd/names.ts goes when it imports this.
 *
 * A peer name is 1–64 characters of `[A-Za-z0-9._-]` starting with a letter or digit.
 */

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The shape of a pi or Claude Code session id. */
export const SESSION_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Lowercase; each run of characters outside `[a-z0-9._-]` becomes `-`; leading and trailing `-` are trimmed. */
export function slugName(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** A valid peer name, trimmed; throws naming the rule. */
export function validatePeerName(name: string): string {
	const trimmed = name.trim();
	if (!NAME_RE.test(trimmed)) {
		throw new Error(`Invalid peer name ${JSON.stringify(trimmed)}: use 1-64 chars of [A-Za-z0-9._-]`);
	}
	return trimmed;
}

/** A pi session's own name, slugged, as a peer name; throws naming the input. */
function slugged(raw: string): string {
	const slug = slugName(raw);
	if (slug === "") throw new Error(`pi session name ${JSON.stringify(raw)} slugs to nothing: name the session with letters or digits`);
	try {
		return validatePeerName(slug);
	} catch (err) {
		throw new Error(`pi session name ${JSON.stringify(raw)} slugs to ${JSON.stringify(slug)}: ${(err as Error).message}`);
	}
}

/**
 * The peer name of a pi session: `PI_PEER_NAME` as given when set, else its session
 * name slugged, else `pi-<session id>`. What it cannot decide throws, naming the input.
 */
export function piPeerName(a: {
	sessionId: string;
	/** pi's session name; undefined when the session has none. */
	sessionName: string | undefined;
	env: NodeJS.ProcessEnv;
}): string {
	const given = a.env.PI_PEER_NAME;
	if (given !== undefined) {
		if (!NAME_RE.test(given.trim())) {
			throw new Error(`PI_PEER_NAME ${JSON.stringify(given)} is not a valid peer name: use 1-64 chars of [A-Za-z0-9._-], starting with a letter or digit`);
		}
		return given.trim();
	}
	if (a.sessionName !== undefined) return slugged(a.sessionName);
	if (!new RegExp(`^${SESSION_ID}$`).test(a.sessionId)) {
		throw new Error(`the pi session id ${JSON.stringify(a.sessionId)} makes no peer name: it is not a session id (8-4-4-4-12 lowercase hex)`);
	}
	return validatePeerName(`pi-${a.sessionId}`);
}
