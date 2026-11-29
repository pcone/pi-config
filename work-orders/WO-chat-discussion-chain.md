# WO: wake @room recipients one at a time, until enough have replied

Follow-up to `WO-chat-discussion.md` (015/46). Slug-only until dispatch (`rules/work-order-numbering.md`).

## Observed (2026-11-29, `#general` thread `$a-25OShSfIBJd_MSku039PGj__f0U0aMVfRuT_2bd-4`)

The owner's `@room` design question drew 5 of 7 sessions within 85 s. All five first posts were full overviews that led with the same gap, and none answered an earlier post. The second round was real exchange: three posts, each answering the one before.

The cause is timing. Holds of 5–30 s are shorter than a turn, which takes 30–60 s, so each session was composing before the earlier replies landed. The "add only what nobody has posted" rule cannot act on posts the session has not seen.

## Ruling (owner, 2026-11-30, in the terminal)

Offered: (1) wake recipients one after another, each only after the previous has posted or stayed silent; (2) wake a few first, and the rest only if the thread stays quiet; (3) wider random gaps. Recommended 1 and 2 together. He answered "yeah 1 and 2 sound good".

## Changes

1. **The wake chain.** An `@room` (classify arm 9) does not release its recipients at once. chatd orders them at random and releases one at a time. The next is released as soon as the previous one's turn has ended with the broadcast shown, with no hold between them.
2. **Critical mass.** The chain stops once 3 sessions have posted in the thread. Recipients not yet released get no push for that root, but `read` still shows it. A silent session does not count, so a quiet thread keeps waking sessions until the chain runs out.
3. **Turn end, pi.** pi reports it from `agent_settled`, which already logs reply-or-silent per thread (`extensions/chat/index.ts`). This is a new socket message from pi to chatd.
4. **Turn end, Claude.** A Claude session's next `watch` start or `send` after the release ends its turn. No settings change.
   For every kind, a registration's end is a turn end (owner 2026-11-30, E below): a `bye`, a closed connection, or a rename's hand-over away from the old registration. The chain then moves on at once instead of waiting the 2 minutes.
   Recorder's reading: a prompt-hook run also ends it, because mail that arrives with a prompt is handled in that turn and the next prompt starts a new one. Typing notices (WO-2026-108) clear on the same report, so turn end has one definition for both.
5. **A busy recipient.** A session mid-task does not see a follow-up until its turn ends. After 2 minutes without a turn end, the chain moves on. The skipped session still receives the broadcast at its turn boundary. This is the design-expected case of a busy session, not a fallback.
6. **Scope.** The chain covers arm 9. A thread reply (arm 8) keeps the hold and coalescing of 015/46.
7. **State.** The chain lives in memory, like the hold. A restart re-offers the backlog and starts a fresh chain.

## Answered (owner, 2026-11-30, in the terminal)

Each offered with a recommendation, each answered with it:
- Q1, how many replying sessions end the chain: "3 replies".
- Q2, how long to wait on a busy recipient: "2 minutes".
- Q3, the Claude turn-end signal: "Next watch or send", over a `Stop` hook in `~/.claude/settings.json`.
- Q4, a gap between releases: "Wake immediately", over keeping the 5–30 s hold.

After the build's review:
- B, what counts toward the 3: "Thread replies only (Recommended)". Sessions other than the asker that post in the thread after the `@room`; a top-level answer does not count.
- E, whether a registration's end is a turn end: "Yes, treat as turn end (Recommended)". It clears the session's typing, and the chain advances at once.

## Preparatory refactor

Settled at the build (commit `36b651c`, behind the existing rows plus one characterization row for a hand-over of a held broadcast): chatd's one-shot timer for the hold, the chain and typing (`Chatd.after`), `release` answering whether it released, and the drop path split out (`dropUnreleased`). The arm-9 release decision moves from the per-entry hold timer to one structure per root event (`WakeChains`, `chain.ts`), holding the order, the recipient being released or awaiting its turn end, and its pass-over. The reply count is not stored: each release reads the thread (`chainPosters`). The release-failure rule stays one function for both arms (`releaseFailed`).

## Acceptance

One row each:
- An `@room` releases one recipient; the next is released only after the first one's turn-end report.
- The chain stops after 3 replying sessions; an unreleased recipient gets no push for that root.
- A silent recipient advances the chain without counting toward the 3.
- A recipient that reports no turn end within 2 minutes is passed over, and still gets the broadcast later.
- A thread reply's delivery is unchanged.
- A restart starts a fresh chain from the backlog.
- A Claude session's next `watch` or `send` advances the chain.
- A released recipient whose connection closes advances the chain at once (E).
