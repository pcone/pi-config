/**
 * scripts/link-trim-archives.ts: it appends one line to a session archive, so
 * every row is about which line, and about never changing anything else.
 * Every file here is synthetic, and every command names its own --root.
 */
import { afterEach, describe, expect, it } from "bun:test";
import {
	appendFileSync,
	chmodSync,
	closeSync,
	ftruncateSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	disk,
	main,
	planSession,
	report,
	undoLink,
	writeLinks,
	type Io,
	type SessionPlan,
} from "../scripts/link-trim-archives.ts";

type E = { id: string; parentId: string | null; type: string; timestamp: string; [key: string]: unknown };

let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 0, 1, 12) + 1000 * ++clock).toISOString();
const msg = (id: string, parentId: string | null, role = "assistant"): E => ({
	type: "message",
	id,
	parentId,
	timestamp: stamp(),
	message: { role, content: id },
});
const mc = (id: string, parentId: string | null): E => ({ type: "model_change", id, parentId, timestamp: stamp() });
const jsonl = (entries: readonly E[]) => entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
/** The marker session-trim appends after trim `n`, which moved `dropped` out. */
const marker = (n: number, dropped: readonly E[], id = `m${n}`): E => ({
	type: "custom",
	customType: "session-trim",
	id,
	parentId: null,
	timestamp: stamp(),
	data: {
		archiveFile: `/elsewhere/s.jsonl.history${n}`,
		droppedEntries: dropped.length,
		droppedBytes: jsonl(dropped).length,
	},
});

const made: string[] = [];
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function session(archives: readonly (readonly E[])[], live: readonly E[]) {
	const dir = mkdtempSync(join(tmpdir(), "link-trim-"));
	made.push(dir);
	const file = join(dir, "s.jsonl");
	const h = (n: number) => `${file}.history${n}`;
	archives.forEach((entries, at) => writeFileSync(h(at + 1), jsonl(entries)));
	writeFileSync(file, `${JSON.stringify({ type: "session", id: "s", version: 3 })}\n${jsonl(live)}`);
	return { dir, file, h };
}

/** u1 a1 | u2 a2, one trim; `u2` is the first kept entry. `role` is u2's. */
function once(role = "user") {
	const dropped = [msg("u1", null, "user"), msg("a1", "u1")];
	const u2 = msg("u2", "a1", role);
	const live = [{ ...u2, parentId: null }, msg("a2", "u2"), marker(1, dropped)];
	return { dropped, ...session([dropped], live) };
}

/** u1 a1 | u2 a2 | u3, two trims. */
function twice() {
	const first = [msg("u1", null, "user"), msg("a1", "u1")];
	const u2 = msg("u2", "a1", "user");
	const second = [u2, msg("a2", "u2")];
	const u3 = msg("u3", "a2", "user");
	return session([first, second], [{ ...u3, parentId: null }, marker(1, first), marker(2, second)]);
}

const run = (file: string, io: Io = disk) => {
	const plan = planSession(io, file);
	writeLinks(io, plan);
	return plan;
};
const why = (plan: SessionPlan) =>
	plan.verdicts.map((v) => v.refused ?? v.failed ?? (v.confirmedBy === undefined ? "inferred" : "confirmed"));
const command = (args: string[], dir: string, io: Io = disk) => {
	const out: string[] = [];
	const status = main([...args, "--root", dir], io, (text) => out.push(text));
	return { status, text: out.join("\n") };
};
const last = (path: string) => JSON.parse(readFileSync(path, "utf8").trimEnd().split("\n").at(-1)!);
const snapshot = (dir: string) =>
	readdirSync(dir)
		.sort()
		.map((name) => `${name}:${statSync(join(dir, name)).mtimeMs}:${readFileSync(join(dir, name)).toString("base64")}`);

