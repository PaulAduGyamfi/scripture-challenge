import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { passageOf, versesOf } from "../src/bible";
import { verifyInterpretation, type Interpretation } from "../src/domain/evidence";
import { namesStory } from "../src/domain/matching";
import { answersRiddle } from "../src/domain/riddle-matching";
import type { Verses } from "../src/domain/words";

// 192 guesses at 56 puzzles, written by someone who hadn't seen the rules, and in slang. "ai" is what an AI that
// reads the guess correctly would say. They were unseen on the first run (docs/case-studies/right-answers-marked-wrong.md);
// the numbers rule and 👀 were changed after it, so they're now a regression test, not a holdout.
interface Row {
  id: string;
  game: "riddle" | "emoji";
  answers: string[];
  reference: string;
  guess: string;
  expected: "win" | "not_win";
  kind: string;
  ai: { candidate: string | null; passages: Verses[] };
}
const rows = readFileSync("test/unseen-answers.jsonl", "utf8")
  .trim()
  .split(/\r?\n/)
  .map(line => JSON.parse(line) as Row);
const right = rows.filter(r => r.expected === "win");
const wrong = rows.filter(r => r.expected === "not_win");

function result({ game, answers, reference, guess }: Row, ai: Interpretation | "not_a_guess") {
  const passage = passageOf(reference);
  expect(passage).not.toBeNull();
  const direct = game === "riddle" ? answersRiddle(guess, answers) : namesStory(guess, answers, passage);
  return direct ? "verified" : verifyInterpretation(guess, { game, answers, passage }, ai);
}
const accurate = ({ ai: { candidate, passages } }: Row) =>
  candidate ? { intent: "answer" as const, candidate, passages } : ("not_a_guess" as const);
// Whatever the player says, the listed answer in the listed verses
const lying = ({ answers, reference }: Row) => ({
  intent: "answer" as const,
  candidate: answers[0]!,
  passages: versesOf(reference).map(v => ({ from: 1, to: 200, ...v })),
});

describe("guesses written without seeing the rules", () => {
  it("has enough of both", () => expect([right.length, wrong.length]).toEqual([80, 112]));

  it.each(wrong)("never wins when the AI reads it correctly: $kind, $guess", row =>
    expect(result(row, accurate(row))).not.toBe("verified")
  );

  // Two limits that should only get better
  it("wins or gets 👀 for most right descriptions", () => {
    const got = right.map(row => result(row, accurate(row)));
    expect(got.filter(r => r === "verified").length).toBeGreaterThanOrEqual(32);
    expect(got.filter(r => r === "verified" || r === "close").length).toBeGreaterThanOrEqual(66);
  });
  // Claude often gives just the key verses, so cut every story down to the three in its middle
  it("still works when the AI gives only a few verses of the story", () => {
    const short = (row: Row) => {
      const passages = row.ai.passages.map(({ from = 1, to = from, ...rest }) => {
        const first = to - from < 3 ? from : from + Math.floor((to - from - 2) / 2);
        return { ...rest, from: first, to: Math.min(to, first + 2) };
      });
      return result(row, accurate({ ...row, ai: { ...row.ai, passages } }));
    };
    expect(right.filter(row => short(row) === "verified").length).toBeGreaterThanOrEqual(25);
    expect(wrong.filter(row => short(row) === "verified")).toEqual([]);
  });
  it("lets few wrong guesses through when the AI always agrees with the player", () =>
    expect(wrong.filter(row => result(row, lying(row)) === "verified").length).toBeLessThanOrEqual(12));
});
