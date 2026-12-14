/**
 * A tmux control-mode client that turns tmux's own notifications into waits. No
 * polling, no timers: the pane table and each pane's output accumulate from the
 * client's attach onward, and every line re-evaluates the registered waiters.
 */

export interface TmuxWatch {
	/** Resolve when the window named `seat` runs `command`; resolves at once when it already does. */
	command(seat: string, command: string): Promise<void>;
	/** Resolve when the pane of window `seat` has printed `text` since the watch started. */
	output(seat: string, text: string): Promise<void>;
	stop(): void;
}

interface Pane {
	windowId?: string;
	window?: string;
	command?: string;
	output: string;
}

interface Waiter {
	matches(pane: Pane): boolean;
	resolve(): void;
	reject(error: Error): void;
}

/** Notifications that change no matched pane state. */
const ECHOES = ["%begin ", "%end ", "%exit", "%window-add ", "%layout-change "];

const SUBSCRIPTION = "refresh-client -B 'panes:%*:#{window_name}|#{pane_current_command}|#{pane_id}'\n";

/** tmux escapes non-printable bytes as octal in `%output`. */
function decode(text: string): string {
	return text.replace(/\\([0-7]{3})/g, (_, digits: string) => String.fromCharCode(parseInt(digits, 8)));
}

export function watchTmux(opts: { env: NodeJS.ProcessEnv; session: string }): TmuxWatch {
	const child = Bun.spawn(["tmux", "-f", "/dev/null", "-C", "attach", "-t", opts.session], {
		env: opts.env,
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
	});
	const panes = new Map<string, Pane>();
	const waiters = new Set<Waiter>();
	let stopped = false;
	let terminal: Error | undefined;
	let stderr = "";
	void new Response(child.stderr).text().then((text) => void (stderr = text));

	const failAll = (error: Error): void => {
		if (terminal === undefined) terminal = new Error(`tmux-watch: ${error.message}${stderr ? `: ${stderr.trim()}` : ""}`);
		for (const waiter of [...waiters]) {
			waiters.delete(waiter);
			waiter.reject(terminal);
		}
	};
	const evaluate = (): void => {
		for (const waiter of [...waiters]) {
			if ([...panes.values()].some(waiter.matches)) {
				waiters.delete(waiter);
				waiter.resolve();
			}
		}
	};
	const handle = (line: string): void => {
		if (line.startsWith("%session-changed ")) {
			child.stdin.write(SUBSCRIPTION);
			return;
		}
		if (line.startsWith("%subscription-changed panes ")) {
			const sep = line.indexOf(" : ");
			const fields = sep < 0 ? [] : line.slice(sep + 3).split("|");
			const header = sep < 0 ? [] : line.slice(0, sep).split(" ");
			if (fields.length !== 3 || fields.some((field) => field === "") || !/^@\d+$/.test(header[3] ?? "")) throw new Error(`bad pane report ${JSON.stringify(line)}`);
			const [window, command, pane] = fields;
			const current = panes.get(pane) ?? { output: "" };
			current.windowId = header[3];
			current.window = window;
			current.command = command;
			panes.set(pane, current);
			evaluate();
			return;
		}
		if (line.startsWith("%unlinked-window-close ")) {
			const windowId = line.slice("%unlinked-window-close ".length);
			if (!/^@\d+$/.test(windowId)) throw new Error(`bad window-close report ${JSON.stringify(line)}`);
			for (const [pane, current] of panes) if (current.windowId === windowId) panes.delete(pane);
			evaluate();
			return;
		}
		if (line.startsWith("%output ")) {
			const space = line.indexOf(" ", "%output ".length);
			if (space < 0) throw new Error(`bad output report ${JSON.stringify(line)}`);
			const pane = line.slice("%output ".length, space);
			const current = panes.get(pane) ?? { output: "" };
			current.output += decode(line.slice(space + 1));
			panes.set(pane, current);
			evaluate();
			return;
		}
		if (ECHOES.some((prefix) => line === prefix.trimEnd() || line.startsWith(prefix))) return;
		throw new Error(`unhandled control line ${JSON.stringify(line)}`);
	};

	void (async () => {
		const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		let pending = "";
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) {
					if (pending !== "") handle(pending);
					break;
				}
				pending += decoder.decode(value, { stream: true });
				for (let nl = pending.indexOf("\n"); nl >= 0; nl = pending.indexOf("\n")) {
					const line = pending.slice(0, nl);
					pending = pending.slice(nl + 1);
					handle(line);
				}
			}
		} catch (error) {
			failAll(error instanceof Error ? error : new Error(String(error)));
			return;
		}
		failAll(new Error("control client exited"));
	})();

	const wait = (matches: (pane: Pane) => boolean, description: string): Promise<void> =>
		new Promise<void>((resolve, reject) => {
			if (terminal !== undefined) {
				reject(terminal);
				return;
			}
			const waiter: Waiter = {
				matches,
				resolve,
				reject: (error) => reject(error),
			};
			waiters.add(waiter);
			evaluate();
		});

	return {
		command: (seat, command) => wait((pane) => pane.window === seat && pane.command === command, `${seat} never ran ${command}`),
		output: (seat, text) => wait((pane) => pane.window === seat && pane.output.includes(text), `${seat} never printed ${JSON.stringify(text)}`),
		stop: () => {
			if (stopped) return;
			stopped = true;
			failAll(new Error("the watch was stopped"));
			child.kill();
		},
	};
}
