/**
 * chatd for tests: the production daemon with the clock and the certificate
 * check injected from the environment, and a crash point for the mirror row.
 * Not a production entry point: apps/chatd/main.ts is.
 *
 *   TEST_CERT_NOT_AFTER  ISO date the certificate check returns
 *   TEST_CERT_ERROR      message the certificate check fails with
 *   TEST_NOW_OFFSET_MS   added to Date.now() for chatd's clock
 *   TEST_EXIT_AFTER_MIRROR  exit after the first mirror copy, before answering the transaction
 *   TEST_PRESENCE_PASS_MS, TEST_SWEEP_MS  the presence pass's and the mirror sweep's intervals
 *   TEST_STATFS          JSON of percent used per path, `{"/": 50}`; every other path reads 10%. Never the host's real disk.
 *   TEST_DISK_PASS_MS    the disk watch's interval
 *   TEST_ACK_DELAY_MS    hold each ack, so two readers take one event
 *   TEST_STALE_SWEEP_MS  the 3-day sweep's interval
 *   TEST_KEY_HOLD_MS     hold each finish key once taken, so a hello and a finish meet on it
 *   TEST_BACKLOG_HOLD_MS hold each registration before its backlog, so a row can send mail in that window
 *   TEST_FAIL_FINISH     `rooms:N` or `profile:N`: stop N finishes part way, after the rooms or after the profile fields
 *   TEST_FAIL_OPS_POSTS  fail this many #ops posts from the start, the start line first
 *   TEST_STATFS_FAIL     JSON list of paths whose statfs throws
 *   TEST_BROADCAST_HOLD_MS  the hold of each broadcast, in ms (015/46). Unset: no hold, so the rows about who is pushed what wait on nothing.
 *                        `real`: the production draw of 5–30 s.
 *   TEST_CHAIN_WAIT_MS   how long an @room's wake chain waits on a released recipient's turn end, in ms. Unset: 0, so
 *                        a chain wakes everyone at once and rows about who is pushed what wait on nothing. `real`: 2 minutes.
 * stdin control lines: failrelease <n> (fail the next n broadcast releases), hold <ms> (the hold of broadcasts from then on), sweep, cert, presence, finish (the finish sweep), skew <ms> (advance the clock), statfs <path> <pct> (set a path's percent used), statfs-fail <path> (its statfs then throws), failops <n> (fail the next n #ops posts), disk (the disk pass), chainwait <ms> (the chain's wait from then on), chaindraw <x | random> (the chain's draw from then on: each newcomer goes in at x of the way down the order)
 */

import { loadConfig } from "../../apps/chatd/config.ts";
import { startChatd } from "../../apps/chatd/main.ts";

