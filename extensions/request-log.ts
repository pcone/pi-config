/**
 * Request log (docs/design/model-proxy.md § Stage 1). Wraps `globalThis.fetch` on load: a request to
 * a paced provider's host is logged start, head and end to ~/.cache/pi-requests/<UTC date>.jsonl.
 * The hosts come from the model list at each session start.
 *
 * Order: pi installs undici's fetch at start-up (`configureHttpDispatcher`, before extensions load)
 * and keeps a fetch replaced after that (`http-dispatcher.js`, "preserve that deliberate override"),
 * so the wrapper wraps undici's fetch and survives pi's later dispatcher calls.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createLoggingFetch, logWriter, pacedHosts, unwrapFetch } from "./lib/request-log/index.ts";
import { safeNotify } from "./lib/safe-notify.ts";

export default function (pi: ExtensionAPI) {
	let live: ExtensionContext | undefined;
	let hosts: ReadonlySet<string> = new Set();

	/** `logWriter` calls this once per process: a log that cannot be written is noticed, and requests go on. */
	const report = (err: Error): void => {
		const text = `request log: ${err.message}`;
		if (live) safeNotify(live, text, "error");
		else console.warn(text);
	};

	// A reload runs this factory again: wrap the fetch under the old wrapper, not the wrapper.
	globalThis.fetch = createLoggingFetch({
		inner: unwrapFetch(globalThis.fetch),
		hosts: () => hosts,
		write: logWriter(report),
	});

	pi.on("session_start", (_event, ctx) => {
		live = ctx;
		hosts = pacedHosts(ctx.modelRegistry.getAll());
	});
}
