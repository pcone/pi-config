# WO-jerry-seat: Jerry, a second tfd integrator on GPT-6.3 Astra

Status: **in progress**: Jerry runs (tmux `main:jerry`, `~/Developer/tfd-jerry`); steps 4 and 6 are Jerry's and charlie's first joint work. 2026-12-14. Integrator: vps-setup.

## Ruling

[sessions/009](../decisions/sessions/009-sounding-board-seat.md) and its supersession note (owner 2026-12-14). The note's "What holds now" list is the spec.

## Mechanism

1. **Model.** Done (28ee2b8): `models.json` adds `openai/gpt-6.3-astra`. Remove the entry once pi's downloaded catalog lists 6.3. Jerry stays under the 272k window. Above 272k input, OpenAI prices the whole request at the long-context rate, so never raise the window (owner 2026-12-14, `$RrQt28Jco_BQSXfz6plLmNbIV_KGryDphiKH9ad9TL4`: "if there's a price bump I'm good with always sticking below it, 272k is plenty for our needs anyway").
2. **Sign-in.** Done 2026-12-14: pi's `openai` provider is signed in to the owner's ChatGPT account. This is OpenAI's documented plan-usage flow for open-source apps. The `openai-codex` sign-in is not used, and was signed out (owner 2026-12-14, `$bIgXmKfF_SL_EzSITO31UgcZ0uHjnKreJrW8F8238vs`).
3. **Seat.** A pi seat named `jerry`, in its own tfd worktree, carrying the integrator instructions charlie works under. Those instructions are one shared text, never a copy per integrator. Where today's text names charlie as *the* integrator, it is rewritten for two.
4. **Lane ownership.** One record says which integrator owns each lane, and an integrator claims a free lane there before dispatching to it. A dispatch to a lane the sender does not own is refused. Find where lane state lives (`rg` the seat files, `WO-idle-lanes` and chatd) and put the claim there, not in a new file.
5. **At the cap.** Jerry stops on OpenAI's usage-limit refusal (owner 2026-12-14, SL14). A separate relief seat on GPT-6.2 Sol through OpenRouter takes Jerry's lanes until the reset: WO-jerry-relief (owner 2026-12-14, `$HS3tzN8Ry8Ekzv8keUh6mWPXH9Ug33HITXCER_arRok`).
6. **Design between peers.** In the integrator instructions: before registering an owner question about tfd design, the asking integrator puts it to the other one in a thread. The question goes up with the other's view stated, or with "agreed" if they agree.
7. **Retire `pi-oracle`.** Delete `~/.claude/skills/pi-oracle` and every live pointer (`rg -l pi-oracle` across pi-config, tfd and `~/.claude`). Add a supersession note to each decision that names it.

## Preparatory refactor

The integrator instructions name charlie as the only integrator. Make the text integrator-neutral first, behind the existing instruction tests, then add Jerry.

## Acceptance

- Jerry runs on `openai/gpt-6.3-astra`, registered on chat as `jerry`.
- A row shows that a dispatch to a lane owned by the other integrator is refused, and a claim of a free lane succeeds.
- After retirement, `rg -l pi-oracle` finds no live pointer.

## Prohibitions

- No Claude process is started or driven (external-tools/013).
- No second copy of the integrator instructions.
