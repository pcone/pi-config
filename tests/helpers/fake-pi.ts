/**
 * A fake pi surface for tests whose subagent dispatch reads the dispatcher's session name
 * (spawn.ts: `pi.getSessionName`, which seatWoOf names the seat from). The default name is
 * a valid peer name, so a dispatch from the fake names a seat. Overrides replace any member.
 *
 * Not for a ctx object: a ctx is not the extension's pi (the session-replacement ctx and
 * `_testSetLiveSessionCtx` argument stay inline).
 */
export function testPi<T extends object>(surface: T): T & { getSessionName: () => string } {
	return { getSessionName: () => "test-seat", ...surface };
}
