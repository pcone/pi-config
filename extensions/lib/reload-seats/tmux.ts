/**
 * The one tmux reader for pi seats: `tmuxWindows` lists every pane, and `tmuxIo`
 * filters that list for the panes `bin/reload-pi-seats` reloads. The supervisor
 * uses the same `tmuxWindows` to find or create `main:<seat>` windows.
 */

import { execFileSync } from "node:child_process";
import type { TmuxIo } from "./reload.ts";

export interface Window {
	session: string;
	window: string;
	pane: string;
	command: string;
	path: string;
}

/**
 * tmux with the arguments it was given, and its stdout. stderr is captured, not inherited: a
 * failed call's text belongs in the error, and a caller that tolerates "no server yet" must not
 * print the client's complaint into the journal of a pass that carried on.
 */
export function tmuxExec(args: string[]): string {
	return execFileSync("tmux", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Pane commands that mean a shell is waiting for keys, as `pane_current_command` reports them. */
export const SHELL_COMMANDS: readonly string[] = ["bash", "dash", "fish", "ksh", "sh", "zsh"];

/** Every pane, unfiltered. The one `list-panes` call in the repo. */
export function tmuxWindows(exec: (args: string[]) => string = tmuxExec): Window[] {
	const format = "#{session_name}\t#{window_name}\t#{pane_id}\t#{pane_current_command}\t#{pane_current_path}";
	return exec(["list-panes", "-a", "-F", format])
		.trim()
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => {
			const [session, window, pane, command, path] = line.split("\t");
			return { session, window, pane, command, path } as Window;
		});
}

/** The reload pass's tmux port. `exec` is injected by the characterisation rows. */
export function tmuxIo(exec: (args: string[]) => string = tmuxExec): TmuxIo {
	const capture = (id: string): string => exec(["capture-pane", "-p", "-t", id]);
	return {
		piPanes: () =>
			tmuxWindows(exec)
				.filter((w) => w.command === "pi")
				.map((w) => {
					const name = capture(w.pane).match(/• ([A-Za-z0-9._-]+)\s*$/m)?.[1];
					return { id: w.pane, label: name ? `${name} (${w.pane})` : w.pane };
				}),
		capture,
		sendReload: (id) => {
			exec(["send-keys", "-t", id, "-l", "/reload"]);
			exec(["send-keys", "-t", id, "Enter"]);
		},
		sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
		now: () => Date.now(),
	};
}
