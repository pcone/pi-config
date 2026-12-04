/**
 * Test-only extension: prices the faux provider's assistant messages, and supplies
 * a compaction with scripted usage. Faux always reports cost 0, and pi's default
 * summary can split a turn into two calls, one of which may carry no usage. So
 * `globalThis.__fauxCompactionCost`, when set, makes the compaction come from this
 * extension with exactly that cost. Loaded before the extension under test, so the
 * extension under test sees the priced message and the compaction entry.
 */
export default function (pi: { on: (event: string, handler: (event: any) => unknown) => void }) {
	pi.on("message_end", (event: { message: any }) => {
		const m = event.message;
		if (m.role !== "assistant") return undefined;
		const queue = (globalThis as { __fauxCosts?: number[] }).__fauxCosts;
		const total = queue?.shift();
		if (total === undefined) return undefined;
		return { message: { ...m, usage: { ...m.usage, cost: { ...m.usage.cost, total } } } };
	});

	pi.on("session_before_compact", (event: { preparation: any }) => {
		const total = (globalThis as { __fauxCompactionCost?: number }).__fauxCompactionCost;
		if (total === undefined) return undefined;
		const p = event.preparation;
		return {
			compaction: {
				summary: "compacted by the test",
				firstKeptEntryId: p.firstKeptEntryId,
				tokensBefore: p.tokensBefore,
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
				},
			},
		};
	});
}
