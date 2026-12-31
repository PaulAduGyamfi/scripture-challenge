import { describe, it, expect, vi } from "vitest";

vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));

import * as core from "../src/core";
import * as state from "../src/state";
import { fakes, MIN, AMA, KOFI, ESI, START, textOf, freshGameEachTest } from "./helpers/core-setup";

// The 2 PM Word Search
freshGameEachTest();

const TWO_PM = START.getTime() + 7 * 60 * MIN;
const at = (min: number) => TWO_PM + min * MIN;
const send = (id: string, name: string, text: string, min = 5) => core.handleMessage(id, name, text, at(min));
const points = (id: string) => state.load().scores[id]?.points;

async function open() {
  fakes.wordSearches = [fakes.psalm23];
  vi.setSystemTime(TWO_PM);
  return core.newWordSearch();
}
// The letters inside the monospace block
const gridOf = (text: string) => /```([\s\S]*?)```/.exec(text)?.[1] ?? "";

describe("opening", () => {
  it("posts the grid, how many words and their lengths, but not the words", async () => {
    const text = (await open()) ?? "";
    expect(text).toContain("🔎 *Word Search* · 📖 Psalm 23\n_The Lord is my shepherd_");
    expect(gridOf(text).split("\n")).toHaveLength(10);
    expect(gridOf(text)).toMatch(/^([A-Z] ){9}[A-Z]$/m);
    expect(text).toContain(
      "🧩 *4 words* are hiding in here\n▫️ 8 letters\n▫️ 5 letters\n▫️ 4 letters\n▫️ 3 letters"
    );
    expect(text).toContain("💬 One word per message · *+2 pts* each");
    expect(text).toContain("🏁 Find the last word: *+2 bonus*");
    expect(text).toContain("⏳ Until 5 PM");
    expect(text).not.toMatch(/SHEPHERD|GRACE/);
    expect(state.load().wordSearchesUsed).toEqual(["The Lord is my shepherd"]);
  });

  it("posts nothing when there's no WordSearch tab", async () => {
    expect(await core.newWordSearch()).toBeNull();
    expect(state.load().wordSearch).toBeNull();
  });
});

describe("finding words", () => {
  it("gives 2 points for a word nobody has found", async () => {
    await open();
    const reply = await send(AMA, "Ama", "Lord!");
    expect(reply?.kind).toBe("win");
    expect(textOf(reply)).toBe("✅ @111 found *LORD*! *+2 pts*\n🔎 1 of 4 found · 3 to go");
    expect(state.load().scores[AMA]).toMatchObject({ points: 2, weekPoints: 2, wins: 0 });
  });

  it("counts one word per message and says so, leaving the rest for later", async () => {
    await open();
    const reply = await send(AMA, "Ama", "cup, grace, lord");
    expect(textOf(reply)).toContain("found *CUP*! *+2 pts*");
    expect(textOf(reply)).toContain(
      "☝️ One word per message, so only *CUP* counted. Send the others one at a time!"
    );
    expect(points(AMA)).toBe(2);
    expect(state.load().wordSearch?.found.map(f => f.word)).toEqual(["CUP"]);
    expect(textOf(await send(AMA, "Ama", "grace", 6))).toContain("found *GRACE*!");
  });

  it("only reacts 👏 to a word someone already found", async () => {
    await open();
    await send(AMA, "Ama", "lord");
    expect(await send(KOFI, "Kofi", "LORD", 6)).toEqual({ kind: "react", emoji: "👏" });
    expect(points(KOFI)).toBeUndefined();
  });

  it("ignores chat that only mentions a hidden word", async () => {
    await open();
    expect(await send(AMA, "Ama", "the lord is good")).toBeNull();
    expect(state.load().wordSearch?.found).toEqual([]);
  });

  it("shows the updated board with every 3rd word, found words in lower case", async () => {
    await open();
    expect(textOf(await send(AMA, "Ama", "lord"))).not.toContain("```");
    await send(KOFI, "Kofi", "cup", 6);
    const third = textOf(await send(AMA, "Ama", "grace", 7));
    expect(third).toContain("🔎 3 of 4 found · 1 to go");
    expect(third).toContain("✅ ~GRACE~ · Ama\n✅ ~LORD~ · Ama\n✅ ~CUP~ · Kofi");
    expect(third).toContain("▫️ 8 letters");
    expect(gridOf(third).match(/[a-z]/g)?.length).toBeLessThanOrEqual(12); // overlapping letters count once
    expect(gridOf(third)).toMatch(/[a-z]/);
  });

  it("gives the last word a bonus, closes the game and shows the top finders", async () => {
    await open();
    await send(AMA, "Ama", "lord");
    await send(KOFI, "Kofi", "cup", 6);
    await send(AMA, "Ama", "grace", 7);
    const reply = await send(ESI, "Esi", "shepherd", 8);
    expect(textOf(reply)).toContain("🏁 @333 found the last word, *SHEPHERD*! *+2 pts +2 bonus*");
    expect(textOf(reply)).toContain("🎉 All 4 words found!");
    expect(textOf(reply)).toContain("🏆 Top finders: Ama 2 · Kofi 1 · Esi 1");
    expect(points(ESI)).toBe(4);
    expect(state.load().wordSearch?.closed).toBe(true);
    expect(await send(KOFI, "Kofi", "shepherd", 9)).toBeNull();
    expect(await core.closeWordSearch()).toBeNull(); // nothing left to close at 5 PM
  });

  it("gives a word to only one of two people sending it at once", async () => {
    await open();
    const replies = await Promise.all([send(AMA, "Ama", "cup"), send(KOFI, "Kofi", "cup")]);
    expect(replies.map(r => r?.kind).sort()).toEqual(["react", "win"]);
    expect((points(AMA) ?? 0) + (points(KOFI) ?? 0)).toBe(2);
  });

  it("doesn't take answers for yesterday's grid", async () => {
    await open();
    expect(await core.handleMessage(AMA, "Ama", "lord", TWO_PM + 24 * 60 * MIN)).toBeNull();
  });

  it("still lets the morning puzzle win first", async () => {
    await open();
    expect(textOf(await send(AMA, "Ama", "John 3:16"))).toContain("John 3:16");
    expect(state.load().winner?.id).toBe(AMA);
  });
});

