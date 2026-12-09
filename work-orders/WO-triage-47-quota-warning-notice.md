# A quota warning goes through the UI notice path, never the terminal

**order**: WO-triage-47
**issues**: pcone/pi-config#47 (the writer); pcone/pi-config#48 is the reader and is parked on an owner ruling
**status**: open

## Task summary

`warnOnce` (`extensions/lib/quota.ts:627-632`) calls `console.warn`, so under a live TUI the line lands between the editor's two rules (seen in panes `%3` and `%22` on 2026-12-09) and makes `bin/reload-pi-seats` skip the seat. The warning is worth keeping; where it is written is the defect.

## Change

1. `warnOnce(provider, detail, notify?)` writes through `notify` when the caller has one, and to stderr otherwise.
2. Every caller supplies one where a session is in scope: the quota cycle's three closures (`quota.ts:646`, `:674`, `:682`) and `extensions/footer-session-id.ts:404`. A non-interactive process (`bin/`, a print run) keeps stderr.
3. The dedupe stays exactly as it is: one warning per provider per process, whichever sink it uses.

Read pi's API for how an extension tells an interactive session from a non-interactive one. Do not infer it from a flag of ours. If pi gives no such answer, stop with `PREMISE FALSIFIED` and report what the API does give.

## Rows

- A row that a live-TUI warning calls the notifier and calls `console.warn` zero times. **Red today** (there is no notifier).
- A row that a non-interactive warning reaches stderr and no notifier.
- The dedupe row: two details for one provider, one write, whichever sink.

## Prohibitions

- Do not remove the warning or downgrade it to a debug log.
- Do not add a second dedupe or a second message format.
- Do not change `footer-session-id`'s footer rendering.

## Tests

The quota row files plus `bun test tests/footer*.test.ts`, then report; the landing seat runs `bin/test`.
