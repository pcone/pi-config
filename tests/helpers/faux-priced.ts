/**
 * Test-only extension: prices the faux provider's assistant messages. Faux always
 * reports cost 0, so each finalized assistant message has its `usage.cost.total`
 * rewritten from `globalThis.__fauxCosts`, in order. Loaded before the extension
 * under test, so the extension under test sees the priced message.
 */
export default function (pi: { on: (event: string, handler: (event: any) => unknown) => void; events: any }) {
	(globalThis as { __fauxPi?: unknown }).__fauxPi = pi;
	pi.on("message_end", (event: { message: any }) => {
		const m = event.message;
		if (m.role !== "assistant") return undefined;
		const queue = (globalThis as { __fauxCosts?: number[] }).__fauxCosts;
		const total = queue?.shift();
		if (total === undefined) return undefined;
		return { message: { ...m, usage: { ...m.usage, cost: { ...m.usage.cost, total } } } };
	});
}
