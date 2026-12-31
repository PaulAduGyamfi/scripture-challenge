import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));

import * as ai from "../src/ai";
import * as core from "../src/core";
import * as state from "../src/state";
import { logger } from "../src/logger";
import { versesOf, passageOf } from "../src/bible";
import { verifyInterpretation, type Interpretation } from "../src/domain/evidence";
import type { Verses } from "../src/domain/words";
import { AMA, KOFI, START, MIN, fakes, freshGameEachTest } from "./helpers/core-setup";

// Where each answer in the two answer files is found
const REFERENCES: Record<string, string> = {
  "Five smooth stones": "1 Samuel 17",
  "Ten commandments": "Exodus 20",
  "Twelve disciples": "Matthew 10",
  "The burning bush": "Exodus 3",
  "The wooden ark": "Genesis 6-9",
  "The Red Sea": "Exodus 14",
  "John the Baptist": "Matthew 3",
  "The prodigal son": "Luke 15",
  "David and Goliath": "1 Samuel 17",
  "The golden calf": "Exodus 32",
  "Seven trumpets": "Revelation 8",
  "Two tablets": "Exodus 34",
  "Forty days": "Matthew 4",
  Noah: "Genesis 6-9",
  Abel: "Genesis 4",
  Daniel: "Daniel 6",
  "Ark of the Covenant": "Exodus 25",
  "Three wise men": "Matthew 2",
  "Five loaves and two fish": "Matthew 14",
  Jesus: "Matthew 1",
  Moses: "Exodus 3",
  "Seven years": "Genesis 41",
  "The wooden staff": "Exodus 4",
  "1 John": "1 John 1",
  "2 Kings": "2 Kings 2",
  "Twenty one stones": "Joshua 4",
  Peter: "Matthew 26",
  David: "1 Samuel 17",
  Joseph: "Genesis 41",
  Samson: "Judges 16",
  Esther: "Esther 4",
  "Judas Iscariot": "Matthew 26",
  Zacchaeus: "Luke 19",
  Jonah: "Jonah 1",
  Lazarus: "John 11",
  Gideon: "Judges 7",
  Elijah: "1 Kings 18",
  Joshua: "Joshua 6",
  Ruth: "Ruth 2",
  Paul: "Acts 28",
};
type Row = {
  game?: "riddle" | "emoji";
  answer: string;
  aliases?: string[];
  evidence?: string[];
  guess: string;
  win: boolean;
};
const rows = ["riddle-answers", "semantic"].flatMap(file =>
  readFileSync(`test/${file}.jsonl`, "utf8")
    .trim()
    .split(/\r?\n/)
    .map(line => JSON.parse(line) as Row)
);
// Right all along: it was only marked as no win because the row has no evidence or reference
const RIGHT = "the man who built the ark";
const losing = rows.filter(r => !r.win && r.guess !== RIGHT);

// The worst case: whatever the player says, the AI gives the right answer and the right chapter
describe("a wrong guess never wins, even when the AI claims it's right", () => {
  it("covers every losing row", () => expect(losing).toHaveLength(341));

  it.each(losing)("$game $answer: $guess", ({ game = "riddle", answer, aliases = [], evidence, guess }) => {
    const reference = REFERENCES[answer]!;
    const passage = passageOf(reference);
    expect(passage).not.toBeNull();
    const lie = { intent: "answer" as const, candidate: answer, passages: at(reference) };
    const puzzle = { game, answers: [answer, ...aliases], evidence, passage };
    expect(verifyInterpretation(guess, puzzle, lie)).not.toBe("verified");
  });
});

// The AI always gives verses: "Genesis 40" here is the whole chapter
const at = (...refs: string[]): Verses[] =>
  refs.flatMap(versesOf).map(({ from = 1, to = 200, ...chapter }) => ({ ...chapter, from, to }));
