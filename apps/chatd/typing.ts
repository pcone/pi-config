/**
 * Typing notices (015/35, WO-2026-108, docs/design/chat.md § Typing notices): a
 * session handed a push shows as typing in the push's room until it posts
 * there or its turn ends. The homeserver caps a notice at 45 s, so a standing
 * notice is sent again every 25 s, plainly: never `false` then `true` (owner
 * 2026-11-28). A notice standing 10 minutes is cleared, so a crashed session
 * stops showing typing. State is in memory; after a restart each notice lapses
 * on the server within 45 s.
 */

/** The timeout each `typing: true` asks for; the server cuts anything over 45 s. */
export const TYPING_TIMEOUT_MS = 30_000;
/** A standing notice is sent again this often, under the server's 45 s cap. */
export const TYPING_REFRESH_MS = 25_000;
/** A notice standing this long is cleared. */
export const TYPING_CAP_MS = 600_000;

export interface TypingHost {
	/** `PUT /rooms/{room}/typing/{user}` as the session's account: `typing: true` with `TYPING_TIMEOUT_MS`, or `typing: false`. */
	put(user: string, room: string, typing: boolean): Promise<void>;
	after(ms: number, fn: () => void): () => void;
	log(line: string): void;
}

interface Notice {
	user: string;
	room: string;
	refresh: () => void;
	cap: () => void;
}

export class Typing {
	/** One notice per session and room, by `${user} ${room}`. */
	private notices = new Map<string, Notice>();

	constructor(private readonly host: TypingHost) {}

	/** A push to `user` in `room`: typing, unless a notice already stands there, which restarts nothing. */
	start(user: string, room: string): void {
		const key = `${user} ${room}`;
		if (this.notices.has(key)) return;
		const notice: Notice = { user, room, refresh: () => {}, cap: () => {} };
		notice.cap = this.host.after(TYPING_CAP_MS, () => this.clear(key, "it stood 10 minutes"));
		this.notices.set(key, notice);
		this.send(notice, true);
		this.armRefresh(key, notice);
	}

	/** `user` posted in `room`. */
	posted(user: string, room: string): void {
		if (this.notices.has(`${user} ${room}`)) this.clear(`${user} ${room}`, "the session posted there");
	}

	/** `user`'s turn ended: every notice it has clears. */
	turnEnded(user: string): void {
		for (const [key, n] of [...this.notices]) if (n.user === user) this.clear(key, "its turn ended");
	}

	private armRefresh(key: string, notice: Notice): void {
		notice.refresh = this.host.after(TYPING_REFRESH_MS, () => {
			if (this.notices.get(key) !== notice) throw new Error(`chatd: typing refresh for ${key}, which has no standing notice`);
			this.send(notice, true);
			this.armRefresh(key, notice);
		});
	}

	private clear(key: string, why: string): void {
		const notice = this.notices.get(key);
		if (!notice) throw new Error(`chatd: typing clear for ${key}, which has no standing notice (${why})`);
		this.notices.delete(key);
		notice.refresh();
		notice.cap();
		this.send(notice, false);
	}

	/** A background call: a failure is logged, and the next refresh is the retry; a lost `false` lapses within 45 s. */
	private send(n: Notice, typing: boolean): void {
		this.host.put(n.user, n.room, typing).catch((err) => this.host.log(`chatd: typing ${typing} for ${n.user} in ${n.room} not sent: ${(err as Error).message}`));
	}
}
