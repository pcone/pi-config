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
	mkdtempSync,
	openSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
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
		expect(text).toContain("child=u2 parent=a1");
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
		expect(why(run(s.file))[0]).toContain("no trim marker matches");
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
		expect(why(run(s.file, io))[0]).toContain("no trim marker matches");
		expect(readFileSync(s.h(1), "utf8")).toBe(jsonl(dropped));
		expect(why(run(s.file))).toEqual(["inferred"]);
	});

	it("S5 a trim whose archive is missing, right after this one, refuses it", () => {
		const s = once();
		appendFileSync(s.file, jsonl([marker(2, [msg("gone", "a2")])]));
		expect(why(planSession(disk, s.file))[0]).toContain("missing");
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
		expect(command(["--undo"], s.dir)).toMatchObject({ status: 0, text: expect.stringContaining("from 1 archives") });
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
		expect(command([], s.dir).text).toContain("entries that follow one in no file: 2");
	});

	it("S10 an archive one line shorter than its marker states is refused", () => {
		const s = once();
		writeFileSync(s.h(1), jsonl(s.dropped.slice(0, 1)));
		expect(why(planSession(disk, s.file))[0]).toContain("no trim marker matches");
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
		["a line that does not parse", "cannot be read (SyntaxError); run again", (s: ReturnType<typeof once>) => appendFileSync(s.h(1), "{torn\n")],
		["a live file that cannot be read", "cannot be read", (s: ReturnType<typeof once>) => chmodSync(s.file, 0)],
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
		expect(text).toContain(`cut at ${cut.slice(0, 10)} ${cut.slice(11, 16)}; before: reply, after: your message`);
		expect(text).toContain("because an archive or an earlier entry is missing: 1.");
		expect(text).toContain(
			"If you agree, run with `--write`: 1 lines are added, nothing else changes. `--undo` takes them out again.",
		);
	});

	it("S16 after a write it says what was added, and counts failed writes apart from refusals", () => {
		const s = twice();
		const good = command(["--write"], s.dir).text;
		expect(good).toContain("Added one line to: 2.");
		expect(good).toContain("Writes that failed: 0.");
		expect(good).not.toContain("If you agree");
		const bad = once();
		const plan = planSession(disk, bad.file);
		writeLinks({ ...disk, write: () => 0 }, plan);
		const text = report([plan], bad.dir, true);
		expect(text).toContain("Added one line to: 0.");
		expect(text).toContain("Writes that failed: 1.");
		expect(text).toContain("Refused and left as they are: 0.");
		expect(text).toContain("write failed: short write; cut back to the original");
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
		expect(text).toContain(`NOT removed: ${s.h(1)} changed after it was read`);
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
