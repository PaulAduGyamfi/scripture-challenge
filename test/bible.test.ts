import { describe, expect, it } from "vitest";
import { versesOf, passageOf } from "../src/bible";
import { isForeignName, keyWords } from "../src/domain/words";
import { joinNumbers } from "../src/domain/numbers";
import { namesStory } from "../src/domain/matching";
import { answersRiddle } from "../src/domain/riddle-matching";

const list = (reference: string) =>
  versesOf(reference).map(v => `${v.book} ${v.chapter}${v.from ? `:${v.from}-${v.to}` : ""}`);

describe("versesOf", () => {
  it.each([
    ["Genesis 40", ["Genesis 40"]],
    ["Jonah 1-2", ["Jonah 1", "Jonah 2"]],
    ["Genesis 32:32", ["Genesis 32:32-32"]],
    ["Matthew 14:13-21; Mark 6:30–44", ["Matthew 14:13-21", "Mark 6:30-44"]],
    ["Judges 15:1-16:31", ["Judges 15:1-20", "Judges 16:1-31"]],
    ["1 Samuel 17", ["1 Samuel 17"]],
    ["1 Sam. 17:4", ["1 Samuel 17:4-4"]],
    ["Genesis 37, 39-41", ["Genesis 37", "Genesis 39", "Genesis 40", "Genesis 41"]],
    ["Matthew 26:14; 27:3", ["Matthew 26:14-14", "Matthew 27:3-3"]],
    ["John 3:16, 18", ["John 3:16-16", "John 3:18-18"]],
    ["Luke 15:11b-32", ["Luke 15:11-32"]],
    ["John 2:20-99", ["John 2:20-25"]],
    ["John 2:99", []],
    ["Ruth", ["Ruth 1", "Ruth 2", "Ruth 3", "Ruth 4"]],
    ["Obadiah 5-900", []],
    ["somewhere in the Bible", []],
    ["", []],
  ])("reads %j", (reference, chapters) => expect(list(reference)).toEqual(chapters));
});

describe("passageOf", () => {
  it("knows the words and names of the chapters", () => {
    const passage = passageOf("Genesis 40")!;
    for (const word of keyWords("butler baker jail dreaming Joseph")) expect(passage.words).toContain(word);
    expect(passage.names).toContain("joseph");
    expect(passage.names).not.toContain("bak");
    const [moses = "", joseph = ""] = keyWords("Moses Joseph");
    expect(isForeignName(moses, passage)).toBe(true);
    expect(isForeignName(joseph, passage)).toBe(false);
  });

  it("knows people by their Old Testament names in the New Testament", () => {
    const passage = passageOf("Matthew 17")!;
    for (const name of keyWords("Moses and Elijah")) expect(passage.words).toContain(name);
  });

  it.each([undefined, "", "unknown"])("is null for %j", reference => expect(passageOf(reference)).toBeNull());
});

describe("namesStory with the story's passage", () => {
  const cupbearer = ["The cupbearer and the baker"];
  const cases: [string[], string, string, boolean][] = [
    [cupbearer, "Genesis 40", "The baker and the butler", true],
    [cupbearer, "Genesis 40", "the cup bearer and the chef", false],
    [cupbearer, "Genesis 40", "Joseph and the cupbearer and the baker", true],
    [
      cupbearer,
      "Genesis 40",
      "Joseph hears the baker’s and the cupbearer’s dreams in the cell and says don’t forget about me and they don’t remember him",
      true,
    ],
    [cupbearer, "Genesis 40", "the baker and the cupbearer and Moses", false],
    [cupbearer, "Genesis 40", "not the baker and the cupbearer", false],
    [cupbearer, "Genesis 40", "the baker and the cupbearer? I don't think so", false],
    [cupbearer, "Genesis 40", "the baker and the cupbearer doesn't fit", false],
    [cupbearer, "Genesis 40", "the baker or the cupbearer", false],
    [cupbearer, "Genesis 40", "Joseph and the baker", false],
    [["David and Goliath"], "1 Samuel 17", "David and Goliath and the sling", true],
    [["David and Goliath"], "1 Samuel 17", "David and Goliath and Jonah in the fish", false],
    // Two guesses, whichever of them is right
    [["The burning bush"], "Exodus 3", "The burning bush and the golden calf", false],
    [["The golden calf"], "Exodus 32", "The burning bush and the golden calf", false],
    [["Noah"], "Genesis 6-9", "Moses and Noah", false],
    [["Noah"], "Genesis 6-9", "They didn't say Noah", false],
    [["Mary and Martha"], "Luke 10:38-42", "Martha is busy cooking and Mary sits at the feet of Jesus", true],
    [["Jonah and the big fish"], "Jonah 1-2", "Jonah and the big whale", false],
  ];
  it.each(cases)("%j (%s): %s -> %s", (answers, reference, message, wins) =>
    expect(namesStory(message, answers, passageOf(reference))).toBe(wins)
  );
});

it.each([
  ["thigh sinew", "The sinew of the thigh", true],
  ["the tendon of the thigh", "The sinew of the thigh", true],
  ["the thigh", "The sinew of the thigh", false],
  ["covenant ark", "Ark of the Covenant", true],
  ["the serpent", "The snake", true],
  ["Babylon", "The king of Babylon", false],
])("riddle: %s for %s -> %s", (message, answer, wins) => expect(answersRiddle(message, [answer])).toBe(wins));

it.each([
  ["Five loaves and two whales", "Five loaves and two fish"],
  ["The prison", "The prisoner"],
  ["The devil", "The demon"],
  ["The robe of Joseph", "The coat of Joseph"],
])("related words aren't the same answer: %s for %s", (guess, answer) => {
  expect(answersRiddle(guess, [answer])).toBe(false);
  expect(namesStory(guess, [answer])).toBe(false);
});

it.each([
  ["five thousand men", "5000 men"],
  ["5,000 men", "5000 men"],
  ["an hundred and twenty years", "an 120 years"],
  ["threescore and ten", "70"],
  ["one hundred and forty and four thousand", "144000"],
  ["five loaves and two fishes", "5 loaves and 2 fishes"],
  ["two three", "2 3"],
  ["one of them", "one of them"],
])("reads whole numbers: %s", (text, numbers) =>
  expect(joinNumbers(text.replace(",", "").split(" ")).join(" ")).toBe(numbers)
);
