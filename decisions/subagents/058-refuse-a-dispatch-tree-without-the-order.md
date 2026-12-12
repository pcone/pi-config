---
title: "Refuse a spawn whose dispatch tree does not hold the work order the parent read"
type: decision
status: accepted
date: 2026-12-12
---

# Refuse a dispatch tree without the order

**Ruling (owner, 2026-12-12, pi-config#51, "Agree"):** https://github.com/pcone/pi-config/issues/51#issuecomment-7639437314

**What.** A `subagent` spawn that passes `workOrderPath` is refused when the tree the child would run in does not hold the order the parent checkout read:

- Compared by blob, not existence. Both sides hash the path (`git hash-object -- <relativePath>`), never the bytes read, so each applies its own checkout's clean filter and the blob compared is the blob git would store for that content — `HEAD:<order>` when the copy is clean. An eol repo (`.gitattributes` `text eol=crlf`, `core.autocrlf`) checks a CRLF copy out of git's LF blob; hashing the bytes on disk names a blob no commit holds, in the record's `--wo_blob` too. An absent copy, a directory at the order path, and a present-but-different one (an older committed copy from a `baseRef`) are all refused.
- Refused before the child process starts, and before any worktree is left behind. The refusal is a returned tool error in the shape of the existing `workOrderPath file not found … Spawn aborted` message, naming the order path, the dispatch tree and the base it was cut from. It is not a throw. A discard that fails is named in that text — the tree, or the branch when only the branch survived — because the reap of stray trees is meta-driven and a refused spawn writes no meta.
- One check, on every spawn path that passes `workOrderPath`, not a branch of the isolation path. `isolate: false`, and `isolate: true` with no `baseRef` while the carry is on (whose tree is the parent checkout or its carried copy), hold trivially and are allowed. `isolate: true` with `carryUncommitted: false` puts the parent's copy in the tree nowhere, so an order HEAD does not hold is refused there.
- The order is read once, by the parent. `readParentWorkOrder` yields the bytes, the absolute path and the blob; `openWorkRecord` takes that object, so the dispatch record's `--wo_blob` is the blob the tree was checked against — the blob git stores for the order — and no caller can re-resolve the path against the wrong tree. `recordCwd` stays the tree the record file is written into.

**Why.** The tool read the order from the parent checkout, then the record seed re-resolved the same path against the isolation tree (`git hash-object` with `cwd = recordCwd`). A spawn cut from a `baseRef` that predates the order seeded nothing, reported `RECORD FAILURE`, and the implementer ran with no order in its tree — a dispatch that cannot read its own instructions. Refusing at the spawn makes the lie visible before any work starts.

**Rejected.** A record-only fix: hash the parent's copy, seed the record from it, and let the child run with no order. It silences the symptom and leaves the implementer without the file it was dispatched to execute.

**Rewritten pin.** The `pi-config#51` group in `tests/work-record-landing.test.ts` asserted the pre-ruling outcome — the spawn starts and the record is seeded from the parent — so the ruling rewrites it to assert the refusal, rather than keeping a row red that the ruling calls wrong.

**Carried by** `extensions/subagent-async/records.ts` (`readParentWorkOrder`, `dispatchTreeOrderProblem`, `dispatchTreeRefusal`, `openWorkRecord`), the `workOrderPath` check in `extensions/subagent-async/index.ts`, and the tool's `workOrderPath` description.
