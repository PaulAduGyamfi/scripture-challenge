import { describe, expect, it, vi } from "vitest";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));

import * as ai from "../src/ai";
import { passageOf } from "../src/bible";
import * as core from "../src/core";
import { describesAnswer } from "../src/domain/describes";
import { verifyInterpretation } from "../src/domain/evidence";
import { AMA, fakes, freshGameEachTest, MIN, START, textOf } from "./helpers/core-setup";

freshGameEachTest();

// Answers without a name can be put in many ways. All of these are made up, on riddles of every kind.
const RIDDLES: { answer: string; reference: string; right: string[]; wrong: string[] }[] = [
  {
    answer: "The young man at the arrest of Jesus",
    reference: "Mark 14:51-52",
    right: [
      "a young man",
      "an unknown man",
      "the unnamed man",
      "a young unknown man",
      "the youth who escaped naked",
      "young man that ran off without his cloth",
      "the young man in gethsemane when Jesus was arrested",
      "young man left his linen cloth, leaving naked",
      "the man who followed him with a linen cloth",
    ],
    wrong: [
      "a man",
      "John Mark",
      "Peter",
      "the arrest of Jesus",
      "an unknown woman",
      "the young man's father",
      "the father of the young man",
      "the rich young man who followed Jesus",
      "the young man who fell from a window",
      "who is the young man?",
      "not the young man",
      "good morning young man",
      "young man please carry this bag",
    ],
  },
  {
    answer: "The blind man at Bethsaida",
    reference: "Mark 8:22-25",
    right: ["the blind guy", "an unnamed blind man", "blind man Jesus spat on"],
    wrong: [
      "the man",
      "Bartimaeus",
      "blind man called Bartimaeus",
      "the blind man's parents",
      "a blind woman",
    ],
  },
  {
    answer: "The Syrophoenician woman",
    reference: "Mark 7:25-28",
    right: ["an unnamed woman"],
    wrong: ["the woman", "the daughter", "an unnamed man", "the woman at the well", "Mary"],
  },
  {
    answer: "The slave girl at Philippi",
    reference: "Acts 16:16-18",
    right: ["the slave girl", "unnamed slave girl"],
    wrong: ["Lydia", "the girl", "the slave girl Rhoda", "slave girl who knew Peter at the fire"],
  },
  {
    answer: "The unforgiving servant",
    reference: "Matthew 18:23-28",
    right: ["the unforgiving servant who owed ten thousand talents"],
    wrong: ["the servant", "the servant who owed a hundred pence", "the king"],
  },
  {
    answer: "Joseph's silver cup",
    reference: "Genesis 44:2, 12",
    right: ["the silver cup", "the silver cup in Benjamin's sack"],
    wrong: ["the cup", "Solomon's silver cup", "the golden cup", "Joseph"],
  },
  {
    answer: "The church in Ephesus",
    reference: "Revelation 2:1-4",
    right: ["church that left its first love"],
    wrong: ["the church", "the church in Smyrna", "the church that was dead"],
  },
  {
    answer: "Lazarus the poor man",
    reference: "Luke 16:20",
    right: [],
    wrong: ["an unknown man", "the rich man"],
  },
];
const rows = (kind: "right" | "wrong") =>
  RIDDLES.flatMap(r => r[kind].map(guess => ({ guess, answer: r.answer, reference: r.reference })));

describe("an answer described in the player's own words", () => {
  it.each(rows("right"))("$answer ← $guess wins", ({ guess, answer, reference }) =>
    expect(describesAnswer(guess, [answer], passageOf(reference))).toBe(true)
  );
  it.each(rows("wrong"))("$answer ← $guess doesn't win", ({ guess, answer, reference }) =>
    expect(describesAnswer(guess, [answer], passageOf(reference))).toBe(false)
  );
  it("needs exact verses, since a chapter can have two blind men in it", () => {
    expect(describesAnswer("the blind man", ["The blind man at Bethsaida"], passageOf("Mark 8"))).toBe(false);
    expect(describesAnswer("the blind man", ["The blind man at Bethsaida"], null)).toBe(false);
  });

  const puzzle = {
    game: "riddle" as const,
    answers: ["The young man at the arrest of Jesus"],
    passage: passageOf("Mark 14:51-52"),
  };
  const passages = [{ book: "Mark", chapter: 14, from: 51, to: 52 }];
  it("doesn't need the AI to word the answer as the sheet does", () =>
    expect(
      verifyInterpretation("the naked fugitive", puzzle, {
        intent: "answer",
        candidate: "The young man who fled naked",
        passages,
      })
    ).toBe("verified"));
  it("wins through the AI when the verses mention the woman more than once", () =>
    expect(
      verifyInterpretation(
        "the woman whose daughter had an unclean spirit",
        { game: "riddle", answers: ["The Syrophoenician woman"], passage: passageOf("Mark 7:25-28") },
        {
          intent: "answer",
          candidate: "The Syrophoenician woman",
          passages: [{ book: "Mark", chapter: 7, from: 24, to: 30 }],
        }
      )
    ).toBe("verified"));
  it("gives 👀, not 🤔, for the right verses without proof", () =>
    expect(
      verifyInterpretation("the one without clothes", puzzle, {
        intent: "answer",
        candidate: "Naked runaway",
        passages,
      })
    ).toBe("close"));

  it("wins in the game without asking the AI", async () => {
    vi.setSystemTime(START.getTime() + 180 * MIN);
    fakes.riddles = [{ riddle: "Who am I?", answers: puzzle.answers, reference: "Mark 14:51-52" }];
    await core.newRiddle();
    expect(textOf(await core.handleMessage(AMA, "Ama", "an unnamed young man"))).toContain("solved");
    expect(ai.judgeRiddleGuess).not.toHaveBeenCalled();
  });
});
