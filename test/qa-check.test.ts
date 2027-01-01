import { describe, expect, it } from "vitest";
import type { VerseRef } from "../src/domain/bible";
import { chaptersIn } from "../src/domain/bible";
import { asksByReference, MAX_ANSWER, proseProblem, spoils, type OpenGames } from "../src/domain/qa-check";

const ref = (
  book: VerseRef["book"],
  chapter: number,
  verseStart: number,
  verseEnd = verseStart
): VerseRef => ({
  book,
  chapter,
  verseStart,
  verseEnd,
});
const JOHN_11_35 = ref("John", 11, 35);

describe("proseProblem", () => {
  it("passes a short plain answer", () => {
    expect(
      proseProblem("Jesus wept because He loved Lazarus, as John 11:35 shows.", [JOHN_11_35])
    ).toBeNull();
  });

  it.each([
    ["", "the answer was empty"],
    ["x".repeat(MAX_ANSWER + 1), `the answer was longer than ${MAX_ANSWER} characters`],
    ["Read more at https://example.org", "it had a link"],
    ["See www.example.com", "it had a link"],
    ["Visit bible.com for more", "it had a link"],
    ["Ask @233201234567 about it", "it had an @"],
    ["Call +233 20 123 4567 to pray", "it had a phone number"],
    ["Jesus wept (John 11:35), and Romans 8:28 too.", "the answer named a verse that isn't in refs"],
  ])("rejects %j", (answer, problem) => {
    expect(proseProblem(answer, [JOHN_11_35])).toBe(problem);
  });
});

describe("spoils", () => {
  const open: OpenGames = {
    verses: [
      {
        ...ref("John", 3, 16),
        text: "For God so loved the world that He gave His one and only Son",
        clue: "For God so loved the world",
      },
    ],
    stories: [{ answers: ["noah", "the ark"], reference: "Genesis 6-9" }],
  };
  const none: OpenGames = { verses: [], stories: [] };

  it("lets an unrelated answer through", () => {
    expect(spoils(open, "Jesus wept because He loved His friend.", [JOHN_11_35])).toBe(false);
  });

  it("blocks citing an open verse, in refs or in the prose", () => {
    expect(spoils(open, "God's love is shown here.", [ref("John", 3, 14, 17)])).toBe(true);
    expect(spoils(open, "Read John 3:16 for that.", [JOHN_11_35])).toBe(true);
  });

  it("blocks quoting an open verse", () => {
    expect(spoils(open, "As it says, for God so loved the world.", [JOHN_11_35])).toBe(true);
  });

  it("blocks naming an open Riddle or Emoji answer", () => {
    expect(spoils(open, "Noah's faith saved his family.", [JOHN_11_35])).toBe(true);
    expect(spoils(open, "They went into the ark.", [JOHN_11_35])).toBe(true);
  });

  it("blocks citing a chapter of the open story", () => {
    expect(spoils(open, "God kept His promise.", [ref("Genesis", 7, 1)])).toBe(true);
    expect(spoils(open, "God kept His promise.", [ref("Genesis", 12, 1)])).toBe(false);
  });

  it("blocks naming an open verse's chapter, with or without a verse", () => {
    expect(spoils(open, "It's in John 3, where Jesus meets Nicodemus.", [JOHN_11_35])).toBe(true);
    expect(spoils(open, "Read John chapter 3.", [JOHN_11_35])).toBe(true);
    expect(spoils(open, "Jesus spoke of new birth.", [ref("John", 3, 3)])).toBe(true);
    expect(spoils(open, "Read John 4 instead.", [JOHN_11_35])).toBe(false);
  });

  it("blocks the shepherd psalm by its chapter alone", () => {
    const psalm: OpenGames = {
      verses: [{ ...ref("Psalms", 23, 1), text: "The LORD is my shepherd; I shall not want.", clue: "c" }],
      stories: [],
    };
    const shepherd = "It's in Psalm 23, David's song of trust.";
    expect(spoils(psalm, shepherd, [ref("John", 10, 11)])).toBe(true);
    expect(spoils(none, shepherd, [ref("John", 10, 11)])).toBe(false);
  });

  it("blocks naming a chapter of the open story, without a verse", () => {
    expect(spoils(open, "Read Genesis 7 tonight.", [JOHN_11_35])).toBe(true);
  });

  it("reads a story reference that crosses chapters", () => {
    const flood: OpenGames = { verses: [], stories: [{ answers: ["x"], reference: "Genesis 6:1-9:17" }] };
    expect(spoils(flood, "God kept His promise.", [ref("Genesis", 8, 1)])).toBe(true);
    const jonah: OpenGames = { verses: [], stories: [{ answers: ["x"], reference: "Jonah 1:1-17" }] };
    expect(spoils(jonah, "God is patient.", [ref("Jonah", 1, 2)])).toBe(true);
    expect(spoils(jonah, "God is patient.", [ref("Jonah", 4, 2)])).toBe(false);
  });

  it("blocks naming two unfound Word Search words, not one", () => {
    const search: OpenGames = { verses: [], stories: [], words: ["LOVE", "JOY", "PEACE"] };
    expect(spoils(search, "God's love never fails.", [JOHN_11_35])).toBe(false);
    expect(spoils(search, "The Spirit brings love, joy and more.", [JOHN_11_35])).toBe(true);
  });

  it("blocks nothing when no game is open", () => {
    expect(spoils(none, "Noah built the ark, for God so loved the world.", [ref("John", 3, 16)])).toBe(false);
  });
});

describe("asksByReference", () => {
  const verse = { ...ref("John", 3, 16), text: "For God so loved the world", clue: "c" };
  const open: OpenGames = { verses: [verse], stories: [] };

  it.each([
    "what does John 3:16 mean?",
    "what does Romans 5:8 mean?",
    "explain jn 3 16",
    "what is psalm 23 about",
    "john three sixteen meaning",
  ])("catches %j while a verse is open, right or wrong", question => {
    expect(asksByReference(open, question)).toBe(true);
  });

  it("lets other questions through, and every question once no verse is open", () => {
    expect(asksByReference(open, "why did Jesus weep?")).toBe(false);
    expect(asksByReference(open, "who were the twelve disciples?")).toBe(false);
    expect(asksByReference({ verses: [], stories: [] }, "what does John 3:16 mean?")).toBe(false);
  });
});

describe("chaptersIn", () => {
  it.each([
    ["It's in Psalm 23.", [{ book: "Psalms", chapter: 23 }]],
    ["Read John chapter 3 tonight", [{ book: "John", chapter: 3 }]],
    [
      "See 1 Samuel 17 and Genesis 6:1",
      [
        { book: "1 Samuel", chapter: 17 },
        { book: "Genesis", chapter: 6 },
      ],
    ],
    ["He is 3 years old and they fed 5000", []],
  ])("reads %j", (text, chapters) => {
    expect(chaptersIn(text)).toEqual(chapters);
  });
});
