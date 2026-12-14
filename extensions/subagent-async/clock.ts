/**
 * The one clock behind a child's silence accounting: `lastActivityMs`, the stage-2 silence
 * timer and the sleep-guard heartbeat all read and schedule through it, so a test that
 * installs a fake advances all three together. Production uses the real clock.
 */
export type TimerHandle = ReturnType<typeof setTimeout>;

export interface Clock {
	now(): number;
	setTimeout(cb: () => void, ms: number): TimerHandle;
	clearTimeout(h: TimerHandle): void;
	setInterval(cb: () => void, ms: number): TimerHandle;
	clearInterval(h: TimerHandle): void;
}

const REAL_CLOCK: Clock = {
	now: () => Date.now(),
	setTimeout: (cb, ms) => setTimeout(cb, ms),
	clearTimeout: (h) => clearTimeout(h),
	setInterval: (cb, ms) => setInterval(cb, ms),
	clearInterval: (h) => clearInterval(h),
};

let clock: Clock = REAL_CLOCK;

/** @internal Test seam: install a fake clock; `undefined` restores the real one. */
export function _testSetClock(c: Clock | undefined): void {
	clock = c ?? REAL_CLOCK;
}

export const clockNow = (): number => clock.now();
export const clockSetTimeout = (cb: () => void, ms: number): TimerHandle => clock.setTimeout(cb, ms);
export const clockClearTimeout = (h: TimerHandle): void => clock.clearTimeout(h);
export const clockSetInterval = (cb: () => void, ms: number): TimerHandle => clock.setInterval(cb, ms);
export const clockClearInterval = (h: TimerHandle): void => clock.clearInterval(h);
