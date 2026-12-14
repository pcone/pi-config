import type { Clock, TimerHandle } from "../../extensions/subagent-async/clock.ts";

/** A `Clock` a row steps by hand: `advance(ms)` fires every due timer in deadline order, the clock at each deadline. */
export function fakeClock(start: number = Date.now()): Clock & { advance(ms: number): void; pending(): number } {
	let now = start;
	let nextId = 1;
	const timers = new Map<number, { at: number; cb: () => void; every?: number }>();
	const add = (cb: () => void, ms: number, every?: number): TimerHandle => {
		const id = nextId++;
		timers.set(id, { at: now + ms, cb, every });
		return { id, unref() {} } as unknown as TimerHandle;
	};
	const idOf = (h: TimerHandle) => (h as unknown as { id: number }).id;
	return {
		now: () => now,
		setTimeout: (cb, ms) => add(cb, ms),
		setInterval: (cb, ms) => add(cb, ms, ms),
		clearTimeout: (h) => void timers.delete(idOf(h)),
		clearInterval: (h) => void timers.delete(idOf(h)),
		pending: () => timers.size,
		advance(ms) {
			const end = now + ms;
			for (;;) {
				let due: [number, { at: number; cb: () => void; every?: number }] | undefined;
				for (const e of timers) if (e[1].at <= end && (!due || e[1].at < due[1].at)) due = e;
				if (!due) break;
				const [id, t] = due;
				now = t.at;
				if (t.every) t.at += t.every;
				else timers.delete(id);
				t.cb();
			}
			now = end;
		},
	};
}
