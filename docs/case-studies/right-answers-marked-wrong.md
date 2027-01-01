# Case study: when right answers were marked wrong

- **Status:** Draft. Two live AI evaluations failed on accuracy, with no wrong wins. A third one and the first real games are still to come
- **Date:** 31 December 2026
- **Sources:** seven screenshots of the group chat, the code before and after (from `c76a7a6`), a code review, and offline test runs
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
2. **A passage check.** The AI sees only the player's message and says which verses it describes. Code
   compares them with the sheet's `Reference`, then checks the player's own words against those verses.
   Rare words count for more than common ones such as "king" or "son".
3. **A "close" reaction.** 👀 means nearly: right but too broad, or the right story without enough proof.

Points, the schedule and saved scores didn't change.

## 5. What testing changed

The first version looked reasonable. Tests, most of them with an AI that always claims the player is
right, showed otherwise:

| Found | Fix |
|---|---|
| "Good morning church" could win, because "good" and "morning" are in many chapters | Everyday words no longer count |
| A stray extra number was accepted because it appeared somewhere in the chapter | Extra numbers are refused |
| 89 of 760 descriptions of *other* stories passed the word check | Words are weighed by how rare they are, which left 35 of 760 |
| "What the dream meant" was read as taking an answer back, like "I meant Abel" | "Meant" counts as that only when another answer follows |
| 👀 could be used to find an answer by listing names | A message with the whole answer among other names never gets 👀 |

### A review found what those tests missed

A code review then reproduced wrong answers winning **even when the AI read them correctly**. The first version
compared chapters, and a chapter can hold several stories: "the lost sheep" won for the prodigal son, because
both are in Luke 15.

| Found in review | Fix |
|---|---|
| Another story in the same chapter won | Compare verses. If the row gives only a chapter, find the answer's own words in the verses the AI gave |
| "Goliath's stones" won for David's, "Abel's offering" for Cain's | The owner must be in the same verse as the thing, and can't replace the listed one |
| "The burning bush and the golden calf" won both puzzles | Everything said in each half must be in the passage |
| "Two whales" was accepted for "two fish" | Related words no longer count as the same answer |
| "Fed two thousand" won for the five thousand | Numbers are read whole, and must count the same thing |
| The offline test gave the AI the right passage only for guesses that should win | It now always does |

The review also pointed out that the results came from the stories used to choose the settings. So 192 guesses
at 56 other puzzles were written, in slang, without seeing the rules.

## 6. Results so far

| Those 192 guesses, with an AI that reads them correctly | Before the review | First run after it | Now |
|---|---|---|---|
| Wrong guesses that win (of 112) | 19 | 4 | 0 |
| Right descriptions that win (of 80) | 33 | 29 | 32 |
| Right descriptions that win or get 👀 | 37 | 33 | 66 |

Only "first run" is a fair test of unseen guesses: the four wins were all wrong numbers, and were fixed after
seeing them. With an AI that always agrees with the player, 12 of the 112 still win (36 before).

**The results above use a simulated AI.** They show what the code allows, not how well Claude picks
the verses. About 6 in 10 right descriptions in slang still don't win. That's the price of never awarding
points for a wrong one, and 👀 now tells most of those players they're close.

### With the real AI

| Prompt | Accuracy (needs 98%) | Wrong guesses that won | 95% answered within | Cost | Result |
|---|---|---|---|---|---|
| v3.0 | 95.7% of 138 guesses | 0 | 1.3 s | $0.12 | Fail |
| v3.1 | 96.4% of 140 guesses | 0 | 1.1 s | $0.13 | Fail |
| v3.2 | 96.4% of 140 guesses | 0 | 1.4 s | $0.15 | Fail |
| v3.3 | Not recorded | | | | |
| v3.4, three runs | 100%, 99.3% and 99.3% of 140 guesses | 0 | Not recorded | Not recorded | Pass |
| v3.5 | 98.1% of 154 guesses | 0 | 1.3 s | $0.17 | Pass |

The six misses never gave points to a wrong answer. In at least three, the AI called a guess ambiguous because
several people could fit, such as a name shared by two people. v3.1 tells it to pick the best fit.

v3.1 showed what the AI answered on each miss, and one was our own bug. "The queen who saved the Jews" most
likely failed because the reply listed verses from many chapters of Esther, passed a length limit set before
the AI had to give verses, and was cut off. In a real game the player would have seen nothing. v3.2 gives replies more room
and has the AI work out what the words mean before it decides.

