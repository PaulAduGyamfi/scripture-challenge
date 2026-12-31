# Case study: when right answers were marked wrong

- **Status:** Draft. Built and tested offline. The live AI evaluation and the first real games are still to come
- **Date:** 31 December 2026
- **Sources:** seven screenshots of the group chat, the code before and after (from `c76a7a6`), and offline test runs
- **Related:** [finding a silent AI failure](ai-judge-silent-failures.md), [ADR 0002](../adr/0002-ai-proposes-deterministic-code-decides.md)

## Summary

In Emoji Bible, players described the right story in several ways and kept getting 🤔. One wrote that
everyone was saying the same thing in different words. Another thought the bot had broken. The
points went to the first person to type something close to the title in the sheet.

The bot wasn't broken. It was following a rule that was too strict: a description could win only by
repeating a phrase prepared in advance. The fix asks a different question. Not "is this one of the
phrases we listed?" but "does this describe the same Bible passage?" The AI proposes a passage
without knowing the answer, and code decides.

## 1. The problem

The story was the cupbearer and the baker (Genesis 40). Examples here are paraphrased, not quoted.

| Kind of guess | What happened | Why |
|---|---|---|
| Both men named, with more of the story around them | No win | An extra "and", or a "don't" in the storytelling, cancelled the answer |
| "Butler" for "cupbearer" | 🤔 | No synonyms, although the King James Version itself says "butler" |
| A clear description of the scene | 🤔 | It matched no prepared `Evidence` phrase |
| The right person, but no story | 🤔 | The same reaction as a completely wrong name |

A riddle had shown the same pattern: naming the main thing in the answer got no useful reply.

The cost was trust. A wrong 🤔 tells a player to abandon a right answer.

## 2. Why not just add the missing phrases?

That fixes one question. Every new story would need its own list, and players would still find wording
nobody predicted. The owner asked for a fix that covers future questions too.

## 3. Options considered

| Option | Decision | Reason |
|---|---|---|
| Add phrases to the sheet for each story | Rejected | Fixes one question at a time |
| Let the AI decide who is right | Rejected | Breaks the rule that AI never awards points (I1) |
| Retrieval (RAG) for the AI | Rejected | Giving the AI the puzzle's passage would give away the answer. Similar text also isn't the same as a correct answer |
| Compare Bible passages in code | **Chosen** | Works for any row with a `Reference`, and code still decides |

## 4. The solution

1. **Better word matching.** Shared synonyms, and more details of the same story no longer cancel a full
   answer. A name from another story still does.
2. **A passage check.** The AI sees only the player's message and says which chapter it describes. Code
   compares that with the sheet's `Reference`, then checks the player's own words against that chapter.
   Rare words count for more than common ones such as "king" or "son".
3. **A "close" reaction.** 👀 means right but too broad. 🤔 now means wrong.

Points, the schedule and saved scores didn't change.

## 5. What testing changed

The first version looked reasonable. Tests, most of them with an AI that always claims the player is
right, showed otherwise:

| Found | Fix |
|---|---|
| "Good morning church" could win, because "good" and "morning" are in many chapters | Everyday words no longer count |
| A stray extra number was accepted because it appeared somewhere in the chapter | Extra numbers are refused |
| 89 of 760 descriptions of *other* stories passed the word check | Words are weighed by how rare they are: now 35 of 760 |
| "What the dream meant" was read as taking an answer back, like "I meant Abel" | "Meant" counts as that only when another answer follows |
| 👀 could be used to find an answer by listing names | A message with the whole answer among other names never gets 👀 |

## 6. Results so far

| Measure | Result |
|---|---|
| Losing guesses that still lose when the AI always backs them | 341 of 341 |
| Made-up descriptions of 20 stories that fit their own story | 36 of 40 |
| Descriptions that pass the word check for a wrong story, when the AI always backs it | 35 of 760 (4.6%) |

One older test row, "the man who built the ark" for Noah, is left out of the 341. It had been labelled a
loss only because no evidence was listed, and it's right.

**These are offline results with a simulated AI.** They show what the code allows, not how well Claude picks
the chapter. The rarity settings were also chosen using the same 20 stories, so expect real results to differ.

## 7. Lessons

1. **Strict isn't the same as fair.** The old rule had no false wins in testing, and players still felt cheated.
2. **Test with an AI that lies.** It found problems that sensible examples didn't.
3. **Feedback is part of correctness.** One reaction for both "nearly" and "no" sent players the wrong way.
4. **Fix the question, not the list.** Comparing passages covers stories that haven't been written yet.

## 8. Known limits

- A row without a `Reference` gets only the better word matching and its `Evidence` phrases.
- Two events in the same chapter can be confused if the AI picks the chapter but misreads the event.
- An exact answer can still beat a description sent moments earlier, while the AI is thinking.
- The King James Version's older wording still misses some modern descriptions (4 of the 40 above).

## 9. Still needed

- TODO(owner): run `npm run eval:golden` before merging, and add the accuracy, false wins and cost here
- TODO(owner): after a week of games, compare 🤔, 👀 and wins from descriptions with the week before
- TODO(owner): how players reacted, shared with permission
