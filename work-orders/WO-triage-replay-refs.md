# WO-triage-replay-refs: the replay checkout carries the refs its validator reads

**Origin:** jerry's report from the W591/W607 docs landing (burst job `20261214T081246935679Z-jerry-c50c80806`): `docs_validate` inside `record_at`'s temp checkout crashed with `RuntimeError: pin-branch check: this checkout carries no origin/bug-triage refs`, the job logged `docs_validate: no verdict — a check crashed`, and shipped.
**Repo:** pi-config. **Review policy:** required (`review-code` + `review-tests`).

## Cause

`bin/lib/chatd_replay.py:156` builds the temp tfd checkout with

```python
git fetch --no-tags <mirror> +refs/heads/*:refs/mirror/*
```

then sets `refs/remotes/origin/hamster` to the root commit (`:161`). It runs tfd's `scripts/docs_validate.py` in that tree (`:129`), which runs tfd's `scripts/pin_branches.py:88-101`. That check reads `refs/remotes/origin/bug-triage/*` and raises when the list is empty, because "an unmerged pin cannot be told from a typo".

`refs/mirror/*` is read by nothing: `rg -n 'refs/mirror' --glob '*.py' --glob '*.ts' .` finds only that one fetch line. The refspec is wrong as well as unused — the tree it produces cannot satisfy the validator it exists to run.

## Fix

Fetch heads into the refs a checkout normally has:

```python
git fetch --no-tags <mirror> +refs/heads/*:refs/remotes/origin/*
```

Keep the `update-ref refs/remotes/origin/hamster <root>` after it: the fetch sets `origin/hamster` to the mirror's hamster, and the root-commit override is what makes the validator ask about every citation. Order matters; the override must stay last.

Nothing else changes: the tree is still a temp dir under `scratch`, still removed in `finally`, still carries the `node_modules/agent-chat` symlink.

## Acceptance rows

One new row in `tests/chatd-replay.test.ts`, alongside the existing `record` rows:

| Row | Mutation that must red it |
|---|---|
| `record_at` gives its validator a checkout with `refs/remotes/origin/bug-triage/<name>` present for each `bug-triage/*` head in the mirror, and `origin/hamster` at the root commit | the fetch refspec reverted to `+refs/heads/*:refs/mirror/*` — the row reds naming the missing ref |
| A mirror with no `bug-triage` heads still records: the tree has `origin/hamster` and no `bug-triage` refs, and the run succeeds | (none needed; it is the shape the old fixture had) |

Build the fixture as a real bare mirror (`git init --bare`, commits on `hamster`, one `bug-triage/x` head) whose `scripts/docs_validate.py` is a stand-in that writes `git for-each-ref refs/remotes` output to a path outside the tree (the tree is deleted in `finally`, so the evidence has to land outside it). Assert on that file, not on the tree.

## Constraints

- Python only in `bin/lib/chatd_replay.py`; test-only elsewhere.
- No new CLI flag, env var or public surface.
- `bun test tests/chatd-replay.test.ts` green at the tip. The full suite belongs to the landing seat.
- Report the two mutations' exact output, and `rg -n 'refs/mirror'` at your tip (it must be 0 hits).

## Revision (same day): the fail-open half

tfd's triage seat measured that tfd already fails closed: `scripts/docs_validate.py` exits 2 for "no verdict" and both in-repo readers block on it. The fail-open is here — `record()` (`bin/lib/chatd_replay.py:129`) discards the validator's exit status, and its docstring says so. `record_at` therefore returns normally after a crashed validator, and the burst job ships a snapshot recorded from a run that asked nothing.

Add to the fix:

- `record()` captures the return code. 0 (valid) and 1 (findings) are verdicts and stay silent: the recording's product is the snapshot, not the verdict. Any other code raises `RuntimeError` naming the code, e.g. `tfd's docs_validate reached no verdict (exit 2)`.
- stderr stays inherited, so the validator's own message reaches the job log.
- The docstring's "The validator's own exit status is not checked" becomes what is now true.

Acceptance rows: a stand-in exiting 2 reds with that `RuntimeError`; a stand-in exiting 1 records normally. The existing stand-in exits 3 — change it to 1, so the row it serves keeps testing the recording.