let offset = Number(process.env.TEST_NOW_OFFSET_MS ?? 0);
const used: Record<string, number> = JSON.parse(process.env.TEST_STATFS ?? "{}");
const unreadable = new Set<string>(JSON.parse(process.env.TEST_STATFS_FAIL ?? "[]"));
const failOpsPosts = { times: Number(process.env.TEST_FAIL_OPS_POSTS ?? 0) };
const failReleases = { times: 0 };
let chainWaitMs = Number(process.env.TEST_CHAIN_WAIT_MS === "real" ? 0 : (process.env.TEST_CHAIN_WAIT_MS ?? 0));
let chainDraw: number | undefined;
let holdMs = Number(process.env.TEST_BROADCAST_HOLD_MS === "real" ? 0 : (process.env.TEST_BROADCAST_HOLD_MS ?? 0));
const chatd = await startChatd(loadConfig(), {
	now: () => Date.now() + offset,
	checkCertificate: async () => {
		if (process.env.TEST_CERT_ERROR) throw new Error(process.env.TEST_CERT_ERROR);
		return new Date(process.env.TEST_CERT_NOT_AFTER ?? "2099-01-01T00:00:00Z");
	},
	afterMirrorCopy: process.env.TEST_EXIT_AFTER_MIRROR ? () => process.exit(137) : undefined,
	presencePassMs: process.env.TEST_PRESENCE_PASS_MS ? Number(process.env.TEST_PRESENCE_PASS_MS) : undefined,
	sweepMs: process.env.TEST_SWEEP_MS ? Number(process.env.TEST_SWEEP_MS) : undefined,
	diskPassMs: process.env.TEST_DISK_PASS_MS ? Number(process.env.TEST_DISK_PASS_MS) : undefined,
	failOpsPosts,
	failReleases,
	holdMs: process.env.TEST_BROADCAST_HOLD_MS === "real" ? undefined : () => holdMs,
	chainWaitMs: process.env.TEST_CHAIN_WAIT_MS === "real" ? undefined : () => chainWaitMs,
	random: () => chainDraw ?? Math.random(),
	statfs: async (path) => {
		if (unreadable.has(path)) throw new Error("test seam: statfs fails");
		const pct = used[path] ?? 10;
		return { blocks: 1000, bfree: 1000 - pct * 10, bavail: 1000 - pct * 10 };
	},
	ackDelayMs: process.env.TEST_ACK_DELAY_MS ? Number(process.env.TEST_ACK_DELAY_MS) : undefined,
	staleSweepMs: process.env.TEST_STALE_SWEEP_MS ? Number(process.env.TEST_STALE_SWEEP_MS) : undefined,
	keyHoldMs: process.env.TEST_KEY_HOLD_MS ? Number(process.env.TEST_KEY_HOLD_MS) : undefined,
	backlogHoldMs: process.env.TEST_BACKLOG_HOLD_MS ? Number(process.env.TEST_BACKLOG_HOLD_MS) : undefined,
	failFinishAt: process.env.TEST_FAIL_FINISH ? { after: process.env.TEST_FAIL_FINISH.split(":")[0] as "rooms" | "profile", times: Number(process.env.TEST_FAIL_FINISH.split(":")[1]) } : undefined,
});
process.on("SIGTERM", async () => {
	await chatd.stop();
	process.exit(0);
});
// Test-only control over stdin: `sweep` runs the mirror sweep, `cert` the certificate watch.
for await (const line of console) {
	if (line === "sweep") console.log(`swept ${await chatd.sweepMirror()}`);
	if (line === "cert") {
		await chatd.certificateWatch();
		console.log("cert done");
	}
	if (line === "finish") {
		await chatd.finishSweep();
		console.log("finish done");
	}
	// `skew <ms>` moves chatd's clock forward without a restart, so a row can change time while a session stays connected.
	if (line.startsWith("skew ")) {
		offset += Number(line.slice(5));
		console.log("skewed");
	}
	if (line.startsWith("failrelease ")) {
		failReleases.times = Number(line.slice(12));
		console.log("releases failing");
	}
	if (line.startsWith("chainwait ")) {
		chainWaitMs = Number(line.slice(10));
		console.log("chain wait set");
	}
	if (line.startsWith("chaindraw ")) {
		chainDraw = line.slice(10) === "random" ? undefined : Number(line.slice(10));
		console.log("chain draw set");
	}
	if (line.startsWith("hold ")) {
		holdMs = Number(line.slice(5));
		console.log("hold set");
	}
	if (line.startsWith("statfs ")) {
		const [, path, pct] = line.split(" ");
		used[path] = Number(pct);
		console.log("statfs set");
	}
	if (line.startsWith("statfs-fail ")) {
		unreadable.add(line.slice(12));
		console.log("statfs failing");
	}
	if (line.startsWith("failops ")) {
		failOpsPosts.times = Number(line.slice(8));
		console.log("ops posts failing");
	}
	if (line === "disk") {
		await chatd.diskWatch();
		console.log("disk done");
	}
	if (line === "presence") {
		await chatd.presencePass();
		console.log("presence done");
	}
}
