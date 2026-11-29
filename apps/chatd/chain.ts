/**
 * The wake chain (docs/design/chat.md § Group discussion, rule 1): an `@room`
 * (classify arm 9) wakes its recipients one at a time, in random order. The
 * next is released when the previous one's turn ends with the broadcast shown,
 * or when it has had `CHAIN_WAIT_MS` without a turn end. The chain stops once
 * `CHAIN_QUORUM` sessions have posted in the thread; a recipient not released
 * by then gets no push for that root. State is in memory: a restart offers the
 * backlog again and builds a fresh chain, which reads the same thread.
 */

import { RELEASE_ATTEMPTS } from "./discussion.ts";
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

/** What the chain needs of chatd. */
export interface ChainHost {
	/** The link's registration is the registry's and still queues the entry. */
	live(link: Link): boolean;
	/** The sessions other than the asker that have posted in the root's thread, read as the link's puppet. */
	posters(link: Link): Promise<number>;
	/** Render the entry and hand it to the session; false when the registration ended meanwhile. */
	release(link: Link): Promise<boolean>;
	/** The chain stopped before this link: the entry leaves the queue unpushed. */
	withdraw(link: Link): void;
	/** The link's release failed `RELEASE_ATTEMPTS` times (015/46's drop). */
	dropUnreleased(link: Link, failures: number, err: Error): void;
	after(ms: number, fn: () => void): () => void;
	/** The pass-over wait, in ms: `CHAIN_WAIT_MS` outside tests. */
	waitMs(): number;
	/** Uniform in [0, 1): the order's draw. */
	random(): number;
	log(line: string): void;
}

interface Chain {
	key: string;
	/** Not released yet, in release order. */
	waiting: Link[];
	/** Released, and waiting for its turn end; `shown` once the session acked it. */
	current?: { link: Link; shown: boolean; cancel: () => void };
	/** An advance is under way: one at a time per chain. */
	advancing: boolean;
}

export class WakeChains {
	private chains = new Map<string, Chain>();

	constructor(private readonly host: ChainHost) {}

	/** Add a recipient of the root at a random place among those not yet released. Nothing is released until `startIdle`. */
	add(reg: Registration, q: Queued): void {
		const key = `${q.event.room_id} ${q.event.event_id}`;
		let chain = this.chains.get(key);
		if (!chain) {
			chain = { key, waiting: [], advancing: false };
			this.chains.set(key, chain);
		}
		chain.waiting.splice(Math.floor(this.host.random() * (chain.waiting.length + 1)), 0, { reg, q });
	}

	/** Release the first recipient of every chain that has none out: called when the pass that offered their roots ends, so one event's recipients are all in the draw. */
	startIdle(): void {
		for (const chain of this.chains.values()) if (!chain.current && !chain.advancing) void this.advance(chain);
	}

	/** The session acked the entry: its turn now ends with the broadcast shown. */
	shown(q: Queued): void {
		for (const chain of this.chains.values()) if (chain.current?.link.q === q) chain.current.shown = true;
	}

	/** A turn-end report: every chain whose released recipient is `reg`, and was shown its broadcast, moves on. */
	turnEnded(reg: Registration): void {
		for (const chain of this.chains.values()) {
			const c = chain.current;
			if (!c || c.link.reg !== reg || !c.shown) continue;
			c.cancel();
			void this.advance(chain);
		}
	}

	/** A rename's hand-over moved `old`'s queue to `reg`: the links follow it. */
	moved(old: Registration, reg: Registration): void {
		for (const chain of this.chains.values()) {
			for (const link of chain.waiting) if (link.reg === old) link.reg = reg;
			if (chain.current?.link.reg === old) chain.current.link.reg = reg;
		}
	}

	private async advance(chain: Chain): Promise<void> {
		chain.current = undefined;
		chain.advancing = true;
		try {
			for (;;) {
				const link = chain.waiting.shift();
				if (!link) {
					this.chains.delete(chain.key);
					return;
				}
				// Its registration ended: the next one's backlog offers the root again, into this chain or a fresh one.
				if (!this.host.live(link)) continue;
				const outcome = await this.releaseLink(chain, link);
				if (outcome === "stopped") return;
				if (outcome === "released") {
					const cancel = this.host.after(this.host.waitMs(), () => {
						this.host.log(`chatd: ${link.reg.peer} ended no turn within the wait on ${link.q.event.event_id}; the chain moves on, and the session has the broadcast at its turn boundary`);
						void this.advance(chain);
					});
					chain.current = { link, shown: false, cancel };
					return;
				}
			}
		} finally {
			chain.advancing = false;
		}
	}

	/** Read the thread, then release; a failure is tried again, `RELEASE_ATTEMPTS` times in all, then dropped as 015/46 drops a failed release. */
	private async releaseLink(chain: Chain, link: Link): Promise<"released" | "stopped" | "skipped"> {
		for (let failures = 0; ; ) {
			try {
				if ((await this.host.posters(link)) >= CHAIN_QUORUM) {
					this.stop(chain, link);
					return "stopped";
				}
				return (await this.host.release(link)) ? "released" : "skipped";
			} catch (err) {
				failures++;
				if (failures >= RELEASE_ATTEMPTS) {
					this.host.dropUnreleased(link, failures, err as Error);
					return "skipped";
				}
				this.host.log(`chatd: releasing ${link.q.event.event_id} to ${link.reg.peer} failed (${failures} of ${RELEASE_ATTEMPTS}), tried again: ${(err as Error).message}`);
			}
		}
	}

	/** Quorum: `link` and every recipient still waiting get no push for the root. */
	private stop(chain: Chain, link: Link): void {
		const left = [link, ...chain.waiting.splice(0)].filter((l) => this.host.live(l));
		for (const l of left) this.host.withdraw(l);
		this.chains.delete(chain.key);
		this.host.log(`chatd: ${CHAIN_QUORUM} sessions answered ${link.q.event.event_id}; ${left.map((l) => l.reg.peer).join(", ") || "nobody"} not woken`);
	}
}
