# chat_turns selftest fixtures

`python3 docs/data/chat_turns.py --selftest` runs `build()` over these directories and
checks the rows below (R11b is a corrupt line; most rows use their own fixture dirs; R16 and R17 read `sessions/`). `bun test tests/session-log.test.ts` runs the selftest. No network.

| dir | row | pins |
|---|---|---|
| `sessions/` | R6 to R10, R16, R17 | Read with the window 2026-05-01 to 2026-05-02. Three files, eight turns, six of them in the window (below). |
| `bad-usage/` | R11 | An assistant usage object without `cacheRead` is an error naming the key. |
| `corrupt/` | R11b | One unparseable line after a turn's user message: that turn is in `incomplete_turns` with `lost_lines` 1. |
| `lost-inner/` | R22 | One turn with two unparseable lines (`lost_lines` 2), then a turn with a `[1,2]` line after its user message (`lost_lines` 3: its own line and the two it carries). Built with no window. |
| `lost/` | R19 to R21 | `2026-05-01T10`: an unparseable line before the first turn, then that turn with an unparseable line after its assistant message (`lost_lines` 2), then a `thread` turn that carries the line (`lost_lines` 1), then a complete `thread` turn (1 request, 7 input, 40 cache read, 3 output). `2026-05-01T11`: a header and an unparseable line, no turn (`lost_outside_turns` 1). `2026-04-30`: a turn with lost lines, outside the window. |
| `lost-between/` | R23 | A complete turn, then the next turn's chat injection unparseable: both turns are incomplete, and no turn counts as kind none. |
| `golden.json` | R11 | `build()` over `sessions/` in the window. |
| `queued/` | R12 | Two queued entries, an assistant message, then their user messages: each claims its own message by event id, and the message between stays in the running turn. |
| `interleaved/` | R13 | A human prompt between an entry and its user message is kind `none`; the entry's turn starts at its own message. |
| `ambiguous/` | R14 | A user message holding the event ids of two entries is a DataError naming the file and the ids. |
| `unclaimed/` | R15 | One entry no user message claims is counted under `errors.unclaimed.direct`, and the run exits 0. |
| `multi/` | R18 | One `room` entry with three events (scout in general, lark in c-ops, scout in c-ops) and one reply. The turn's `from` is `[lark, scout]` and its `room` is `[c-ops, general]`. Each key counts the turn once, so scout counts once although two events name it. |
| `thread-ref/` | R24 | Two pending `room` entries, `ev-r1` (a reply labelled `thread ev-r2`) and `ev-r2` (the root). Each user message claims only its own entry; the `thread ev-r2` reference in the first label does not claim the root entry. |
| `labels/` | R25 | Four pending entries: owner `#peers` reply and root labels with thread and plural broadcast fields, a peer direct label `[peer:scout, ev-v3]`, and a peer room label. The first message's body mentions pending `ev-v4` in prose; each message claims only its own entry. |
| `split/` | R26 | One entry with two event ids (`ev-s1`, `ev-s2`); a message carrying only `ev-s1`'s label is a DataError naming the file and missing `ev-s2`. |

`sessions/`:

- `c0a00001…` (2026-05-01): a `direct` turn from the owner, `chat_read` then `chat_send`
  (posted). A human prompt, kind `none`, reads only (no action). A `thread` turn: a 429,
  then a reply (no action). A `room` turn that runs `bash`, then a `terminated` error
  (acted). A `thread` turn: `502 Bad Gateway`, then a reply. The `direct` entry carries
  the `dm` field of the chat extension.
- `c0a00002…` (2026-05-02 23:00): a `room` turn that starts 23:50 and replies 00:10 on
  2026-05-03. It stays in the window (its start day). A `direct` owner turn that starts
  on 2026-05-03 is outside it.
- `c0a00003…` (2026-04-30): before the window.

`golden.json` is `build()`'s output as JSON, including `by_room`, `by_sender` and each turn's `from` and `room`. After a change to a fixture or to the
output, regenerate it with `build(<sessions>, "2026-05-01", "2026-05-02")` and check
the diff by hand.