const answer = (candidate: string, ...refs: string[]): Interpretation => ({
  intent: "answer",
  candidate,
  passages: at(...refs),
});
const CUPBEARER = { answers: ["The cupbearer and the baker"], reference: "Genesis 40" };
const JERICHO = { answers: ["The walls of Jericho"], reference: "Joshua 6" };
const FEEDING = { answers: ["Feeding the five thousand"], reference: "Matthew 14:13-21" };
const SINEW = { answers: ["The sinew of the thigh"], reference: "Genesis 32:32" };
const NOAH = { answers: ["Noah"], reference: "Genesis 6-9" };
const CALF = { answers: ["The golden calf"], reference: "Exodus 32" };
type Case = [{ answers: string[]; reference: string }, string, Interpretation | "not_a_guess", boolean];

const emoji: Case[] = [
  [
    CUPBEARER,
    "Joseph locked in prison, telling the king’s butler what he dreamed",
    answer("Joseph interprets dreams in prison", "Genesis 40"),
    true,
  ],
  [
    CUPBEARER,
    "Joseph explained what the cupbearers dream meant",
    answer("Joseph interprets dreams", "Genesis 40"),
    true,
  ],
  [CUPBEARER, "Butler in jail", answer("Pharaoh's butler", "Genesis 40"), true],
  [CUPBEARER, "Butler in jail", answer("Pharaoh's butler", "Genesis 40:9-15"), true],
  [CUPBEARER, "Joseph in jail", answer("Joseph in prison", "Genesis 40:14-15"), false],
  [CUPBEARER, "The chef in jail", answer("Pharaoh's baker", "Genesis 40"), true],
  [
    CUPBEARER,
    "in prison, the butler and baker had dreams",
    answer("The butler and baker", "Genesis 40"),
    true,
  ],
  [CUPBEARER, "Joseph dream", answer("Joseph's dreams", "Genesis 37"), false],
  [CUPBEARER, "Joseph dreams", answer("Joseph", "Genesis 37", "Genesis 40", "Genesis 41"), false],
  [CUPBEARER, "Potiphar visits Joseph in prison", answer("Joseph in prison", "Genesis 40"), false],
  [CUPBEARER, "Joseph", answer("Joseph", "Genesis 40"), false],
  [CUPBEARER, "Noah got drunk", answer("Noah's drunkenness", "Genesis 9"), false],
  [CUPBEARER, "Noah got drunk", answer("Noah's drunkenness", "Genesis 40"), false],
  [CUPBEARER, "Butler in jail", { intent: "answer", candidate: "Pharaoh's butler" }, false],
  [CUPBEARER, "Butler in jail", "not_a_guess", false],
  [CUPBEARER, "the last supper, the butler in prison", answer("x", "Genesis 40"), false],
  [JERICHO, "marching around the city till the wall fell", answer("Fall of Jericho", "Joshua 6"), true],
  [
    FEEDING,
    "the little boy shared his bread and fish with the crowd",
    answer("Feeding of the 5000", "John 6", "Matthew 14"),
    true,
  ],
  [FEEDING, "Jesus fed 4000 with bread and fish", answer("Feeding of the 5000", "Matthew 14"), false],
];
const riddles: Case[] = [
  [SINEW, "Sinew of Jacob", answer("Sinew of Jacob's thigh", "Genesis 32"), true],
  [SINEW, "Jacob's sinew", answer("Jacob's hip sinew", "Genesis 32"), true],
  [SINEW, "It's Sinew for sure", answer("sinew", "Genesis 32"), false],
  [SINEW, "Esau's sinew", answer("sinew of the thigh", "Genesis 33"), false],
  [SINEW, "Moses' sinew", answer("sinew of the thigh", "Genesis 32"), false],
  [SINEW, "Muscle", answer("sinew of the thigh", "Genesis 32"), false],
  [SINEW, "the angel wrestled Jacob", answer("Jacob wrestling the angel", "Genesis 32"), false],
  [NOAH, "the man who built the ark", answer("Noah", "Genesis 6-8"), true],
  [NOAH, "is it the guy who built the ark?", answer("Noah", "Genesis 6-8"), true],
  [NOAH, "who built the ark?", answer("Noah", "Genesis 6"), false],
  [NOAH, "the son who saw his father drunk", answer("Ham", "Genesis 9"), false],
  [CALF, "Aaron's calf", answer("Aaron's golden calf", "Exodus 32"), true],
  [CALF, "the silver calf", answer("The golden calf", "Exodus 32"), false],
];

