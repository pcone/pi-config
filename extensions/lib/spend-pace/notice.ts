/**
 * One notice per hold episode. An episode is a run of held ticks, across every
 * process on the directory, with no gap longer than EPISODE_GAP_MS. Each episode
 * is a file `episode/<n>.json`; the process that publishes the next number posts.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_POST_EVENT, CHAT_POST_WAIT_MS, EPISODE_GAP_MS, NOTICE_ROOM } from "./config.ts";
import { publishNew, replaceFile } from "./files.ts";

interface Episode {
	startedAt: number;
	lastSeen: number;
}

function episodeFile(dir: string, n: number): string {
	return join(dir, "episode", `${n}.json`);
}

function latest(dir: string): number {
	const numbers = readdirSync(join(dir, "episode"))
		.map((name) => /^(\d+)\.json$/.exec(name)?.[1])
		.filter((n): n is string => n !== undefined)
		.map(Number);
	return numbers.length === 0 ? 0 : Math.max(...numbers);
}

/**
 * Record that a process is held at `now`. Returns true when this call began an
 * episode, and only then does the caller post. A process that loses the race to
 * publish the next number sees the winner's episode and stays quiet.
 */
export function touchEpisode(dir: string, now: number): boolean {
	mkdirSync(join(dir, "episode"), { recursive: true });
	const n = latest(dir);
	if (n > 0) {
		const ep = JSON.parse(readFileSync(episodeFile(dir, n), "utf8")) as Episode;
		if (now - ep.lastSeen <= EPISODE_GAP_MS) {
			replaceFile(episodeFile(dir, n), JSON.stringify({ ...ep, lastSeen: Math.max(ep.lastSeen, now) }));
			return false;
		}
	}
	return publishNew(episodeFile(dir, n + 1), JSON.stringify({ startedAt: now, lastSeen: now } satisfies Episode));
}

/** What a notice goes through: the pi.events bus, where the chat extension listens. */
export interface EventBus {
	emit(channel: string, data: unknown): void;
}

/**
 * Post `text` to the notice room. The chat extension answers on `done`; none within
 * CHAT_POST_WAIT_MS means no chat extension is loaded, and the caller hears of it.
 */
export function postNotice(bus: EventBus, text: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`no chat extension took the hold notice within ${CHAT_POST_WAIT_MS} ms`)), CHAT_POST_WAIT_MS);
		bus.emit(CHAT_POST_EVENT, {
			to: NOTICE_ROOM,
			text,
			done: (error?: string) => {
				clearTimeout(timer);
				if (error === undefined) resolve();
				else reject(new Error(`the chat extension refused the hold notice: ${error}`));
			},
		});
	});
}
