/**
 * The two ways a shared file is published. Both write the whole file to a temp
 * name first, so a reader never sees a partial one.
 */
import { linkSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

/** Create `file` with `text`, failing if it exists. Returns whether this call created it. */
export function publishNew(file: string, text: string): boolean {
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, text);
	try {
		linkSync(tmp, file);
		return true;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		return false;
	} finally {
		unlinkSync(tmp);
	}
}

/** Replace `file` with `text`, creating it if absent. */
export function replaceFile(file: string, text: string): void {
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, text);
	renameSync(tmp, file);
}
