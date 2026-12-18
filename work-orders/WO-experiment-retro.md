# WO-experiment-retro: record eleven past results as experiment pages

Status: **ready**, 2026-12-15. Carrier: rokusho. Owner 2026-12-15 (`$MQ0-Blg33GXalOpCz_WP_OYEdWkaxZdpcO_sRVk7et0`), "Yeah agree with all", approving the retro-record list with the rules in `docs/design/experiments.md`.

Each row becomes one page in the named repo's `docs/investigations/`, in the `docs/design/experiments.md` shape, with its script landed and the scratch citation replaced. A row whose method cannot be recovered says so in Limits and keeps its verdict.

| # | What | Verdict | Today | Goes to |
|---|---|---|---|---|
| 1 | 100-request turn stop back-check (2026-12-15) | rejected | one cell in agent-chat `WO-chat-review-recs-2026-12-14.md`; method in chat | agent-chat, with the query over `~/.cache/chat-review/2026-12-14/turns.json`. Done: agent-chat `docs/investigations/turn-request-cap-2026-12.md` (2567d67) |
| 2 | billion-context proxy on pi lanes (2026-12-12) | rejected | `notes/billion-context/` | pi-config. Done: `docs/investigations/billion-context-pi-lanes-2026-12.md` |
| 3 | Per-session wake classifier (2026-12-02) | rejected for now | `notes/wake-classifier/` | agent-chat. Done: agent-chat `docs/investigations/wake-classifier-2026-12.md` (2567d67) |
| 4 | Reviewer and implementer model trial (2026-12-12) | adopted; n=6 | `decisions/model-tiers/006` cites `notes/reviewer-trial/`, `notes/implementer-trial/` | pi-config. Done: `docs/investigations/reviewer-implementer-trial-2026-12.md` |
| 5 | Test runner written in tfd (2026-12-14) | rejected: tfd cannot host it | scratch; cited by `measure-first.md` | tfd; does not close the Rust-or-C row. Done: tfd `docs/investigations/test-speed-2026-12.md` (6ec16c9a2), verdict inconclusive until tfd can host it (owner 2026-12-14 asks for it when feasible) |
| 6 | Why agents re-ask ruled questions (2026-12-15) | study, 18 instances | `notes/ruling-misses/` | tfd, beside `first-review-misses-2026-12.md`. Done: tfd `docs/investigations/ruling-misses-experiment-2026-12.md` (7d25dde55), verdicts per R144 |
| 7 | Real-timer census (2026-12-14/15) | adopted: `quiet()` removed | `notes/test-speed/timer-census-*.md` | agent-chat. Done: agent-chat `docs/investigations/real-timer-census-2026-12.md` (2567d67) |
| 8 | Thread-broadcast wake baseline (2026-12-13) | baseline | number at `measure-first.md`; method in scratch | agent-chat, with the row's Decide. Done: agent-chat `docs/investigations/thread-broadcast-wakes-2026-12.md` (2567d67) |
| 9 | Token replay behind the chat context shrink (mira, 2026-12-14) | baseline | numbers in agent-chat `WO-chat-context-shrink.md`; method in mira's reply | agent-chat. Done: agent-chat `docs/investigations/chat-context-token-replay-2026-12.md` (2567d67) |
| 10 | Linker and PTI bench on tfd-box (2026-11-26) | none written | scratch | write the verdict or delete |
| 11 | OVH billing and flavor rows (closed 2026-12-14) | adopted | closed rows, no link | pi-config. Done: `docs/investigations/ovh-burst-billing-2026-12.md`, scripts in `docs/data/ovh/` |
| 12 | Per-file wall time and RSS of the agent-chat and pi-config bun suites (2026-12-14) | baseline | `docs/data/bun-2026-12-14.tsv` | pi-config. Done: `docs/investigations/bun-profile-2026-12.md`. Partial agent-chat data only. |

Also carried here: the chat-review prompt (agent-chat `apps/chat-review/PROMPT.md`) runs the verdict query of `docs/design/experiments.md` for agent-chat and pi-config before recommending.

Source survey: `~/Developer/notes/science-practice/recommendations.md` (scratch; lands as the first page of this order).
