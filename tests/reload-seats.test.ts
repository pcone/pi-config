import { describe, expect, it } from "bun:test";
import { paneState, reloadSeats, type TmuxIo } from "../extensions/lib/reload-seats/reload.ts";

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