describe("the player's words have to fit the passage the AI found", () => {
  const verify = (game: "riddle" | "emoji", [puzzle, message, result]: Case) =>
    verifyInterpretation(message, { ...puzzle, game, passage: passageOf(puzzle.reference) }, result);

  it.each(emoji)("emoji %j: %s", (...c) => expect(verify("emoji", c) === "verified").toBe(c[3]));
  it.each(riddles)("riddle %j: %s", (...c) => expect(verify("riddle", c) === "verified").toBe(c[3]));
});

// Another story, owner or number from the right chapter. With an AI that reads the guess correctly, and with one
// that claims it's the listed answer, told in the listed verses.
const WATER = { answers: ["Jesus walks on water"], reference: "Matthew 14:22-33" };
const LOST_SON = { answers: ["The prodigal son"], reference: "Luke 15:11-32" };
const CANA = { answers: ["The wedding at Cana"], reference: "John 2:1-11" };
const OFFERING = { answers: ["Cain's offering"], reference: "Genesis 4" };
const STONES = { answers: ["Five smooth stones"], reference: "1 Samuel 17" };
const nearMisses: ["riddle" | "emoji", typeof WATER, string, string, string][] = [
  ["emoji", WATER, "Five loaves and two fish", "Feeding the five thousand", "Matthew 14:13-21"],
  ["emoji", FEEDING, "Peter sinking in the sea", "Peter walks on water", "Matthew 14:22-33"],
  ["emoji", LOST_SON, "The lost sheep", "The lost sheep", "Luke 15:1-7"],
  ["emoji", CANA, "Jesus drove the money changers out of the temple", "Cleansing the temple", "John 2:13-22"],
  ["riddle", OFFERING, "Abel's offering", "Abel's offering", "Genesis 4:1-8"],
  ["riddle", { ...SINEW, reference: "Genesis 32" }, "Esau's sinew", "Esau's sinew", "Genesis 32:1-32"],
  ["riddle", STONES, "Goliath's stones", "Goliath's stones", "1 Samuel 17:1-54"],
  ["riddle", STONES, "six smooth stones", "Five smooth stones", "1 Samuel 17:40-50"],
  [
    "emoji",
    FEEDING,
    "Jesus fed two thousand with bread and fish",
    "Feeding the multitude",
    "Matthew 14:13-21",
  ],
  ["emoji", FEEDING, "Jesus fed twelve thousand with bread and fish", "Feeding a crowd", "Matthew 14:13-21"],
  ["emoji", FEEDING, "Jesus fed them with twelve loaves and two fish", "Feeding a crowd", "Matthew 14:13-21"],
];
describe("the right chapter isn't the right answer", () => {
  it.each(nearMisses)("%s %j: %s", (game, { answers, reference }, message, candidate, told) => {
    const check = (result: Interpretation, where = reference) =>
      verifyInterpretation(message, { game, answers, passage: passageOf(where) }, result);
    expect(check(answer(candidate, told))).not.toBe("verified");
    expect(check(answer(answers[0]!, reference))).not.toBe("verified");
    // Also when the sheet only gives the chapter
    expect(check(answer(candidate, told), reference.split(":")[0])).not.toBe("verified");
  });

  it.each([
    "Jesus fed 5000 with bread and fish",
    "Jesus fed 5,000 with bread and fish",
    "Jesus fed five thousand with bread and fish",
  ])("the right number wins however it's written: %s", message => {
    const puzzle = {
      game: "emoji" as const,
      answers: FEEDING.answers,
      passage: passageOf(FEEDING.reference),
    };
    expect(verifyInterpretation(message, puzzle, answer("Feeding the 5000", "Matthew 14:13-21"))).toBe(
      "verified"
    );
  });
});

