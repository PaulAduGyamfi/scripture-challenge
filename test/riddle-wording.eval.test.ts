import { describe, expect, it, vi } from "vitest";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));

import * as ai from "../src/ai";
import { passageOf } from "../src/bible";
import * as core from "../src/core";
import { describesAnswer, saysWho } from "../src/domain/describes";
import { verifyInterpretation } from "../src/domain/evidence";
import { answersRiddle } from "../src/domain/riddle-matching";
import { AMA, fakes, freshGameEachTest, MIN, START } from "./helpers/core-setup";

freshGameEachTest();

// The same answer put another way, by the shape of the listed answer, so the rules cover riddles not written yet.
// None of these may need the AI.
const ROWS: { answers: string[]; reference: string; right: string[]; wrong: string[] }[] = [
  {
    answers: ["Lot's wife"],
    reference: "Genesis 19:26",
    right: ["the wife of Lot", "lots wife", "Lot wife"],
    wrong: ["Lot", "Job's wife", "the daughters of Lot", "the wife of Noah"],
  },
  {
    answers: ["Jacob's well"],
    reference: "John 4:6",
    right: ["the well of Jacob", "jacobs well"],
    wrong: ["the well", "Joseph's well", "Jacob"],
  },
  {
    answers: ["Elijah's cloak"],
    reference: "2 Kings 2:8, 13-14",
    right: ["elijah's mantle", "the mantle of Elijah"],
    wrong: ["Elisha's mantle", "Joseph's coat"],
  },
  {
    answers: ["Aaron and Hur"],
    reference: "Exodus 17:12",
    right: ["hur and aaron", "Hur & Aaron", "Aaron, Hur"],
    wrong: ["Aaron", "Aaron and Joshua", "Aaron, Hur and Joshua", "Aaron or Hur"],
  },
  {
    answers: ["Shadrach, Meshach and Abednego", "Shadrach", "Meshach and Abednego"],
    reference: "Daniel 3:23-25",
    right: ["Shadrach, Meshach and Abednego", "meshach shadrach abednego"],
    wrong: ["Daniel", "Shadrach, Meshach and Daniel"],
  },
  {
    answers: ["The pillar of cloud and fire"],
    reference: "Exodus 13:21-22",
    right: ["the pillar of fire and cloud"],
    wrong: ["the burning bush", "fire"],
  },
  {
    answers: ["The tower (and city) of Babel"],
    reference: "Genesis 11:3-9",
    right: ["the tower of Babel", "babel tower"],
    wrong: ["the tower of Siloam", "and city"],
  },
  {
    answers: ["The younger (prodigal) son"],
    reference: "Luke 15:15-16",
    right: ["the younger son", "the prodigal son"],
    wrong: ["the older son", "the son"],
  },
  {
    answers: ["The bronze serpent (Nehushtan)"],
    reference: "Numbers 21:8-9",
    right: ["Nehushtan", "the brazen serpent", "bronze snake"],
    wrong: ["the serpent", "the golden calf"],
  },
  {
    answers: ["Lamech (descendant of Cain)", "Joab (killing Amasa)"],
    reference: "Genesis 4:19-24",
    right: ["Lamech"],
    wrong: ["descendant of Cain", "killing Amasa", "Cain"],
  },
  {
    answers: ["The medium of En-dor"],
    reference: "1 Samuel 28:7-12",
    right: ["the witch of Endor", "the medium at endor"],
    wrong: ["Saul", "the witch of Babylon"],
  },
  {
    answers: ["Five hundred"],
    reference: "1 Corinthians 15:6",
    right: ["500", "the 500"],
    wrong: ["5", "5000", "fifty"],
  },
  {
    answers: ["The blind man at Bethsaida"],
    reference: "Mark 8:22-25",
    right: ["the blind man of Bethsaida", "blind man from bethsaida"],
    wrong: ["the blind man of Jericho"],
  },
  {
    answers: ["The man blind from birth"],
    reference: "John 9:1, 6-7",
    right: ["the man born blind", "the blind man"],
    wrong: ["the man born lame", "Bartimaeus"],
  },
  {
    answers: ["The Ethiopian eunuch"],
    reference: "Acts 8:27-28",
    right: ["the eunuch", "an unnamed eunuch"],
    wrong: ["Philip", "the eunuchs of Babylon", "the Ethiopian's chariot"],
  },
  {
    answers: ["The centurion at Capernaum"],
    reference: "Matthew 8:5-8",
    right: ["a centurion"],
    wrong: ["Cornelius", "the centurion Cornelius", "the centurion's servant"],
  },
  {
    answers: ["The widow's son at Nain"],
    reference: "Luke 7:11-15",
    right: ["the son of the widow of Nain"],
    wrong: ["the widow of Nain", "the son of the widow of Zarephath"],
  },
  {
    answers: ["The wall of Jericho"],
    reference: "Joshua 6:3-5, 20",
    right: ["the walls of Jericho", "jericho walls"],
    wrong: ["the walls of Jerusalem", "Jericho"],
  },
  {
    answers: ["David"],
    reference: "1 Samuel 16:10-12",
    right: ["King David", "is it king david?"],
    wrong: ["King Saul", "the apostle David", "King David's son", "not King David"],
  },
  {
    answers: ["Saul"],
    reference: "Acts 7:58",
    right: ["the apostle Saul"],
    wrong: ["King Saul"],
  },
  { answers: ["Herod"], reference: "Acts 12:21-23", right: ["King Herod"], wrong: ["King Agrippa"] },
  { answers: ["Solomon"], reference: "Matthew 6:29", right: ["King Solomon"], wrong: ["King David"] },
  // The owner isn't the answer
  {
    answers: ["A soldier's spear"],
    reference: "John 19:34",
    right: ["the spear of the soldier"],
    wrong: ["the soldier who pierced his side with a spear"],
  },
  {
    answers: ["The widow's son at Nain"],
    reference: "Luke 7:11-15",
    right: ["the widow's son"],
    wrong: ["the widow whose only son was dead"],
  },
  // Someone else from the same chapter
  {
    answers: ["The young man at the arrest of Jesus"],
    reference: "Mark 14:51-52",
    right: ["the young man who followed Jesus"],
    wrong: ["the young man Peter who followed Jesus", "the young man Judas at the arrest of Jesus"],
  },
  {
    answers: ["The unforgiving servant"],
    reference: "Matthew 18:23-28",
    right: ["the unforgiving servant who owed ten thousand talents"],
    wrong: ["the unforgiving servant Peter who owed ten thousand talents"],
  },
  {
    answers: ["The golden lampstand"],
    reference: "Zechariah 4:2-3",
    right: ["the golden lampstand with seven lamps"],
    wrong: ["the seven golden lampstands"],
  },
  {
    answers: ["The unnamed woman who anointed Jesus"],
    reference: "Mark 14:3-9",
    right: ["an unknown woman"],
    wrong: ["an unknown man"],
  },
  {
    answers: ["The slave at the door"],
    reference: "John 18:17",
    right: ["an unnamed slave"],
    wrong: ["an unnamed king"],
  },
  {
    answers: ["Lamech (Descendant of Cain)"],
    reference: "Genesis 4:23",
    right: ["Lamech"],
    wrong: ["descendant of Cain"],
  },
  { answers: ["Anna"], reference: "Luke 2:36-37", right: ["Anna"], wrong: ["Annas"] },
  {
    answers: ["The church in Ephesus"],
    reference: "Revelation 2:1-4",
    right: ["the church of Ephesus"],
    wrong: ["the church", "the church in Smyrna"],
  },
  {
    answers: ["The unnamed Sabbath-breaker"],
    reference: "Numbers 15:32-36",
    right: ["the sabbath breaker", "an unknown man"],
    wrong: ["Achan", "a man", "an unknown woman"],
  },
  {
    answers: ["The young man at the arrest of Jesus"],
    reference: "Mark 14:51-52",
    right: [
      "some young man",
      "The Bible doesn’t name the young man",
      "the young man is not named",
      "the young man isn't named in the Bible",
      "a young man whose name we don't know",
    ],
    wrong: [
      "not the young man",
      "it isn't the young man",
      "the young man is not Mark",
      "the Bible doesn't say young man",
      "the Bible doesn't name the young woman",
      "the Bible doesn't name him",
      "John Mark",
    ],
  },
  // The Bible does name these, so "unknown" is wrong
  ...(
    [
      [["Nebuchadnezzar", "The king of Babylon"], "Daniel 4:28-33", "king"],
      [["Eglon king of Moab", "Eglon"], "Judges 3:17, 21-22", "king"],
      [["Joash king of Israel"], "2 Kings 13:18-19", "king"],
      [["David", "A man after God's own heart"], "1 Samuel 13:14", "man"],
      [["A soldier's spear"], "John 19:34", "soldier"],
      [["The poor widow's offering"], "Mark 12:41-44", "widow"],
    ] as const
  ).map(([answers, reference, kind]) => ({
    answers: [...answers],
    reference,
    right: [],
    wrong: [`an unknown ${kind}`, `unnamed ${kind}`, `the Bible doesn't name the ${kind}`],
  })),
  {
    answers: ["The king of Nineveh"],
    reference: "Jonah 3:6",
    right: ["an unnamed king"],
    wrong: ["the king", "Jonah", "the king of Babylon"],
  },
];
const cases = (kind: "right" | "wrong") =>
  ROWS.flatMap(r => r[kind].map(guess => ({ ...r, answer: r.answers[0], guess })));
