// Manual-only gate for rows that make billed model calls (owner ruling 2026-12-02).
// Run them with `LIVE_MODEL_TESTS=1 bun test <file>`; unset, they are skipped.
export const LIVE = process.env.LIVE_MODEL_TESTS === "1";
