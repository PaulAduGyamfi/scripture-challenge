import { describe, it, expect } from "vitest";
import { buildGrid, guessedWord, GRID_SIZE, MAX_GUESS_WORDS } from "../src/domain/wordsearch";

// The same "random" numbers every run, so a grid can be checked exactly
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ["SHEPHERD", "WATERS", "GREEN", "LORD", "CUP", "OIL", "STILL", "SOUL"];

describe("buildGrid", () => {
  it("hides every word forwards, across, down or diagonal, inside a 10 by 10 grid", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { grid, placed } = buildGrid(WORDS, seeded(seed));
      expect(grid).toHaveLength(GRID_SIZE);
      expect(grid.every(row => /^[A-Z]{10}$/.test(row))).toBe(true);
      expect(placed.map(p => p.word).sort()).toEqual([...WORDS].sort());
      for (const { word, cells } of placed) {
        expect(cells.map(([r, c]) => grid[r]![c]).join("")).toBe(word);
        const [dr, dc] = [cells[1]![0] - cells[0]![0], cells[1]![1] - cells[0]![1]];
        expect([
          [0, 1],
          [1, 0],
          [1, 1],
        ]).toContainEqual([dr, dc]);
      }
    }
  });

  it("gives the same grid for the same random numbers", () => {
    expect(buildGrid(WORDS, seeded(7))).toEqual(buildGrid(WORDS, seeded(7)));
  });

  it("leaves out a word too long for the grid, and repeats", () => {
    const { placed } = buildGrid(["JERUSALEMITES", "LORD", "lord"], seeded(1));
    expect(placed.map(p => p.word)).toEqual(["LORD"]);
  });
});

describe("guessedWord", () => {
  const hidden = ["SHEPHERD", "LORD", "CUP", "GRACE"];

  it.each(["lord", "LORD", "Lord!", "  lord.  ", "Found LORD!", "it's the lord", "I got Lord"])(
    "finds a word in %j",
    text => expect(guessedWord(text, hidden, [])).toEqual({ word: "LORD", others: false })
  );

  it("counts only the first word nobody has found, and says there were others", () => {
    expect(guessedWord("shepherd, lord, cup", hidden, [])).toEqual({ word: "SHEPHERD", others: true });
    expect(guessedWord("shepherd, lord, cup", hidden, ["SHEPHERD"])).toEqual({ word: "LORD", others: true });
    expect(guessedWord("shepherd lord", hidden, ["SHEPHERD"])).toEqual({ word: "LORD", others: false });
  });

  it("knows when every word in the message was already found", () => {
    expect(guessedWord("lord", hidden, ["LORD"])).toBe("already");
    expect(guessedWord("lord cup", hidden, ["LORD", "CUP"])).toBe("already");
  });

  it.each([
    "The Lord is my shepherd", // chat that mentions a word, plus other words
    "lords",
    "amen",
    "",
    "🙏🙏",
    `${"lord ".repeat(MAX_GUESS_WORDS)}cup`, // too long to be a guess
  ])("ignores %j", text => expect(guessedWord(text, hidden, [])).toBeNull());
});