const wins = (guess: string, answers: string[], reference: string) =>
  answersRiddle(guess, answers) || describesAnswer(guess, answers, passageOf(reference));

describe("a listed answer worded another way", () => {
  it.each(cases("right"))("$answer ← $guess wins", ({ guess, answers, reference }) =>
    expect(wins(guess, answers, reference)).toBe(true)
  );
  it.each(cases("wrong"))("$answer ← $guess doesn't win", ({ guess, answers, reference }) =>
    expect(wins(guess, answers, reference)).toBe(false)
  );
});

const young = ["The young man at the arrest of Jesus"];
it("gives 👀, not silence, when the answer is right but a detail isn't in the verses", () =>
  expect(
    verifyInterpretation(
      "Young man seized by roman soldiers",
      { game: "riddle", answers: young, passage: passageOf("Mark 14:51-52") },
      {
        intent: "answer",
        candidate: "The young man who fled naked",
        passages: [{ book: "Mark", chapter: 14, from: 51, to: 52 }],
      }
    )
  ).toBe("close"));

it.each([
  ["The unnamed Sabbath-breaker", "the Sabbath-breaker from Egypt", "Numbers 15:32-36"],
  ["The younger (prodigal) son", "the younger son from Egypt", "Luke 15:15-16"],
])("knows %s is meant by %s", (answer, guess, reference) =>
  expect(saysWho(guess, [answer], passageOf(reference))).toBe(true)
);

