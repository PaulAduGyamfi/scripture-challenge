import { describe, expect, it } from "vitest";
import type { VerseRef } from "../src/domain/bible";
import { MAX_ANSWER, proseProblem, spoils, type OpenGames } from "../src/domain/qa-check";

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

  it("blocks nothing when no game is open", () => {
    expect(spoils(none, "Noah built the ark, for God so loved the world.", [ref("John", 3, 16)])).toBe(false);
  });
});
