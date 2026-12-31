# 0002. AI proposes, deterministic code decides

- **Status:** Accepted
- **Date:** 2026-10-27
- **Related:** AGENTS.md invariants I1 and I4; baseline audit R-01, R-02, R-07, R-19

## Context

The bot uses Claude to read messy guesses ("john three sixteen"), judge free-text Riddle and Emoji
Bible answers, write hints, cheer winners and draw emoji clues. Model output can be wrong, and
it can be steered: players write the messages and choose their WhatsApp display names, and both
reach the prompts. In a live game with real scores, one wrong or manipulated reply can award
points, close a game for everyone, or post something to the whole group.

## Decision

AI output may **interpret, rank or draft**. Only non-AI code **awards points, writes state, or
posts to the group unchecked**.

- When AI interprets a message, deterministic code makes the decision. Example: `aiReadGuess`
  returns a reference, and `isCorrect` compares it with the answer, which the AI never sees.
- AI-drafted text is posted only after a deterministic check, or with a non-AI fallback.
- Untrusted text (player messages, names, sheet content) goes in the user turn, delimited, never in the system prompt (I4).

## Current exceptions, tracked for removal

These break the decision today. Remove each line when a PR fixes it.

**Posted to the group unchecked:**

4. `celebrate`: the AI cheer, built from the player-chosen display name, is posted as written. The name is now sent as delimited data, but the reply is still unchecked. R-02.
5. `makeEmoji`: only ASCII letters and digits are rejected, so letters from other scripts would pass. R-19.

R-07 is resolved. `src/domain/hint-check.ts` rejects a hint with the book name, a digit or a word of the verse over
3 letters. After one retry the bot posts the clue's first word instead.

R-01 is resolved. Bible Riddle and Emoji Bible wins require a deterministic match against
the sheet. A listed answer wins without the AI. A description wins when code verifies one of:

1. the proposed identity against the listed answers, and the full original guess against a reviewed
   Evidence phrase; or
2. (amended 2026-12-31) the proposed verses against the row's `Reference`, and the player's own words
   against those verses in the King James Version (`src/domain/evidence.ts`). The same chapter isn't enough,
   because it can hold several stories. If the row gives only a chapter, the listed answer's own words must be
   in the verses the AI gave. Common words count for little, and names from other stories, numbers that count
   something else, negation and lists are refused. A riddle also needs the right thing, and the right owner.

The second way relies on the AI not knowing the answer. With an AI that always agrees with the player, the
word check alone still let through 12 of 112 wrong guesses (`test/unseen-answers.eval.test.ts`). So the clue,
answer list, evidence, reference and passage must never be given to the interpreter. The judges can still
trigger a 🤔 or 👀 reaction. `AI_JUDGING=off` disables them.

## Consequences

- New AI features need a deterministic check, or no power over points, state or posts, before they
  can merge. Reviewers check this against I1.
- Unlisted descriptions that a person would accept can win only through the passage check, so a row
  without a `Reference` still needs Evidence phrases.
- Removing exceptions 4–5 is migration work. TODO(owner): choose the phase or PR for each.
- Changes to `src/ai.ts` or prompts also need a live eval run (AGENTS.md Testing 2).
