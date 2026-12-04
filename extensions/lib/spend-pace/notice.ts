/**
 * One notice per hold episode. An episode is a run of held ticks, across every
 * process on the directory, with no gap longer than EPISODE_GAP_MS. Each episode
 * is a file `episode/<n>.json`; the process that publishes the next number posts.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_POST_EVENT, CHAT_POST_WAIT_MS, EPISODE_GAP_MS, NOTICE_ROOM } from "./config.ts";
import { publishNew, replaceFile } from "./files.ts";

export interface Episode {
	startedAt: number;
	lastSeen: number;
}

function episodeFile(dir: string, n: number): string {
	return join(dir, "episode", `${n}.json`);
}

/** The latest hold episode and its number, or undefined when there has been none. The one lookup. */
export function latestEpisode(dir: string): { n: number; episode: Episode } | undefined {
	let names: string[];
	try {
		names = readdirSync(join(dir, "episode"));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
	const numbers = names
		.map((name) => /^(\d+)\.json$/.exec(name)?.[1])
		.filter((n): n is string => n !== undefined)
		.map(Number);
	if (numbers.length === 0) return undefined;
	const n = Math.max(...numbers);
	return { n, episode: JSON.parse(readFileSync(episodeFile(dir, n), "utf8")) as Episode };
}

/**
 * Record that a process is held at `now`. Returns true when this call began an
 * episode, and only then does the caller post. A process that loses the race to
 * publish the next number sees the winner's episode and stays quiet.
 */
export function touchEpisode(dir: string, now: number): boolean {
	mkdirSync(join(dir, "episode"), { recursive: true });
	const latest = latestEpisode(dir);
	if (latest && now - latest.episode.lastSeen <= EPISODE_GAP_MS) {
		const { n, episode } = latest;
		replaceFile(episodeFile(dir, n), JSON.stringify({ ...episode, lastSeen: Math.max(episode.lastSeen, now) }));
		return false;
	}
	return publishNew(episodeFile(dir, (latest?.n ?? 0) + 1), JSON.stringify({ startedAt: now, lastSeen: now } satisfies Episode));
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
