/**
 * Runs `check`; when it throws, rethrows with `facts()` appended, so a failed row
 * carries the state it saw. `facts` runs only on failure, so a passing row reads
 * nothing. Used by the rows that flake under load (#38, #39, #40).
 */
export function withFacts(facts: () => string, check: () => void): void {
	try {
		check();
	} catch (e) {
		const detail = e instanceof Error ? e.message : String(e);
		throw new Error(`${detail}\n--- facts at failure ---\n${facts()}`);
	}
}