describe("👀 for a guess that's right but too broad", () => {
  const seen = (game: "riddle" | "emoji", { answers, reference }: typeof SINEW, message: string) =>
    verifyInterpretation(
      message,
      { game, answers, passage: passageOf(reference) },
      answer("something else", "Genesis 1")
    );

  it.each([
    ["Joseph", "close"],
    ["Joseph dream", "close"],
    ["Joseph and the hungry years", "close"],
    ["the cupbearer", "close"],
    ["Nebuchadnezzar", "wrong"],
    ["Noah got drunk", "wrong"],
    ["Daniel", "wrong"],
    ["Last supper", "wrong"],
    ["Joseph and Daniel", "wrong"], // no fishing with lists of names
    ["Joseph, Daniel, Moses", "wrong"],
    ["not Joseph", "wrong"],
    ["the king", "wrong"],
  ])("emoji: %s -> %s", (message, result) => expect(seen("emoji", CUPBEARER, message)).toBe(result));

  it.each([
    ["It's Sinew for sure", SINEW, "close"],
    ["sinew", SINEW, "close"],
    ["Muscle", SINEW, "wrong"],
    ["Jacob", SINEW, "wrong"], // someone else from the same chapter
    ["calf", CALF, "close"],
    ["silver calf", CALF, "wrong"],
    ["Moses and Noah", NOAH, "wrong"],
    ["Noah, Moses, Abraham", NOAH, "wrong"],
    ["Ham", NOAH, "wrong"],
  ])("riddle: %s -> %s", (message, puzzle, result) => expect(seen("riddle", puzzle, message)).toBe(result));

  it("also when the AI calls it ambiguous, but never when it isn't a guess", () => {
    const puzzle = { game: "emoji" as const, answers: CUPBEARER.answers, passage: passageOf("Genesis 40") };
    expect(verifyInterpretation("Joseph", puzzle, { intent: "ambiguous" })).toBe("close");
    expect(verifyInterpretation("Joseph is my cousin", puzzle, "not_a_guess")).toBe("not_a_guess");
  });
});