describe("link-trim-archives", () => {
	it("S1 a dry run changes nothing and prints the link", () => {
		const s = once();
		const before = snapshot(s.dir);
		const { status, text } = command([], s.dir);
		expect(status).toBe(0);
		expect(snapshot(s.dir)).toEqual(before);
		expect(text).toContain("links u2 to a1");
	});

	it("S2 a write appends one line to the same file", () => {
		const s = once();
		const spaced = s.dropped.map((entry) => `${JSON.stringify(entry, null, 1).replaceAll("\n", " ")}\n`).join("");
		writeFileSync(s.h(1), spaced);
		const stated = marker(1, s.dropped);
		(stated.data as { droppedBytes: number }).droppedBytes = spaced.length;
		writeFileSync(s.file, jsonl([msg("u2", null, "user"), stated]));
		chmodSync(s.h(1), 0o600);
		const inode = statSync(s.h(1)).ino;
		expect(command(["--write"], s.dir).status).toBe(0);
		const after = readFileSync(s.h(1), "utf8");
		expect(after.startsWith(spaced)).toBe(true);
		expect(after.slice(spaced.length).split("\n")).toHaveLength(2);
		expect(last(s.h(1))).toMatchObject({
			type: "custom",
			customType: "session-trim-link",
			id: "trim-link:u2",
			parentId: "a1",
			data: { child: "u2", parent: "a1", source: "backfill", confirmed: false },
		});
		expect([statSync(s.h(1)).ino, statSync(s.h(1)).mode & 0o777]).toEqual([inode, 0o600]);
	});

	it("S2 both archives of a session are written in one run", () => {
		const s = twice();
		expect(why(run(s.file))).toEqual(["inferred", "inferred"]);
		expect([last(s.h(1)).data.child, last(s.h(2)).data.child]).toEqual(["u2", "u3"]);
	});

	it("S3 a second write changes nothing", () => {
		const s = once();
		run(s.file);
		const before = snapshot(s.dir);
		expect(why(run(s.file))).toEqual(["it has its link already"]);
		expect(snapshot(s.dir)).toEqual(before);
	});

	it("S4 an old writer's trim in progress is left alone, and so is one that finishes during the read", () => {
		const dropped = [msg("u1", null, "user"), msg("a1", "u1"), msg("u2", "a1", "user")];
		const live = [...dropped, msg("a2", "u2")];
		const s = session([], live);
		// The old writer: the archive under its final name, in pieces, then the live file, then the marker.
		const fd = openSync(s.h(1), "wx");
		writeSync(fd, jsonl(dropped.slice(0, 2)));
		expect(why(run(s.file))[0]).toContain("no note of a trim matches");
		expect(readFileSync(s.h(1), "utf8")).toBe(jsonl(dropped.slice(0, 2)));
		let finished = false;
		const io: Io = {
			...disk,
			read(path) {
				const got = disk.read(path);
				if (path === s.h(1) && !finished) {
					finished = true;
					writeSync(fd, jsonl(dropped.slice(2)));
					closeSync(fd);
					writeFileSync(s.file, jsonl([{ ...live[3]!, parentId: null }]));
					appendFileSync(s.file, jsonl([marker(1, dropped)]));
				}
				return got;
			},
		};
		expect(why(run(s.file, io))[0]).toContain("no note of a trim matches");
		expect(readFileSync(s.h(1), "utf8")).toBe(jsonl(dropped));
		expect(why(run(s.file))).toEqual(["inferred"]);
	});

	it.each([
		["another entry count", { droppedEntries: 1 }],
		["another length", { droppedBytes: 1 }],
	])("S4 a note of a trim with %s matches nothing", (_name, stated) => {
		const s = once();
		const note = marker(1, s.dropped);
		Object.assign(note.data as object, stated);
		writeFileSync(s.file, jsonl([msg("u2", null, "user"), note]));
		expect(why(planSession(disk, s.file))[0]).toContain("no note of a trim matches");
	});

	it("S4 two notes that match one archive refuse it", () => {
		const s = once();
		appendFileSync(s.file, jsonl([marker(1, s.dropped, "again")]));
		expect(why(planSession(disk, s.file))[0]).toBe("more than one note of a trim matches it");
	});

	it("S5 a trim whose archive is missing, right after this one, refuses it", () => {
		const s = once();
		appendFileSync(s.file, jsonl([marker(2, [msg("gone", "a2")])]));
		expect(why(planSession(disk, s.file))[0]).toContain("missing");
	});

	it("S5 a missing archive after the next trim does not refuse this one", () => {
		const s = twice();
		appendFileSync(s.file, jsonl([marker(3, [msg("gone", "u3")])]));
		expect(why(planSession(disk, s.file))).toEqual(["inferred", expect.stringContaining("missing")]);
	});

	it("S6 a later copy that names another parent refuses", () => {
		const first = [msg("u1", null, "user"), msg("a1", "u1"), msg("dead", "a1", "user")];
		const u2 = msg("u2", "a1", "user");
		const second = [...first, u2, msg("a2", "u2")];
		const rewound = session([first, second], [msg("u3", null, "user"), marker(1, first), marker(2, second)]);
		expect(why(planSession(disk, rewound.file))[0]).toContain("another parent");
	});

	it("S6 a rewritten copy naming the archive's last entry confirms nothing", () => {
		// The archive ends in a model change, which the trim carries: a copy after a restart names it too.
		const one = [msg("u1", null, "user"), msg("a1", "u1"), mc("mc", "a1")];
		const kept = msg("u2", "mc", "user");
		const two = [mc("mc", null), { ...kept, parentId: "mc" }, msg("a2", "u2")];
		const carried = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, carried.file))[0]).toBe("inferred");
	});

	it("S6 a copy that names another parent refuses, in a file that repeats nothing", () => {
		const one = [msg("u1", null, "user"), msg("a1", "u1"), msg("dead", "a1", "user")];
		const u2 = msg("u2", "a1", "user");
		const s = session([one], [u2, msg("a2", "u2"), marker(1, one)]);
		expect(why(planSession(disk, s.file))[0]).toBe("the session file shows another parent for the next entry");
	});

	it("S6 a later archive that repeats this one whole is believed, whatever kind the parent is", () => {
		// u1 a1, model change, a reply rewound away from, `/tree` back to the model change, two trims in one process.
		const one = [msg("u1", null, "user"), msg("a1", "u1"), mc("mc", "a1"), msg("dead", "mc", "user"), msg("x", "dead")];
		const two = [...one, msg("u2", "mc", "user"), msg("a2", "u2")];
		const s = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, s.file))[0]).toBe("history2 shows another parent for the next entry");
	});

	it("S6 a disproved link does not hide the branch from the next archive's check", () => {
		// The rewound reply is the first archive's last entry; the second repeats it and shows the true parent.
		const one = [msg("u1", null, "user"), msg("a1", "u1"), mc("mc", "a1"), msg("dead", "mc", "user")];
		const two = [...one, msg("u2", "mc", "user"), msg("a2", "u2")];
		const u3 = msg("u3", "a2", "user");
		const s = session([one, two], [{ ...u3, parentId: null }, marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, s.file))).toEqual([
			"history2 shows another parent for the next entry",
			expect.stringContaining("branches"),
		]);
	});

	it("S6 a file that holds the entry at that place without repeating the archive confirms nothing", () => {
		const one = [msg("u1", null, "user"), msg("a1", "u1"), mc("mc", "a1")];
		const u2 = msg("u2", "mc", "user");
		const two = [mc("mc", null), one[1]!, one[0]!, u2];
		const s = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, s.file))[0]).toBe("inferred");
	});

	it("S7 an archive that appears while the session is read refuses the session", () => {
		const s = once();
		let calls = 0;
		const io: Io = { ...disk, list: (dir) => [...disk.list(dir), ...(calls++ ? ["s.jsonl.history2"] : [])] };
		expect(why(planSession(io, s.file))[0]).toContain("appeared or went");
	});

	it("S8 undo restores the bytes and leaves a record the trim wrote", () => {
		const s = once();
		const before = readFileSync(s.h(1));
		run(s.file);
		expect(command(["--undo"], s.dir)).toMatchObject({ status: 0, text: expect.stringContaining("from 1 archive.") });
		expect(readFileSync(s.h(1)).equals(before)).toBe(true);
		const own = { type: "custom", customType: "session-trim-link", data: { child: "u2", parent: "a1", source: "trim" } };
		appendFileSync(s.h(1), `${JSON.stringify(own)}\n`);
		const written = readFileSync(s.h(1));
		expect(undoLink(disk, s.h(1))).toBe("none");
		expect(readFileSync(s.h(1)).equals(written)).toBe(true);
	});

	it("S9 entries whose parent no file holds are counted for their session", () => {
		const s = once();
		appendFileSync(s.file, jsonl([msg("orphan", "nowhere"), msg("orphan2", "nowhere")]));
		expect(command([], s.dir).text).toContain("entries that follow one missing from every file: 2");
	});

	it("S10 an archive one line shorter than its marker states is refused", () => {
		const s = once();
		writeFileSync(s.h(1), jsonl(s.dropped.slice(0, 1)));
		expect(why(planSession(disk, s.file))[0]).toContain("no note of a trim matches");
	});

	it("S11 an archive that changes between the read and the write is not written", () => {
		const s = once();
		const plan = planSession(disk, s.file);
		appendFileSync(s.h(1), "another writer\n");
		const before = readFileSync(s.h(1), "utf8");
		writeLinks(disk, plan);
		expect(why(plan)[0]).toContain("changed after it was read");
		expect(readFileSync(s.h(1), "utf8")).toBe(before);
	});

	it("S11 the open file is checked even when the look before it saw no change", () => {
		const s = once();
		const plan = planSession(disk, s.file);
		const seen = disk.stat(s.h(1))!;
		appendFileSync(s.h(1), "another writer\n");
		const before = readFileSync(s.h(1), "utf8");
		writeLinks({ ...disk, stat: () => seen }, plan);
		expect(why(plan)[0]).toContain("it changed after it was read");
		expect(readFileSync(s.h(1), "utf8")).toBe(before);
	});

	it("S11 another archive of the session changing stops the write", () => {
		const s = twice();
		const plan = planSession(disk, s.file);
		appendFileSync(s.h(2), "the trim was still writing\n");
		const before = snapshot(s.dir);
		writeLinks(disk, plan);
		expect(why(plan)).toEqual([
			expect.stringContaining("an archive of this session changed"),
			expect.stringContaining("an archive of this session changed"),
		]);
		expect(snapshot(s.dir)).toEqual(before);
	});

	it("S11 an archive that has gone is not created again", () => {
		const s = once();
		const plan = planSession(disk, s.file);
		const seen = disk.stat(s.h(1))!;
		rmSync(s.h(1));
		writeLinks({ ...disk, stat: () => seen }, plan);
		expect(why(plan)[0]).toContain("nothing written");
		expect(readdirSync(s.dir)).toEqual(["s.jsonl"]);
	});

	it.each([
		["a short write", false],
		["a throw", true],
	])("S12 an append that fails part-way by %s leaves the original bytes", (_name, fail) => {
		const s = once();
		const before = readFileSync(s.h(1));
		const io: Io = {
			...disk,
			write(fd, line) {
				const n = writeSync(fd, line.subarray(0, 10));
				if (fail) throw new Error("disk full");
				return n;
			},
		};
		expect(command(["--write"], s.dir, io).status).toBe(1);
		expect(readFileSync(s.h(1)).equals(before)).toBe(true);
	});

	it("S12 a write that reads back different is cut off", () => {
		const s = once();
		const before = readFileSync(s.h(1));
		const io: Io = { ...disk, write: (fd, line) => writeSync(fd, Buffer.from(`${"x".repeat(line.length - 1)}\n`)) };
		const plan = planSession(disk, s.file);
		writeLinks(io, plan);
		expect(why(plan)[0]).toBe("the file does not read back as written; cut back to the original");
		expect(readFileSync(s.h(1)).equals(before)).toBe(true);
	});

	it("S12 the cut is put on disk, and a disk that does not confirm it ends the writing", () => {
		const s = twice();
		const done: string[] = [];
		const io: Io = {
			...disk,
			write: () => 0,
			truncate(fd, size) {
				done.push("cut");
				disk.truncate(fd, size);
			},
			sync(fd) {
				done.push("sync");
				disk.sync(fd);
			},
		};
		run(s.file, io);
		expect(done.slice(0, 2)).toEqual(["cut", "sync"]);
		const unsure: Io = {
			...disk,
			write: () => 0,
			sync() {
				throw new Error("I/O error");
			},
		};
		const plan = run(s.file, unsure);
		expect(why(plan)).toEqual([
			`short write; ${s.h(1)} was cut back, but the disk did not confirm it (I/O error)`,
			expect.stringContaining("writing stopped"),
		]);
	});

	it("S13 a guess over a branched history is refused; a confirmed link is not", () => {
		const branched = [msg("u0", null, "user"), msg("a0", "u0"), msg("u1", "a0", "user"), msg("a1", "u1"), msg("x", "a0", "user")];
		const u2 = msg("u2", "a1", "user");
		const guess = session([branched], [{ ...u2, parentId: null }, marker(1, branched)]);
		expect(why(planSession(disk, guess.file))[0]).toContain("branches");
		const c = msg("u2", "x", "user");
		const a2 = msg("a2", "u2");
		const shown = session(
			[branched, [...branched, c, a2]],
			[msg("u3", null, "user"), marker(1, branched), marker(2, [...branched, c, a2])],
		);
		expect(why(planSession(disk, shown.file))[0]).toBe("confirmed");
	});

	it("S13 a guess over a history with two starts is refused", () => {
		// `/tree` to the first message, then a new one: no parent is named twice.
		const restarted = [msg("u1", null, "user"), msg("a1", "u1"), msg("u1b", null, "user"), msg("a1b", "u1b")];
		const u2 = msg("u2", "a1b", "user");
		const s = session([restarted], [{ ...u2, parentId: null }, marker(1, restarted)]);
		expect(why(planSession(disk, s.file))[0]).toContain("starts twice");
	});

	it("S13 a copy a trim re-rooted is no branch", () => {
		// Trimmed, restarted, trimmed: the second archive holds u2 under the carried model change, which already has a child.
		const one = [mc("mc", null), msg("u1", "mc", "user"), msg("a1", "u1")];
		const kept = msg("u2", "a1", "user");
		const two = [mc("mc", null), { ...kept, parentId: "mc" }, msg("a2", "u2")];
		const s = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, s.file))).toEqual(["inferred", "inferred"]);
	});

	it.each([
		["a line that does not parse", "s.jsonl.history1 cannot be read (a line in it is damaged or half written); run again, and if it repeats", (s: ReturnType<typeof once>) => appendFileSync(s.h(1), "{torn\n")],
		["a live file that cannot be read", "s.jsonl cannot be read (no permission)", (s: ReturnType<typeof once>) => chmodSync(s.file, 0)],
		["no final newline", "does not end in a newline", (s: ReturnType<typeof once>) => writeFileSync(s.h(1), jsonl(s.dropped).slice(0, -1))],
		["no entry after it", "no entry follows", (s: ReturnType<typeof once>) => writeFileSync(s.file, jsonl([{ ...marker(1, s.dropped), id: "a1" }]))],
	])("S14 %s is refused", (_name, reason, damage) => {
		const s = once();
		damage(s);
		expect(why(planSession(disk, s.file))[0]).toContain(reason);
	});

	it("S14 a trim no later than the one before it is refused", () => {
		const first = [msg("u1", null, "user")];
		const second = [...first, msg("u2", "u1", "user")];
		const late = marker(1, first);
		const early = { ...marker(2, second), timestamp: "2000-01-01T00:00:00.000Z" };
		const s = session([first, second], [msg("u3", null, "user"), early, late]);
		expect(why(planSession(disk, s.file))[1]).toContain("not later");
	});

	it("S15 an archive numbered below an older trim is refused, and so is the older one", () => {
		const older = [msg("u1", null, "user")];
		const newer = [...older, msg("u2", "u1", "user")];
		const m2 = marker(2, older);
		const s = session([newer, older], [msg("u3", null, "user"), m2, marker(1, newer)]);
		expect(why(planSession(disk, s.file))).toEqual([
			"its trim is later than a higher-numbered one",
			"its trim is not later than the one before it",
		]);
	});

	it("S16 the dry run says when a doubtful cut happened, what writing does and what stays incomplete", () => {
		const s = once();
		// A trim whose archive is missing, older than the one present.
		const lost = { ...marker(9, [msg("gone", null)]), timestamp: "2000-01-01T00:00:00.000Z" };
		appendFileSync(s.file, jsonl([lost]));
		const zone = process.env.TZ;
		process.env.TZ = "Asia/Kolkata";
		let text: string;
		try {
			text = command([], s.dir).text;
		} finally {
			// bun test runs in UTC with TZ unset; deleting it would leave the machine's zone for later files.
			process.env.TZ = zone ?? "Etc/UTC";
		}
		const cut = new Date(Date.parse(s.dropped[1]!.timestamp) + 5.5 * 3600_000).toISOString();
		expect(text).toContain(
			`last entry before the cut at ${cut.slice(0, 10)} ${cut.slice(11, 16)}; before: reply, after: your message`,
		);
		expect(text).toContain(
			"Trimmed sessions that already lack part of their history today, which no write can mend: 1 of 1. The write loses nothing.",
		);
		expect(text).toContain(
			"If you agree, run with `--write`: 1 line is added and no existing byte changes (the files' modification times do). `--undo` takes it out again.",
		);
	});

	it("S16 after a write it says what was added, and counts failed writes apart from refusals", () => {
		const s = twice();
		const dry = command([], s.dir).text;
		expect(dry).toContain("2 lines are added");
		expect(dry).toContain("Archives found: 2, in 1 session.");
		const good = command(["--write"], s.dir).text;
		expect(good).toContain("Trim archive links: write run.");
		expect(good).toContain("which no write can mend: 0 of 1. The write lost nothing.");
		expect(good).toContain("Added one line to: 2.");
		expect(good).toContain("Writes that failed: 0.");
		expect(good).not.toContain("If you agree");
		expect(command([], s.dir).text).toContain("There is nothing to add.");
		const bad = once();
		const plan = planSession(disk, bad.file);
		writeLinks({ ...disk, write: () => 0 }, plan);
		const text = report([plan], [], bad.dir, true);
		expect(text).toContain("Added one line to: 0.");
		expect(text).toContain("Writes that failed: 1.");
		expect(text).toContain("Refused and left as they are: 0.");
		expect(text).toContain("Others where an archive was refused or its write failed, so its history stays unlinked: 1.");
		expect(text).toContain("write failed: short write; cut back to the original");
	});

	it("S16 a write prints the dry run's counts before it changes anything", () => {
		const s = twice();
		const counts = (text: string) => text.slice(text.indexOf("Summary"), text.indexOf("  The script does not guess"));
		const dry = command([], s.dir).text;
		const before = snapshot(s.dir);
		const printed: { text: string; files: string[] }[] = [];
		main(["--write", "--root", s.dir], disk, (text) => printed.push({ text, files: snapshot(s.dir) }));
		expect(printed[0]!.text).toContain("about to write");
		expect(counts(printed[0]!.text)).toBe(counts(dry));
		expect(printed[0]!.files).toEqual(before);
		expect(printed.at(-1)!.files).not.toEqual(before);
	});

	it("S16 a session that was not read whole has no counts printed", () => {
		const s = once();
		appendFileSync(s.h(1), "{torn\n");
		expect(command([], s.dir).text).not.toContain("places where the history branches");
	});

	/** [sessions already lacking history, others left unlinked, trimmed sessions] */
	const short = (text: string) => {
		const [, lack, of] = text.match(/which no write can mend: (\d+) of (\d+)\./) ?? [];
		const others = text.match(/so its history stays unlinked: (\d+)\./)?.[1] ?? 0;
		return [Number(lack), Number(others), Number(of)];
	};

	it.each([
		// An entry on an abandoned branch is nobody's history.
		["an entry off the chain has no parent in any file", [0, 0, 1], (s: ReturnType<typeof once>) => writeFileSync(s.file, jsonl([{ ...msg("u2", null, "user") }, msg("stray", "nowhere", "user"), msg("a2", "u2"), { ...marker(1, s.dropped), parentId: "a2" }]))],
		["the chain meets a parent no file holds", [1, 0, 1], (s: ReturnType<typeof once>) => writeFileSync(s.file, jsonl([{ ...msg("u2", null, "user") }, msg("y", "nowhere", "user"), msg("a2", "y"), { ...marker(1, s.dropped), parentId: "a2" }]))],
		["an archive is refused", [0, 1, 1], (s: ReturnType<typeof once>) => appendFileSync(s.h(1), "{torn\n")],
		["every archive has gone", [1, 0, 1], (s: ReturnType<typeof once>) => rmSync(s.h(1))],
		["an archive is refused and a trim's archive is missing", [1, 0, 1], (s: ReturnType<typeof once>) => appendFileSync(s.file, jsonl([marker(2, [msg("gone", "a2")])]))],
		["nothing is missing", [0, 0, 1], () => {}],
	])("S19 counts the sessions that will not be whole: %s", (_name, counts, damage) => {
		const s = once();
		damage(s);
		expect(short(command([], s.dir).text)).toEqual(counts);
	});

	it("S19 the chain is followed through the links into the archives", () => {
		// Linked already, so no refusal counts it: only the walk through u2's link reaches a1's missing parent.
		const dropped = [msg("a1", "gone")];
		const s = session([dropped], [{ ...msg("u2", null, "user") }, { ...marker(1, dropped), parentId: "u2" }]);
		const link = { type: "custom", customType: "session-trim-link", id: "trim-link:u2", parentId: "a1", data: { child: "u2", parent: "a1", source: "trim" } };
		appendFileSync(s.h(1), `${JSON.stringify(link)}\n`);
		expect(short(command([], s.dir).text)).toEqual([1, 0, 1]);
	});

	it("S19 names the sessions that say a trim ran and have no archive", () => {
		const s = once();
		rmSync(s.h(1));
		const { text } = command([], s.dir);
		expect(text).toContain("have no archive (deleted, or copied from a trimmed session): 1.");
	});

	it("S18 a guess is refused when an entry before it has a parent no file holds", () => {
		// u1, x(its parent lost), y, then `/tree` to u1 and a1: the next entry followed y, not a1.
		const one = [msg("u1", null, "user"), msg("x", "lost", "user"), msg("y", "x"), msg("a1", "u1")];
		const u2 = msg("u2", "y", "user");
		const s = session([one], [{ ...u2, parentId: null }, marker(1, one)]);
		expect(why(planSession(disk, s.file))[0]).toContain("leaves entries out, because an earlier one is missing from every file");
		// A later archive that shows the link needs no guess.
		const followed = msg("u2", "a1", "user");
		const two = [...one, followed, msg("a2", "u2")];
		const shown = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, shown.file))[0]).toBe("confirmed");
	});

	it("S18 a guess on a chain that ends at a lost parent is added, and named as one that can lose turns", () => {
		// u1, then x(its parent lost) and y: the chain from y stops there, where the reader stops too.
		const one = [msg("u1", null, "user"), msg("x", "lost", "user"), msg("y", "x")];
		// A reply follows the cut, which alone would read as very likely right.
		const u2 = msg("u2", "y");
		const s = session([one], [{ ...u2, parentId: null }, { ...marker(1, one), parentId: "u2" }]);
		expect(why(planSession(disk, s.file))).toEqual(["inferred"]);
		const { text } = command([], s.dir);
		expect(text).toContain("Followed by a reply, so very likely right: 0.");
		expect(text).toContain("Worth a look: 1.");
		expect(text).toContain("Of these, a wrong one could also leave real messages out of memory: 1.");
		expect(text).toContain("history1  inferred, and a wrong link could leave real messages out; before: reply");
		expect(text).toMatch(/real messages from before the cut can be left out of it:\n {4}s\.jsonl\.history1\n/);
		expect(text).not.toContain("the replies you rewound away from stay in memory:");
		expect(short(text)).toEqual([1, 0, 1]);
		// With nothing but the segment past the lost parent, there is nothing else for a wrong link to leave out.
		const only = one.slice(1);
		const alone = session([only], [{ ...u2, parentId: null }, marker(1, only)]);
		const quiet = command([], alone.dir).text;
		expect(quiet).not.toContain("real messages out");
		expect(quiet).toContain("Followed by a reply, so very likely right: 1.");
	});

	it("S6 a repeat that states no parent for the child refuses", () => {
		const one = [msg("u1", null, "user"), msg("a1", "u1")];
		const two = [...one, msg("u2", null, "user"), msg("a2", "u2")];
		const s = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		expect(why(planSession(disk, s.file))[0]).toBe("history2 shows another parent for the next entry");
	});

	it("S12 an appended line the disk does not confirm is cut off", () => {
		const s = once();
		const before = readFileSync(s.h(1));
		let calls = 0;
		const io: Io = {
			...disk,
			sync(fd) {
				if (calls++ === 0) throw new Error("I/O error");
				disk.sync(fd);
			},
		};
		const plan = planSession(disk, s.file);
		writeLinks(io, plan);
		expect(why(plan)).toEqual(["I/O error; cut back to the original"]);
		expect(readFileSync(s.h(1)).equals(before)).toBe(true);
	});

	it("S25 a first trim that lands during the write run is written before it is counted", () => {
		const dropped = [msg("u1", null, "user"), msg("a1", "u1")];
		const s = session([], [...dropped, msg("u2", "a1", "user")]);
		let trimmed = false;
		const io: Io = {
			...disk,
			*chunks(path) {
				if (!trimmed) {
					trimmed = true;
					writeFileSync(s.h(1), jsonl(dropped));
					writeFileSync(s.file, jsonl([msg("u2", null, "user"), marker(1, dropped)]));
				}
				yield* disk.chunks(path);
			},
		};
		const { text } = command(["--write"], s.dir, io);
		expect(text).toContain("Added one line to: 1.");
		expect(last(s.h(1)).data.child).toBe("u2");
	});

	it("S21 a folder that may not be read is named, and the rest goes on", () => {
		const s = once();
		const shut = join(s.dir, "shut");
		mkdirSync(shut);
		chmodSync(shut, 0);
		try {
			for (const args of [[], ["--write"]]) {
				const { status, text } = command(args, s.dir);
				expect(status).toBe(1);
				expect(text).toContain("Folders that could not be listed, so their sessions were not looked at: 1.");
				expect(text).toContain("shut: the folder cannot be listed (no permission)");
			}
			expect(last(s.h(1)).customType).toBe("session-trim-link");
			const { status, text } = command(["--undo"], s.dir);
			expect(status).toBe(1);
			expect(text).toContain("from 1 archive.");
			expect(text).toContain(`${shut} cannot be listed (no permission); left as it is`);
		} finally {
			chmodSync(shut, 0o700);
		}
	});

	it("S21 a linked folder is searched too", () => {
		const s = once();
		const root = mkdtempSync(join(tmpdir(), "link-trim-root-"));
		made.push(root);
		symlinkSync(s.dir, join(root, "linked"));
		expect(command([], root).text).toContain("To get one line added: 1.");
	});

	/** A trimmed session whose one archive has gone, so only its note says a trim ran. */
	const noteOnly = (live: (note: E) => string) => {
		const s = once();
		rmSync(s.h(1));
		writeFileSync(s.file, live(marker(1, s.dropped)));
		return s;
	};
	const GONE = "have no archive (deleted, or copied from a trimmed session): 1.";

	it("S24 a note split between two pieces of the file is found", () => {
		const s = noteOnly((note) => jsonl([msg("u2", null, "user"), note]));
		const io: Io = {
			...disk,
			*chunks(path) {
				const { bytes } = disk.read(path);
				for (let at = 0; at < bytes.length; at += 5) yield bytes.subarray(at, at + 5);
			},
		};
		expect(command([], s.dir, io).text).toContain(GONE);
		// And over the boundary of the pieces the disk reads, which reuses its buffer.
		const long = noteOnly((note) => {
			const filler = { ...msg("u2", null, "user"), pad: "" };
			filler.pad = "x".repeat((1 << 16) - 20 - jsonl([filler]).length);
			// Long enough that the next read overwrites where the note's first half was.
			return jsonl([filler, note, { ...msg("a2", "u2"), pad: "y".repeat(1 << 16) }]);
		});
		expect(command([], long.dir).text).toContain(GONE);
	});

	it("S24 the note's spelling inside another entry is not a note", () => {
		const s = noteOnly(() => jsonl([{ ...msg("u2", null, "user"), details: { customType: "session-trim" } }]));
		expect(command([], s.dir).text).not.toContain("have no archive");
	});

	it("S24 reading stops at the first note", () => {
		const s = noteOnly((note) => jsonl([msg("u2", null, "user"), note]));
		const io: Io = {
			...disk,
			*chunks(path) {
				yield* disk.chunks(path);
				throw new Error("read past the note");
			},
		};
		const { status, text } = command([], s.dir, io);
		expect(status).toBe(0);
		expect(text).toContain(GONE);
	});

	it.each([
		["a half-written note", "a line in it is damaged or half written", (s: ReturnType<typeof once>) => truncateSync(s.file, statSync(s.file).size - 20)],
		["a file that cannot be opened", "no permission", (s: ReturnType<typeof once>) => chmodSync(s.file, 0)],
	])("S24 %s in a session with no archive is named", (_name, problem, damage) => {
		const s = noteOnly((note) => jsonl([msg("u2", null, "user"), note]));
		damage(s);
		const { status, text } = command([], s.dir);
		expect(status).toBe(1);
		expect(text).toContain(`s.jsonl: it cannot be read (${problem}); run again`);
	});

	it("S20 a later trim that shows an added line to be wrong is reported", () => {
		const one = [msg("u1", null, "user"), msg("a1", "u1"), msg("dead", "a1", "user"), msg("x", "dead")];
		const u2 = msg("u2", "a1", "user");
		const a2 = msg("a2", "u2");
		const note = marker(1, one);
		// Written as if nothing showed the rewind to a1.
		const s = session([one], [{ ...u2, parentId: null }, a2, note]);
		const link = { type: "custom", customType: "session-trim-link", id: "trim-link:u2", parentId: "x", data: { child: "u2", parent: "x", source: "backfill" } };
		appendFileSync(s.h(1), `${JSON.stringify(link)}\n`);
		expect(command([], s.dir).text).not.toContain("is wrong: ");
		const two = [...one, u2, a2, note];
		writeFileSync(s.h(2), jsonl(two));
		writeFileSync(s.file, jsonl([msg("u3", null, "user"), marker(2, two)]));
		const { text } = command([], s.dir);
		expect(text).toContain("a later file shows the added line is wrong: 1.");
		expect(text).toContain("history1  already linked, but history2 shows another parent");
	});

	it("S20 a record session-trim wrote is not an added line", () => {
		const one = [msg("u1", null, "user"), msg("a1", "u1"), msg("x", "a1")];
		const u2 = msg("u2", "a1", "user");
		const two = [...one, u2, msg("a2", "u2")];
		const s = session([one, two], [msg("u3", null, "user"), marker(1, one), marker(2, two)]);
		const own = { type: "custom", customType: "session-trim-link", id: "trim-link:u2", parentId: "x", data: { child: "u2", parent: "x", source: "trim" } };
		appendFileSync(s.h(1), `${JSON.stringify(own)}\n`);
		expect(command([], s.dir).text).not.toContain("is wrong: ");
	});

	/** Two sessions under one root, the first of them the one a fault is aimed at. */
	function pair() {
		const s = twice();
		const second = join(s.dir, "t.jsonl");
		const dropped = [msg("t1", null, "user")];
		writeFileSync(`${second}.history1`, jsonl(dropped));
		const note = marker(1, dropped);
		(note.data as { archiveFile: string }).archiveFile = `${second}.history1`;
		writeFileSync(second, jsonl([msg("t2", null, "user"), note]));
		return { ...s, other: `${second}.history1` };
	}

	it.each([
		["cannot be read", (s: ReturnType<typeof pair>): Io => ({ ...disk, read(path) { if (path === s.h(1)) throw Object.assign(new Error("denied"), { code: "EACCES" }); return disk.read(path); } })],
		["cannot be opened for writing", (s: ReturnType<typeof pair>): Io => { chmodSync(s.h(1), 0o444); return disk; }],
	])("S21 an archive that %s is named by --undo, which goes on", (problem, fault) => {
		const s = pair();
		command(["--write"], s.dir);
		const { status, text } = command(["--undo"], s.dir, fault(s));
		expect(status).toBe(1);
		expect(text).toContain("from 2 archives.");
		expect(text).toContain(`Problem: ${s.h(1)} ${problem} (no permission); left as it is`);
		expect(readFileSync(s.other, "utf8")).not.toContain("session-trim-link");
	});

	it("S21 a file that cannot be looked at before the write fails alone, and the summary is still printed", () => {
		const s = pair();
		const io: Io = {
			...disk,
			stat(path) {
				if (path === s.h(1)) throw new Error("EACCES");
				return disk.stat(path);
			},
		};
		const { status, text } = command(["--write"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain("write failed: EACCES; nothing written");
		expect(text).toContain("Added one line to: 1.");
		expect(readFileSync(s.other, "utf8")).toContain("session-trim-link");
	});

	it.each([
		["the first listing", 0],
		["the second listing", 1],
	])("S21 a folder that fails at %s is reported and the other sessions are still written", (_name, at) => {
		const s = pair();
		let calls = 0;
		const io: Io = {
			...disk,
			list(dir) {
				// The dry pass before the write lists each of the two sessions twice.
				if (calls++ === 4 + at) throw new Error("gone");
				return disk.list(dir);
			},
		};
		const { status, text } = command(["--write"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain("Sessions that could not be looked at: 1.");
		expect(text).toContain("s.jsonl: its folder cannot be listed (gone)");
		expect(readFileSync(s.other, "utf8")).toContain("session-trim-link");
	});

	it("S21 --undo goes on past a folder that cannot be listed", () => {
		const s = pair();
		command(["--write"], s.dir);
		let calls = 0;
		const io: Io = {
			...disk,
			list(dir) {
				if (calls++ === 0) throw new Error("gone");
				return disk.list(dir);
			},
		};
		const { status, text } = command(["--undo"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain("cannot be listed (gone)");
		expect(readFileSync(s.other, "utf8")).not.toContain("session-trim-link");
	});

	it.each([
		["near its end", -20],
		["after a few bytes", 9],
	])("S22 --undo names a line cut off %s", (_name, keep) => {
		const s = once();
		const whole = statSync(s.h(1)).size;
		run(s.file);
		truncateSync(s.h(1), keep < 0 ? statSync(s.h(1)).size + keep : whole + keep);
		const before = readFileSync(s.h(1));
		const { status, text } = command(["--undo"], s.dir);
		expect(status).toBe(1);
		expect(text).toContain(`${s.h(1)} ends in a half-written added line; left as it is`);
		expect(readFileSync(s.h(1)).equals(before)).toBe(true);
	});

	it("S22 a half-written entry of another kind is not called an added line", () => {
		const s = once();
		appendFileSync(s.h(1), `{"type":"message","id":"half`);
		expect(undoLink(disk, s.h(1))).toBe("none");
	});

	it("S23 --undo says the line is gone when only the disk's confirmation failed", () => {
		const s = once();
		run(s.file);
		const before = statSync(s.h(1)).size;
		const io: Io = {
			...disk,
			sync() {
				throw new Error("I/O error");
			},
		};
		const { status, text } = command(["--undo"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain("from 1 archive.");
		expect(text).toContain("was cut back, but the disk did not confirm it (I/O error)");
		expect(text).not.toContain("could NOT");
		expect(statSync(s.h(1)).size).toBeLessThan(before);
	});

	it("S17 undo reports a file that changed under it and exits non-zero", () => {
		const s = once();
		run(s.file);
		const io: Io = {
			...disk,
			read(path) {
				const got = disk.read(path);
				appendFileSync(path, "another writer\n");
				return got;
			},
		};
		const { status, text } = command(["--undo"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain(`Problem: ${s.h(1)} changed after it was read; left as it is`);
		expect(readFileSync(s.h(1), "utf8")).toEndWith("another writer\n");
	});

	it("S17 a failed cut-back names the file and ends the writing", () => {
		const s = twice();
		const before = readFileSync(s.h(2));
		const io: Io = {
			...disk,
			write: (fd, line) => writeSync(fd, line.subarray(0, 10)),
			truncate() {
				throw new Error("read-only file system");
			},
		};
		const { status, text } = command(["--write"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain(`${s.h(1)} could NOT be cut back`);
		expect(text).toContain("history2  write failed: not written: writing stopped");
		expect(readFileSync(s.h(2)).equals(before)).toBe(true);
	});

	it("S17 an undo that cannot cut a file back names it and ends", () => {
		const s = twice();
		run(s.file);
		let calls = 0;
		const io: Io = {
			...disk,
			truncate(fd, size) {
				if (calls++ === 0) throw new Error("read-only file system");
				ftruncateSync(fd, size);
			},
		};
		const { status, text } = command(["--undo"], s.dir, io);
		expect(status).toBe(1);
		expect(text).toContain(`${s.h(1)} could NOT be cut back`);
		expect(calls).toBe(1);
	});

	it("refuses an unknown flag without reading a session", () => {
		expect(command(["--yes"], "/nonexistent").status).toBe(2);
		expect(command(["--write", "--undo"], "/nonexistent").status).toBe(2);
	});
});
