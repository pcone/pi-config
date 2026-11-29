/**
 * The wake chain (docs/design/chat.md § Group discussion, rule 1): an `@room`
 * (classify arm 9) wakes its recipients one at a time, in random order. The
 * next is released when the previous one's turn ends with the broadcast shown,
 * when its registration ends, or when it has had `CHAIN_WAIT_MS` without a
 * turn end. The chain stops once `CHAIN_QUORUM` sessions have posted in the
 * thread; a recipient not released by then gets no push for that root. State
 * is in memory: a restart offers the backlog again and builds a fresh chain,
 * which reads the same thread.
 */

import type { Queued, Registration } from "./types.ts";

/** Sessions that have posted in the thread when the chain stops (owner 2026-11-30, "3 replies"). */
export const CHAIN_QUORUM = 3;
/** How long a released recipient has to end its turn before the chain moves on (owner 2026-11-30, "2 minutes"). */
export const CHAIN_WAIT_MS = 120_000;

/** One recipient's entry for the root: its registration and its queued, chain-held broadcast. */
export interface Link {
	reg: Registration;
	q: Queued;
}

/** What 015/46's release-failure rule decides for a failed release (`Chatd.releaseFailed`, shared with the hold). */
export type ReleaseFailure = "again" | "dropped" | "gone";

/** What the chain needs of chatd. */
export interface ChainHost {
	/** The link's registration is the registry's and still queues the entry. */
	live(link: Link): boolean;
	/** The sessions other than the asker that have posted in the root's thread, read as the link's puppet. */
	posters(link: Link): Promise<number>;
	/** Render the entry and hand it to the session; false when the registration ended or handed over meanwhile. */
	release(link: Link): Promise<boolean>;
	/** The chain stopped before this link: the entry leaves the queue unpushed. */
	withdraw(link: Link): void;
	/** 015/46's rule for the `failures`th failed release: try again, or drop it with its `#ops` post. */
	releaseFailed(link: Link, failures: number, err: Error): ReleaseFailure;
	/** The wait before a failed release is tried again: the hold's draw, as for a thread reply. */
	retryMs(): number;
	after(ms: number, fn: () => void): () => void;
	/** The pass-over wait, in ms: `CHAIN_WAIT_MS` outside tests. */
	waitMs(): number;
	/** Uniform in [0, 1): the order's draw. */
	random(): number;
	log(line: string): void;
}

/**
 * The recipient out of `waiting`: being released (the thread read, the render, a failed
 * release's wait), or released and waiting for its turn end, `shown` once it acked.
 */
type Current = { link: Link; phase: "releasing" } | { link: Link; phase: "released"; shown: boolean; cancel: () => void };

interface Chain {
	key: string;
	/** Not released yet, in release order. */
	waiting: Link[];
	current?: Current;
}

export class WakeChains {
	private chains = new Map<string, Chain>();

	constructor(private readonly host: ChainHost) {}

	/** Add a recipient of the root at a random place among those not yet released. Nothing is released until `startIdle`. */
	add(reg: Registration, q: Queued): void {
		const key = `${q.event.room_id} ${q.event.event_id}`;
		let chain = this.chains.get(key);
		if (!chain) {
			chain = { key, waiting: [] };
			this.chains.set(key, chain);
		}
		chain.waiting.splice(Math.floor(this.host.random() * (chain.waiting.length + 1)), 0, { reg, q });
	}

	/** Release the first recipient of every chain that has none out: called when the pass that offered their roots ends, so one event's recipients are all in the draw. */
	startIdle(): void {
		for (const chain of this.chains.values()) if (!chain.current) this.advance(chain);
	}

	/** The session acked the entry: its turn now ends with the broadcast shown. */
	shown(q: Queued): void {
		for (const chain of this.chains.values()) {
			const c = chain.current;
			if (c?.phase === "released" && c.link.q === q) c.shown = true;
		}
	}

	/**
	 * A turn-end report for `reg`: every chain whose released recipient is `reg` moves on, when the
	 * session was shown the broadcast or its registration has ended (it will not be shown it there).
	 */
	turnEnded(reg: Registration): void {
		for (const chain of this.chains.values()) {
			const c = chain.current;
			if (c?.phase !== "released" || c.link.reg !== reg || !(c.shown || !this.host.live(c.link))) continue;
			c.cancel();
			this.advance(chain);
		}
	}

	/**
	 * A rename's hand-over moved `old`'s queue to `reg`: the links not yet released follow it, the
	 * one being released too. A released link stays `old`'s: the hand-over ends that turn.
	 */
	moved(old: Registration, reg: Registration): void {
		for (const chain of this.chains.values()) {
			for (const link of chain.waiting) if (link.reg === old) link.reg = reg;
			if (chain.current?.phase === "releasing" && chain.current.link.reg === old) chain.current.link.reg = reg;
		}
	}

	private advance(chain: Chain): void {
		chain.current = undefined;
		for (;;) {
			const link = chain.waiting.shift();
			if (!link) {
				this.chains.delete(chain.key);
				return;
			}
			// Its registration ended: the next one's backlog offers the root again, into this chain or a fresh one.
			if (!this.host.live(link)) continue;
			chain.current = { link, phase: "releasing" };
			void this.attempt(chain, link, 0);
			return;
		}
	}

	/**
	 * Read the thread, then release. `link.reg` is read after each wait: a hand-over meanwhile moved
	 * the link. Only the thread read and the release are a release failure; anything else throws.
	 */
	private async attempt(chain: Chain, link: Link, failures: number): Promise<void> {
		let posters: number;
		let released = false;
		try {
			posters = await this.host.posters(link);
			if (posters < CHAIN_QUORUM) released = await this.host.release(link);
		} catch (err) {
			const outcome = this.host.releaseFailed(link, failures + 1, err as Error);
			switch (outcome) {
				case "again":
					this.host.after(this.host.retryMs(), () => void this.attempt(chain, link, failures + 1));
					return;
				case "dropped":
				case "gone":
					return this.advance(chain);
				default:
					throw new Error(`chatd: unknown release failure outcome ${JSON.stringify(outcome satisfies never)}`);
			}
		}
		if (posters >= CHAIN_QUORUM) return this.stop(chain, link);
		if (released) {
			const cancel = this.host.after(this.host.waitMs(), () => {
				this.host.log(`chatd: ${link.reg.peer} ended no turn within the wait on ${link.q.event.event_id}; the chain moves on, and the session has the broadcast at its turn boundary`);
				this.advance(chain);
			});
			chain.current = { link, phase: "released", shown: false, cancel };
			return;
		}
		// A hand-over moved the entry while it rendered: release it to the new registration.
		if (this.host.live(link)) return this.attempt(chain, link, failures);
		this.advance(chain);
	}

	/** Quorum: `link` and every recipient still waiting get no push for the root. */
	private stop(chain: Chain, link: Link): void {
		const left = [link, ...chain.waiting.splice(0)].filter((l) => this.host.live(l));
		for (const l of left) this.host.withdraw(l);
		chain.current = undefined;
		this.chains.delete(chain.key);
		this.host.log(`chatd: ${CHAIN_QUORUM} sessions answered ${link.q.event.event_id}; ${left.map((l) => l.reg.peer).join(", ") || "nobody"} not woken`);
	}
}