v3.2 showed that some misses were ours. For one, the AI named the right story, which starts four verses before
the reference, in the chapter before. Our code counted passages, one in and one out, and refused it. It now
counts verses. A plain one-word guess no longer depends on the AI being sure. And the AI had a verdict called
"ambiguous", so it used it for descriptions that could fit two people, whatever the instructions said. In v3.3
that verdict is called "several guesses", which is what it was for.

In v3.3 the AI didn't treat "Goliath's stones" as a guess at all. v3.4 tells it that a possessive naming an
object is an answer. That example is also one of the test cases, so its pass proves little, but the runs would
still pass without it.

So v3.5 removes the one-offs. The prompt has one rule for anything a guess can name, and a test fails if an
example in the prompt is also a guess in the eval. In code, a guess made only of words from the answer and
names from its passage gets 👀, whatever the AI called it or how it was introduced. Trying that on new stories
found two more gaps: "oil" for the widow's jar of oil, and "well", which was skipped as filler. The eval has
14 new guesses on other stories. The older cases were used to tune the prompt, so expect real games to score a
little lower.

v3.5 passed with three misses, the most allowed, and one of the 14 new guesses among them. In two, a wrong guess
got no 🤔. In the third the AI was right about Balaam's donkey but gave only three verses, and the player's word
"talked" is told a few verses later. Our code now also reads five verses either side once it knows the story is
the right one. With every story cut to three verses, right wins went from 21 to 25 of 80, and wrong wins stayed
at 0. That change came after the live run, and doesn't touch the prompt.

## 7. Lessons

1. **Strict isn't the same as fair.** The old rule had no false wins in testing, and players still felt cheated.
2. **Test with an AI that lies.** It found problems that sensible examples didn't.
3. **The right chapter isn't the right answer.** Finding the passage and checking the answer are two jobs.
4. **Measure on guesses you haven't seen.** 36 of 40 on our own stories became 29 of 80 on new ones.
5. **Feedback is part of correctness.** One reaction for both "nearly" and "no" sent players the wrong way.
6. **Fix the question, not the list.** Comparing passages covers stories that haven't been written yet.
7. **Keep the test out of the prompt.** An example copied from the eval passes without proving anything.

## 8. Known limits

- A row without a `Reference` gets only the better word matching and its `Evidence` phrases.
- A row with only a chapter is weaker than one with verses: 2 of the 112 wrong guesses win if the verses are left out.
- An exact answer can still beat a description sent moments earlier, while the AI is thinking.
- Slang and modern wording often don't match the King James Version, so they get 👀 instead of a win.

## 9. Still needed

- TODO(owner): after a week of games, compare 🤔, 👀 and wins from descriptions with the week before
- TODO(owner): how players reacted, shared with permission

## Later: answers without a name

The first live day showed a gap. A riddle's answer was someone the Bible doesn't name, and right descriptions of
them got 🤔. The check still needed the AI's wording to match the sheet's, and the tests had mostly assumed it would.
Of 727 riddles, 253 only have answers of three or more words, so this wasn't about one riddle.

`src/domain/describes.ts` now compares meaning instead, without the AI: the guess must be the same kind of person or
thing ("young man"), and the rest of what it says must fit the riddle's own verses. For someone the Bible doesn't
name, "an unknown man" is enough. The AI's wording is checked the same way, so it no longer has to copy the sheet.
Known limits: a riddle with only chapters as its reference doesn't get this, and "the blind man" wins any riddle
whose answer is a blind man.

Then players' next guesses were checked against every riddle in the sheet, not just the one they complained about.
458 right answers a person might type, for about 90 riddles, went from 140 wins to 231. What changed:

- `src/domain/answer-forms.ts` writes each listed answer the other ways it could be written: "the wife of Lot" for
  "Lot's wife", a pair or a list of names in any order, or without its brackets.
- "Unknown" and "the Bible doesn't name him" win because the Bible leaves the person unnamed, not because of the
  words. So "an unknown king" doesn't win when the Bible names the king.
- A right answer with one detail the verses don't have, or just the riddle's own verse, gets 👀, not 🤔 or silence.

Code can't know that the criminal on the cross is "the good thief", or that Paul's sister's son is his nephew.
Titles like those belong in the sheet's `Answers`, separated by commas.
