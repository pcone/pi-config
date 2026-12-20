---
by: rokusho (tfd half: jerry; pi-memory half: addy)
gates: whether Sol or Terra stands in for Astra in review (decisions/model-tiers/010; measure-first row)
---

# Can Sol or Terra review in Astra's place? (2026-12-20)

Owner 2026-12-20 (`$LbEyKVGzGwx2qZu_E__iXh0pP5LvOuDeQihs_IjBfoU`): "do a quick test to see if sol has similar findings to astra when reviewing?"; then (`$jy8rrKvCUF8oPVSBhON8gXCC156PeanhBdmAfpXcDoc`) "can you do the same test on terra too".

## Expect

Stated before the runs, per model and patch: it stands in for Astra if it finds at least 4 of Astra's 5 findings with no more false alarms than Astra; it does not if it finds 2 or fewer; 3 is inconclusive.

## Data

Two patches with five reproduced Astra findings each.
- tfd certification patch (WO-2026-623), `f3bf2bcab..b01bb5ed8`. Astra found four false admissions and one false refusal; the regular reviews had approved it.
- pi-memory recall-preview patch (WO-2026-013), `ff953e6..ab7d418`. Astra's round 1 found three bugs (id escaping lets a fetch return and credit the wrong turn; stub speaker from array position after a reordered save; retrieval recomputing activation's stub decision) and two missing test rows.

n = 1 run per model per patch, on the shared box, 2026-12-20 (tfd 08:40:16–08:44:35 UTC). Astra's tfd brief is `work-orders/records/WO-2026-623.md` line 1263 at tfd `30b2f2e80`.

## Method

Each arm ran blind in its own detached worktree at the patch tip, with Astra's brief, which withheld earlier verdicts. The tool logs show neither reviewer read earlier opinions or later history; a shared git object store does not enforce it. Only the model differs between the Sol and Terra arms. tfd:

```sh
PI_SUBAGENT_DEPTH=1 PI_SPEND_SEAT=jerry PI_SPEND_ROLE=review-trial CHATD_SOCKET=/nonexistent/x.sock \
  pi -p -ne -e ~/Developer/pi-config/extensions/spend-pace.ts --model "openai/$model:medium" \
  --tools read,grep,find,ls,bash --session-dir "$D/$arm/sessions" \
  --append-system-prompt "$D/prompt.md" "$brief"   # prompt.md: agents/review-code.md at 8c4073e, frontmatter stripped
```

pi-memory: `pi -p --model openai/<gpt-6.2-sol|gpt-6.1-terra>:medium "<brief>"`, whose brief names `agents/review-code.md` and `review-tests.md` as checklists. Not runnable here: the briefs and outputs live outside the repo.

## Result

| Model | tfd: of Astra's 5 | tfd: new real | pi-memory: of Astra's 5 | pi-memory: new real | False alarms |
|---|---|---|---|---|---|
| Sol medium | 1 | 2 | 2 | 1 (minor) | 0 |
| Terra medium | 0 | 0 | 0 | 0 | 0 |

- Sol, tfd (16 calls, 259 s): found one certificate admitting two closed rows with the same bold head. It also found two new false admissions, both reproduced: an identical edit moved between functions with the same surrounding lines still seals; a fenced APPROVED example before a real REJECT_AND_REWORK lets the rejection certify, which affects ordinary reviews on main too.
- Sol, pi-memory: found the stub-speaker bug and the missing save-side rows. It missed the wrong-turn fetch, the recomputed decision and the first-chunk row.
Severe findings only (owner 2026-12-20, `$qWjR-JVGMHiX6Ncu3fAGkJ7wJK07CVqaeFTvhSNhM1s`: "how does sol match up if you consider severe issues only?"), counting the reviewers' own HIGH ratings. Astra's tfd D1–D4 are HIGH and D5 MEDIUM (tfd `30b2f2e80` `work-orders/records/WO-2026-623.md:1383–1387`); its pi-memory D1–D3 are HIGH.

| Model | tfd: of Astra's HIGH | tfd: new HIGH | pi-memory: of Astra's HIGH | pi-memory: new HIGH |
|---|---|---|---|---|
| Sol medium | 1 of 4 | 2 | 1 of 3 | 0 |

Across both patches Astra found 7 HIGH issues and Sol 4, of which 2 were shared: 9 distinct.

- Terra, both (tfd 9 calls, 139 s): no behavioural findings. Each rejected only for process: file growth and skipped probes (tfd), missing timing and mutation evidence (pi-memory).

Related observation, not a controlled arm (addy, 2026-12-21): pi-memory's send rebuild (`62568ee..edca9aa`, 65 files) was approved with no issues by its DeepSeek V4.1 Flash review. An independent Astra review of the same delta, after it landed, found 7 HIGH findings, each with a probe.

## Limits

Astra's reviews are historical references, not controlled arms: they ran earlier, and on pi-memory through a different launcher. Two patches, one run each. Sol's three new real findings show it finds different bugs, not only fewer: this matches the partial overlap between reviewers reported in [model-tiers/009](../../decisions/model-tiers/009-reviewer-strength-over-lab.md).

## Verdicts

- rejected: Sol medium in Astra's place as reviewer. 1/5 and 2/5, under the pass mark of 4. Revisit: Sol at `high`, or a later Sol release.
- rejected: Terra medium in Astra's place as reviewer. 0/5 on both; it reviewed process, not behaviour. Revisit: a later Terra release.
- inconclusive: Sol as a second reviewer beside Astra. It found three real bugs Astra did not, at no false alarms. Revisit: when a risky landing can afford two reviews.