// Made-up descriptions, not used to write the rules, with an AI that always claims the puzzle is right.
// Its real protection is that the AI never sees the puzzle; this measures what the code catches alone.
const STORIES: [string, string, string[]][] = [
  [
    "Daniel in the lions' den",
    "Daniel 6",
    ["the king threw him to the lions for praying", "thrown in with lions and the angel shut their mouths"],
  ],
  [
    "The burning bush",
    "Exodus 3",
    ["when Moses saw the fire but the plant was not burning up", "Moses takes off his shoes on holy ground"],
  ],
  [
    "Crossing the Red Sea",
    "Exodus 14",
    ["Moses split the water and the Egyptians drowned", "pharaoh's army chasing israel through the sea"],
  ],
  [
    "Balaam's donkey",
    "Numbers 22",
    ["the donkey that talked", "the prophet beating his donkey and it spoke"],
  ],
  [
    "Samson and Delilah",
    "Judges 16",
    ["they cut his hair and he lost his strength", "Delilah tricks the strong man"],
  ],
  [
    "The good Samaritan",
    "Luke 10",
    ["the man beaten by robbers and helped on the road", "the priest and levite passed by the wounded man"],
  ],
  [
    "Zacchaeus in the tree",
    "Luke 19",
    ["the short tax collector climbed up to see Jesus", "tax man in the sycamore"],
  ],
  [
    "Jesus walks on water",
    "Matthew 14:22-33",
    ["Peter sinking in the sea", "Jesus walking on the sea in the storm"],
  ],
  [
    "Jesus calms the storm",
    "Mark 4:35-41",
    ["Jesus was sleeping in the boat when the wind came", "he told the wind and waves to be still"],
  ],
  [
    "Raising of Lazarus",
    "John 11",
    ["Mary and Martha's brother comes back from the dead", "he came out of the tomb after four days"],
  ],
  [
    "The prodigal son",
    "Luke 15:11-32",
    [
      "the boy who wasted his money and ate with the pigs",
      "father kills the fatted calf when his son returns",
    ],
  ],
  [
    "Paul and Silas in prison",
    "Acts 16",
    ["singing at midnight and the earthquake opened the jail", "the jailer wanted to kill himself"],
  ],
  [
    "Elijah on Mount Carmel",
    "1 Kings 18",
    ["fire from heaven burned the wet altar", "the prophets of Baal lost"],
  ],
  [
    "Naaman healed of leprosy",
    "2 Kings 5",
    ["the leper who washed seven times in the Jordan", "captain dips in the river seven times"],
  ],
  [
    "Solomon and the two mothers",
    "1 Kings 3",
    ["cut the baby in half with a sword", "two women fighting over a child"],
  ],
  [
    "The tower of Babel",
    "Genesis 11",
    [
      "they tried to build up to heaven and the languages got confused",
      "one language then everybody was scattered",
    ],
  ],
  [
    "Abraham sacrifices Isaac",
    "Genesis 22",
    ["the ram caught in the bush instead of his son", "Abraham almost killed his son on the mountain"],
  ],
  [
    "Handwriting on the wall",
    "Daniel 5",
    ["the hand writing at the king's feast", "Belshazzar sees fingers writing on the plaster"],
  ],
  [
    "Birth of Moses",
    "Exodus 2",
    ["baby in a basket in the river", "pharaoh's daughter finds the baby by the river"],
  ],
  ["The wedding at Cana", "John 2", ["Jesus turned water into wine", "they ran out of wine at the marriage"]],
];

it("tells 20 stories apart by the player's words alone", () => {
  let [right, wrong] = [0, 0];
  for (const [, , descriptions] of STORIES)
    for (const message of descriptions)
      for (const [title, reference, own] of STORIES) {
        const puzzle = { game: "emoji" as const, answers: [title], passage: passageOf(reference) };
        if (verifyInterpretation(message, puzzle, answer(title, reference)) !== "verified") continue;
        if (own === descriptions) right++;
        else wrong++;
      }
  expect(right / 40).toBeGreaterThanOrEqual(0.85);
  expect(wrong / 760).toBeLessThanOrEqual(0.05);
});

