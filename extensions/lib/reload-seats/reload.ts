/**
 * Send `/reload` to every pi session in tmux once it is between turns. A slash command typed
 * mid-turn is queued as a message to the model, not run, so a busy pane is retried until it
 * is idle or the wait ends. A pane holding a half-typed message is never touched.
 * Only the literal `/reload` is typed, and only into panes whose command is `pi`.
 */

export type PaneState = "ready" | "busy" | "draft";

const RULE = /^─{10,}\s*$/;

/** A pane's state from its visible text: busy while a `Working` rule shows, draft when the editor between the last two rules holds text. */
export function paneState(text: string): PaneState {
	const lines = text.split("\n");
	if (lines.some((l) => l.startsWith("──") && l.includes("Working"))) return "busy";
	const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []));
	if (rules.length < 2) throw new Error("reload-pi-seats: no editor found in the pane (expected two rule lines)");
	const [a, b] = rules.slice(-2) as [number, number];
	return lines.slice(a + 1, b).some((l) => l.trim() !== "") ? "draft" : "ready";
}

export interface Pane {
	id: string;
	/** The seat name the footer shows, or the pane id when none does. */
	label: string;
}

export interface TmuxIo {
	/** Panes whose current command is `pi`. */
	piPanes(): Pane[];
	capture(id: string): string;
	sendReload(id: string): void;
	sleep(ms: number): Promise<void>;
	now(): number;
}

export interface Outcome {
	reloaded: string[];
	/** Panes left alone, with why. */
	skipped: { label: string; why: string }[];
}

export async function reloadSeats(io: TmuxIo, opts: { waitMs: number; pollMs: number }): Promise<Outcome> {
	const out: Outcome = { reloaded: [], skipped: [] };
	let pending = io.piPanes();
	const deadline = io.now() + opts.waitMs;
	for (;;) {
		const busy: Pane[] = [];
		for (const pane of pending) {
			const state = paneState(io.capture(pane.id));
			if (state === "ready") {
				io.sendReload(pane.id);
				out.reloaded.push(pane.label);
			} else if (state === "draft") out.skipped.push({ label: pane.label, why: "a half-typed message is in its editor" });
			else busy.push(pane);
		}
		pending = busy;
		if (pending.length === 0) return out;
		if (io.now() >= deadline) {
			for (const p of pending) out.skipped.push({ label: p.label, why: `still mid-turn after ${opts.waitMs / 1000}s` });
			return out;
		}
		await io.sleep(opts.pollMs);
	}
}
