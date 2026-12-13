import { describe, expect, it } from "bun:test";
import { paneState, reloadSeats, type TmuxIo } from "../extensions/lib/reload-seats/reload.ts";
import { tmuxIo, tmuxWindows } from "../extensions/lib/reload-seats/tmux.ts";

const R = "─".repeat(40);
const footer = "~/Developer/tfd-sigma (detached) • sigma\n↑8.0M ↓1.2M (auto)";
const idle = ` Idle now.\n\n${R}\n\n${R}\n${footer}`;
const busy = ` Thinking...\n── ⠧ Working ${"─".repeat(30)}\n${R}\n\n${R}\n${footer}`;
const draft = ` Idle now.\n\n${R}\n half a thought\n${R}\n${footer}`;

describe("paneState", () => {
	it("an empty editor with no Working rule is ready", () => expect(paneState(idle)).toBe("ready"));
	it("a Working rule is busy", () => expect(paneState(busy)).toBe("busy"));
	it("text between the last two rules is a draft", () => expect(paneState(draft)).toBe("draft"));
	it("a pane with no editor is an error, not a guess", () => expect(() => paneState(" just a shell\n$ ")).toThrow(/no editor/));
});

function fakeIo(screens: Record<string, string[]>) {
	let t = 0;
	const sent: string[] = [];
	const io: TmuxIo = {
		piPanes: () => Object.keys(screens).map((id) => ({ id, label: id })),
		capture: (id) => (screens[id]!.length > 1 ? screens[id]!.shift()! : screens[id]![0]!),
		sendReload: (id) => void sent.push(id),
		sleep: async (ms) => void (t += ms),
		now: () => t,
	};
	return { io, sent };
}

describe("tmuxWindows", () => {
	it("parses all five fields and keeps every pane", () => {
		const calls: string[][] = [];
		const exec = (args: string[]): string => {
			calls.push(args);
			return "main	delta	%1	pi	/home/agent/Developer/tfd-delta\nmain	shell	%2	sh	/home/agent\n";
		};
		expect(tmuxWindows(exec)).toEqual([
			{ session: "main", window: "delta", pane: "%1", command: "pi", path: "/home/agent/Developer/tfd-delta" },
			{ session: "main", window: "shell", pane: "%2", command: "sh", path: "/home/agent" },
		]);
		expect(calls).toHaveLength(1);
		expect(calls[0]).toEqual([
			"list-panes",
			"-a",
			"-F",
			"#{session_name}\t#{window_name}\t#{pane_id}\t#{pane_current_command}\t#{pane_current_path}",
		]);
	});
});

describe("tmuxIo", () => {
	it("lists exactly the pi panes, labelled from the footer else the pane id", () => {
		const exec = (args: string[]): string => {
			if (args[0] === "list-panes") {
				return "main	delta	%1	pi	/delta\nmain	shell	%2	sh	/home\nmain	anon	%3	pi	/tmp\nmain	edit	%4	vim	/tmp\n";
			}
			if (args[0] === "capture-pane") return args[3] === "%1" ? `x\n• delta\n` : "no footer\n";
			return "";
		};
		expect(tmuxIo(exec).piPanes()).toEqual([
			{ id: "%1", label: "delta (%1)" },
			{ id: "%3", label: "%3" },
		]);
	});
});

describe("reloadSeats", () => {
	it("reloads a ready pane at once, a busy one once it is idle, and never a draft", async () => {
		const { io, sent } = fakeIo({ a: [idle], b: [busy, busy, idle], c: [draft] });
		const out = await reloadSeats(io, { waitMs: 60_000, pollMs: 10_000 });
		expect(sent).toEqual(["a", "b"]);
		expect(out.skipped).toEqual([{ label: "c", why: "a half-typed message is in its editor" }]);
	});

	it("a pane still busy at the deadline is skipped, not sent", async () => {
		const { io, sent } = fakeIo({ b: [busy] });
		const out = await reloadSeats(io, { waitMs: 30_000, pollMs: 10_000 });
		expect(sent).toEqual([]);
		expect(out.skipped).toEqual([{ label: "b", why: "still mid-turn after 30s" }]);
	});
});