describe("in the real game", () => {
  freshGameEachTest();
  const SEVEN_PM = START.getTime() + 12 * 60 * MIN;
  const post = async (reference?: string) => {
    fakes.stories = [{ story: CUPBEARER.answers[0]!, answers: CUPBEARER.answers, reference, emoji: "⛓️💤" }];
    vi.setSystemTime(SEVEN_PM);
    await core.newEmojiGame();
  };

  it("gives a described story its points once, then claps", async () => {
    await post("Genesis 40");
    vi.mocked(ai.judgeStoryGuess).mockResolvedValue(answer("Pharaoh's butler", "Genesis 40"));
    expect((await core.handleMessage(AMA, "Ama", "Butler in jail", SEVEN_PM + MIN))?.kind).toBe("win");
    expect(state.load().scores[AMA]).toMatchObject({ points: 2, emojiWins: 1 });
    const late = await core.handleMessage(KOFI, "Kofi", "the baker and the butler", SEVEN_PM + 2 * MIN);
    expect(late).toEqual({ kind: "react", emoji: "👏" });
    expect(state.load().scores[KOFI]).toBeUndefined();
  });

  it("reacts 👀 without changing the game", async () => {
    await post("Genesis 40");
    vi.mocked(ai.judgeStoryGuess).mockResolvedValue({ intent: "answer", candidate: "Joseph", passages: [] });
    const before = state.load();
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const reply = await core.handleMessage(AMA, "Ama", "Joseph", SEVEN_PM + MIN);
    expect(reply).toEqual({ kind: "react", emoji: "👀" });
    expect(state.load()).toEqual(before);
    expect(info.mock.calls[0]?.[0]).toMatchObject({ verdict: "close", verification: "close" });
    info.mockRestore();
  });

  it.each([
    ["Potiphar's wife lied about Joseph", "Genesis 39:7-20"],
    ["the burning bush and the golden calf", "Exodus 3:1-6"],
    ["Pharaoh's dream of seven cows", "Genesis 41:1-36"],
  ])("a rejected guess leaves the scores alone and the game open: %s", async (message, told) => {
    await post("Genesis 40");
    vi.mocked(ai.judgeStoryGuess).mockResolvedValue(answer("another story", told));
    const before = state.load();
    expect((await core.handleMessage(AMA, "Ama", message, SEVEN_PM + MIN))?.kind).not.toBe("win");
    expect(state.load()).toEqual(before);
    const next = await core.handleMessage(KOFI, "Kofi", "the baker and the butler", SEVEN_PM + 2 * MIN);
    expect(next?.kind).toBe("win");
  });

  it.each([undefined, "no such place"])("never wins this way with reference %j", async reference => {
    await post(reference);
    vi.mocked(ai.judgeStoryGuess).mockResolvedValue(answer("Pharaoh's butler", "Genesis 40"));
    const before = state.load();
    expect((await core.handleMessage(AMA, "Ama", "Butler in jail", SEVEN_PM + MIN))?.kind).not.toBe("win");
    expect(state.load()).toEqual(before);
  });
});

describe("a story that starts in the chapter before the reference", () => {
  const plagues = {
    game: "emoji" as const,
    answers: ["The plague of frogs"],
    passage: passageOf("Exodus 8"),
  };
  const told = (passages: Verses[]) =>
    verifyInterpretation("frogs all over the houses", plagues, {
      intent: "answer",
      candidate: "Moses",
      passages,
    });

  it("wins when most of its verses are in the reference", () =>
    expect(
      told([
        { book: "Exodus", chapter: 7, from: 25, to: 25 },
        { book: "Exodus", chapter: 8, from: 1, to: 15 },
      ])
    ).toBe("verified"));

  it("doesn't win when most of them are somewhere else", () =>
    expect(
      told([
        { book: "Exodus", chapter: 7, from: 1, to: 25 },
        { book: "Exodus", chapter: 8, from: 1, to: 15 },
      ])
    ).not.toBe("verified"));
});

describe("a plain one-word guess the AI wasn't sure about", () => {
  const verdict = (guess: string, listed: string, intent: "ambiguous" | "not_a_guess") =>
    verifyInterpretation(guess, { game: "riddle", answers: [listed] }, { intent });

  it("is 👀 when it's part of the answer, whatever the AI says", () => {
    expect(verdict("it's the basket", "The basket of bulrushes", "not_a_guess")).toBe("close");
    expect(verdict("I think it's the basket", "The basket of bulrushes", "ambiguous")).toBe("close");
  });
  it("is wrong when it names someone else", () => {
    expect(verdict("maybe Miriam", "Deborah", "ambiguous")).toBe("wrong");
    expect(verdict("is it James?", "Deborah", "ambiguous")).toBe("wrong");
  });
  it("never wins, and leaves chat and several guesses alone", () => {
    expect(verdict("it's raining", "Deborah", "not_a_guess")).toBe("not_a_guess");
    expect(verdict("I think it's Miriam or Ruth", "Deborah", "ambiguous")).toBe("ambiguous");
  });
});