describe("a riddle answered with its verse", () => {
  const post = async () => {
    vi.setSystemTime(START.getTime() + 180 * MIN);
    fakes.riddles = [{ riddle: "Who am I?", answers: young, reference: "Mark 14:51-52" }];
    await core.newRiddle();
  };
  it.each(["Mark 14:51-52", `"${"Now a certain young man followed Him. ".repeat(5)}" Mark 14:51 NKJV`])(
    "gives 👀 for %s",
    async text => {
      await post();
      expect(await core.handleMessage(AMA, "Ama", text)).toEqual({ kind: "react", emoji: "👀" });
      expect(ai.judgeRiddleGuess).not.toHaveBeenCalled();
    }
  );
  it.each([
    "Mark 14:51 - the young man who fled naked",
    "The young man who fled naked (Mark 14:51-52 NKJV)",
    "unknown man, mark chapter 14 verse 51",
  ])("wins with the answer and the verse: %s", async text => {
    await post();
    expect(await core.handleMessage(AMA, "Ama", text)).toMatchObject({ kind: "win" });
  });
  it.each(["Mark 14:51 John Mark", "Mark 14:10 - the man who fled naked"])(
    "doesn't win with a wrong name or verse: %s",
    async text => {
      await post();
      expect(await core.handleMessage(AMA, "Ama", text)).not.toMatchObject({ kind: "win" });
    }
  );
  it("still gives 🤔 for another verse", async () => {
    await post();
    expect(await core.handleMessage(AMA, "Ama", "Mark 14:10")).toEqual({ kind: "react", emoji: "🤔" });
  });
});
