/**
 * One notice per hold episode. An episode is a run of held ticks, across every
 * process on the directory, with no gap longer than EPISODE_GAP_MS. Each episode
 * is a file `episode/<n>.json`; the process that publishes the next number posts. A class's
 * end is a marker `episode/<n>.ended-<cls>`; the process that publishes it posts the end line.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	CHAT_POST_EVENT,
	CHAT_POST_WAIT_MS,
	CLASSES,
	EPISODE_GAP_MS,
	METERED_PLANS,
	NOTICE_ROOM,
	planStateDir,
	RELEASE_SPREAD_MS,
	type ClassName,
	type PlanName,
} from "./config.ts";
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
 * The newest hold episode across every plan in `METERED_PLANS`, or undefined when none
 * has recorded an episode. Used by `idle-lanes` so a hold on any provider (`opencode-go`,
 * `openai`, `claude`, `gemini`) suppresses false idle nudges.
 */
export function latestEpisodeAcrossPlans(dir: string): { n: number; plan: PlanName; episode: Episode } | undefined {
	let newest: { n: number; plan: PlanName; episode: Episode } | undefined;
	for (const plan of Object.keys(METERED_PLANS) as PlanName[]) {
		const ep = latestEpisode(planStateDir(dir, plan));
		if (!ep) continue;
		if (!newest || ep.episode.lastSeen > newest.episode.lastSeen) {
			newest = { n: ep.n, plan, episode: ep.episode };
		}
	}
	return newest;
}

/** Whether an episode still has a holder: its last touch is within the gap. */
export function episodeOngoing(episode: Episode, now: number): boolean {
	return now - episode.lastSeen <= EPISODE_GAP_MS;
}

/**
 * When the last request an episode held has gone: its last held tick, plus the release spread and a
 * lane seat's release delay (the `seat` class). Until then a held seat has not yet written, so an
 * idle clock starts here when this is later than its last write (docs/design/spend-pace.md).
 */
export function releaseSettledAt(episode: Episode): number {
	return episode.lastSeen + RELEASE_SPREAD_MS + CLASSES.seat.releaseDelayMs;
}

/**
 * Record that a process is held at `now`. Returns true when this call began an
 * episode, and only then does the caller post. A process that loses the race to
 * publish the next number sees the winner's episode and stays quiet.
 */
export function touchEpisode(dir: string, now: number): boolean {
	mkdirSync(join(dir, "episode"), { recursive: true });
	const latest = latestEpisode(dir);
	if (latest && episodeOngoing(latest.episode, now)) {
		const { n, episode } = latest;
		replaceFile(episodeFile(dir, n), JSON.stringify({ ...episode, lastSeen: Math.max(episode.lastSeen, now) }));
		return false;
	}
	return publishNew(episodeFile(dir, (latest?.n ?? 0) + 1), JSON.stringify({ startedAt: now, lastSeen: now } satisfies Episode));
}

/** The latest episode, as `endEpisode` marked it. */
export type MarkedEpisode = { n: number; episode: Episode };

/**
 * Record that class `cls` stopped being held in the latest episode. The process that publishes
 * the marker calls `post` with that episode and returns it. Any other process returns null and
 * posts nothing. Throws when no episode exists: a class can clear only after a held tick began one.
 */
export function endEpisode(dir: string, cls: ClassName, now: number, post: (marked: MarkedEpisode) => void): MarkedEpisode | null {
	const latest = latestEpisode(dir);
	if (!latest) throw new Error(`spend pace: no hold episode to end for ${cls} requests`);
	if (!publishNew(join(dir, "episode", `${latest.n}.ended-${cls}`), JSON.stringify({ endedAt: now }))) return null;
	post(latest);
	return latest;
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
