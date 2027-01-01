import { describe, expect, it } from "vitest";
import { firstWordHint, hintProblem } from "../src/domain/hint-check";

const john = {
  book: "John",
  text: "For God so loved the world, that he gave his only begotten Son",
} as const;

describe("hintProblem", () => {
  it.each(["adored; cosmos", "Cherished; bestowed", "god; son; for"])("allows %j", hint => {
    expect(hintProblem(hint, john)).toBeNull();
  });

  it.each([
    ["a word from the verse", "loved; cosmos", /"loved"/],
    ["any case and punctuation", "**WORLD!**", /"world"/],
    ["the book name", "john; cosmos", /names the book/],
    ["a chapter or verse number", "adored; 3:16", /number/],
    ["no words", " ; ", /empty/],
  ])("rejects %s", (_, hint, reason) => {
    expect(hintProblem(hint, john)).toMatch(reason);
  });

  it("only counts whole words", () => {
    expect(hintProblem("worldly; beloved", john)).toBeNull();
  });

  it("ignores apostrophes, straight or curly", () => {
    expect(hintProblem("fathers", { book: "John", text: "my Father’s house" })).toMatch(/fathers/);
  });

  it.each([
    ["Psalms", "a psalm of old"],
    ["1 Corinthians", "corinthians; charity"],
    ["Song of Solomon", "solomon; ardour"],
    ["Job", "job; woe"],
  ] as const)("knows the book name in %s", (book, hint) => {
    expect(hintProblem(hint, { book, text: "x" })).toMatch(/names the book/);
  });

  it("doesn't treat the 'of' in Song of Solomon as the book name", () => {
    expect(hintProblem("bouquet of ardour", { book: "Song of Solomon", text: "x" })).toBeNull();
  });
});

it("falls back to the clue's first word", () => {
  expect(firstWordHint({ clue: "For God so loved" })).toBe('the first word is "For"');
});
