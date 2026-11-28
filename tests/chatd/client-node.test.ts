/**
 * pi runs its extensions on Node, not Bun: the client code the chat extension
 * loads must run there. A Bun-only global (`Bun.sleep`) broke the reconnect
 * after a chatd restart while every Bun-run row passed.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";

const CLIENT = join(import.meta.dir, "../../apps/chatd/client.ts");

describe("chat client under Node", () => {
	it("reconnectWithin retries a failed open and returns its result", () => {
		const script = `
			const { reconnectWithin } = await import(${JSON.stringify(CLIENT)});
			let n = 0;
			const r = await reconnectWithin(async () => { if (++n < 3) throw new Error("down"); return "up after " + n; }, 5000);
			console.log(r);
		`;
		const p = Bun.spawnSync(["node", "--experimental-transform-types", "--no-warnings", "--input-type=module", "-e", script], { env: { PATH: process.env.PATH ?? "" }, stderr: "pipe", stdout: "pipe" });
		expect(p.stderr.toString()).toBe("");
		expect(p.stdout.toString().trim()).toBe("up after 3");
		expect(p.exitCode).toBe(0);
	});
});