describe("closing and !words", () => {
  it("shows the words nobody found when it closes at 5 PM", async () => {
    await open();
    await send(AMA, "Ama", "lord");
    const text = (await core.closeWordSearch()) ?? "";
    expect(text).toContain(
      "🔎 *Word Search closed!* 1 of 4 found\nStill hiding: *SHEPHERD* · *GRACE* · *CUP*"
    );
    expect(text).toContain("🔸 *SHEPHERD*");
    expect(text).toContain("🏆 Top finders: Ama 1");
    expect(text).toContain("_New Word Search tomorrow at 2 PM!_");
    expect(gridOf(text)).toMatch(/[a-z]/);
    expect(await send(KOFI, "Kofi", "cup", 200)).toBeNull();
  });

  it("says so when nobody found a word", async () => {
    await open();
    const text = (await core.closeWordSearch()) ?? "";
    expect(text).toContain("Nobody found a word");
    expect(text).not.toContain("Top finders");
  });

  it("never posts yesterday's reveal when its 5 PM close was missed", async () => {
    await open();
    await send(AMA, "Ama", "lord");
    vi.setSystemTime(at(27 * 60)); // 5 PM the next day
    expect(await core.closeWordSearch()).toBeNull();
    expect(state.load().wordSearch?.closed).toBe(true);
  });

  it("closes yesterday's Word Search with the next morning's puzzle", async () => {
    await open();
    vi.setSystemTime(at(17 * 60)); // 7 AM the next day
    await core.newPuzzle();
    expect(state.load().wordSearch?.closed).toBe(true);
    expect(await core.closeWordSearch()).toBeNull();
  });

  it("lists found words first within a length, so the unfound ones' order gives nothing away", async () => {
    fakes.wordSearches = [{ theme: "Fruit", words: ["GRACE", "MERCY", "PEACE"] }];
    vi.setSystemTime(TWO_PM);
    await core.newWordSearch();
    await send(AMA, "Ama", "peace");
    vi.stubEnv("WORDSEARCH_CSV_URL", "https://example.test/wordsearch.csv");
    expect(core.words()).toContain("✅ ~PEACE~ · Ama\n▫️ 5 letters\n▫️ 5 letters");
    vi.unstubAllEnvs();
  });

  it("!words says the Word Search isn't running when there's no WordSearch tab", () => {
    vi.stubEnv("WORDSEARCH_CSV_URL", "");
    expect(core.words()).toBe("🔎 Word Search isn't running right now.");
    vi.unstubAllEnvs();
  });

  it("!words shows the grid as it stands, and !today says how it's going", async () => {
    vi.stubEnv("WORDSEARCH_CSV_URL", "https://example.test/wordsearch.csv");
    expect(core.words()).toBe("🔎 No Word Search right now. The next one starts at 2 PM!");
    await open();
    await send(AMA, "Ama", "lord");
    const board = core.words();
    expect(board).toContain("_The Lord is my shepherd_");
    expect(board).toContain("✅ ~LORD~ · Ama");
    expect(board).toContain("⏳ Until 5 PM");
    expect(core.todayPuzzle().text).toContain(
      "🔎 *Word Search*: _The Lord is my shepherd_\n⏳ 1 of 4 found, open until 5 PM. Send *!words* to see the grid"
    );
    vi.unstubAllEnvs();
  });

  it("starts a theme again only after every theme has had a turn", async () => {
    fakes.wordSearches = [fakes.psalm23, { theme: "Noah", words: ["NOAH", "ARK", "FLOOD", "DOVE"] }];
    vi.setSystemTime(TWO_PM);
    await core.newWordSearch();
    await core.newWordSearch();
    expect(state.load().wordSearchesUsed.sort()).toEqual(["Noah", "The Lord is my shepherd"]);
    await core.newWordSearch();
    expect(state.load().wordSearchesUsed).toHaveLength(1);
  });
});
