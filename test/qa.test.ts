import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  answerQuestion: vi.fn(),
  state: undefined as unknown,
  env: {} as Record<string, string | undefined>,
  info: vi.fn(),
}));
vi.mock("../src/ai", () => ({ answerQuestion: fake.answerQuestion }));
vi.mock("../src/state", () => ({ load: () => fake.state }));
vi.mock("../src/config", () => ({ optionalEnv: (key: string) => fake.env[key] }));

import type { Bible } from "../src/domain/bible";
import type { OpenGames } from "../src/domain/qa-check";
import { logger } from "../src/logger";
import { answer, anyGameOpen, ask, DAILY_LIMIT, FALLBACK, HOURLY_LIMIT, openGames, USAGE } from "../src/qa";
import { qaEnabled, resetQaLimits } from "../src/qa-limits";

const NOW = new Date(2027, 0, 5, 15, 0).getTime();
const bible: Bible = {
  John: [[], ...Array.from({ length: 10 }, () => []), [...Array(35).fill("…"), "Jesus wept."]],
  Romans: [[], [], [], [], [], [], [], [], ["", "a", "b"]],
};
bible.John![11]![0] = null;
const none: OpenGames = { verses: [], stories: [] };
const draft = (answerText: string, refs: string[] = [], decline = false) => ({
  decline,
  answer: answerText,
  refs,
});
const says = (...drafts: (ReturnType<typeof draft> | null)[]) => {
  for (const d of drafts) fake.answerQuestion.mockResolvedValueOnce(d);
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  fake.answerQuestion.mockReset();
  fake.env = { QA_ENABLED: "true" };
  fake.state = { today: null, revealed: false, review: null, riddle: null, emojiGame: null };
  resetQaLimits();
  vi.spyOn(logger, "info").mockImplementation(fake.info as never);
  vi.spyOn(logger, "warn").mockImplementation(() => logger);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("answer", () => {
  it("quotes each verse from the Bible, never from the AI", async () => {
    says(draft("Jesus wept for His friend Lazarus.", ["John 11:35"]));
    const result = await answer("why did Jesus weep?", undefined, none, bible);
    expect(result).toEqual({
      outcome: "answered",
      attempts: 1,
      text: "Jesus wept for His friend Lazarus.\n\n📖 *John 11:35 (BSB)* Jesus wept.",
    });
  });

  it("drops references that don't exist and keeps the rest", async () => {
    says(draft("Jesus wept.", ["John 3:37", "John 11:35", "Hezekiah 1:1"]));
    const result = await answer("q", undefined, none, bible);
    expect(result.text).toBe("Jesus wept.\n\n📖 *John 11:35 (BSB)* Jesus wept.");
  });

  it("retries once, saying why, when no reference exists", async () => {
    says(draft("Somewhere.", ["John 3:37"]), draft("Jesus wept.", ["John 11:35"]));
    const result = await answer("q", undefined, none, bible);
    expect(result).toMatchObject({ outcome: "answered", attempts: 2 });
    expect(fake.answerQuestion.mock.calls[1]![2]).toBe(
      "none of these references exist in the BSB: John 3:37"
    );
  });

  it("falls back after two bad drafts", async () => {
    says(draft("Visit https://x.org", ["John 11:35"]), draft("Still bad", []));
    expect(await answer("q", undefined, none, bible)).toEqual({
      outcome: "fallback",
      text: FALLBACK,
      attempts: 2,
    });
    expect(fake.answerQuestion.mock.calls[1]![2]).toBe("it had a link");
  });

  it("falls back when the AI fails or is over its limit", async () => {
    says(null);
    expect(await answer("q", undefined, none, bible)).toMatchObject({
      outcome: "unavailable",
      text: FALLBACK,
    });
  });

  it("posts a decline as written, after the same checks", async () => {
    says(draft("I can only help with Bible questions 🙏", [], true));
    expect(await answer("who wins the election?", undefined, none, bible)).toMatchObject({
      outcome: "declined",
      text: "I can only help with Bible questions 🙏",
    });
    says(draft("Call +233 20 123 4567", [], true));
    expect(await answer("q", undefined, none, bible)).toMatchObject({ outcome: "fallback" });
  });

  it("won't give away an open game, with the same reply as any fallback, and doesn't retry", async () => {
    const open: OpenGames = { verses: [], stories: [{ answers: ["lazarus"] }] };
    says(draft("Jesus wept for Lazarus.", ["John 11:35"]));
    expect(await answer("q", undefined, open, bible)).toEqual({
      outcome: "spoiler",
      text: FALLBACK,
      attempts: 1,
    });
    expect(fake.answerQuestion).toHaveBeenCalledOnce();
  });

  it("checks the quoted verses for open answers, not just the prose", async () => {
    const riddle: OpenGames = { verses: [], stories: [{ answers: ["noah"] }] };
    const search: OpenGames = { verses: [], stories: [], words: ["LOVE", "JOY", "PEACE"] };
    const quoting: Bible = {
      Hebrews: [
        [],
        ...Array.from({ length: 10 }, () => []),
        [...Array(7).fill("…"), "By faith Noah built an ark."],
      ],
      Galatians: [
        [],
        [],
        [],
        [],
        [],
        [...Array(22).fill("…"), "The fruit of the Spirit is love, joy, peace."],
      ],
    };
    const spoiler = { outcome: "spoiler", text: FALLBACK };
    says(draft("God kept one family safe.", ["Hebrews 11:7"]));
    expect(await answer("q", undefined, riddle, quoting)).toMatchObject(spoiler);
    says(draft("Paul gives the list himself.", ["Galatians 5:22"]));
    expect(await answer("q", undefined, search, quoting)).toMatchObject(spoiler);
  });

  it("gives every question that names a reference the same reply while a verse is open", async () => {
    const verse = { book: "John" as const, chapter: 3, verseStart: 16, verseEnd: 16, text: "t", clue: "c" };
    const open: OpenGames = { verses: [verse], stories: [] };
    const right = await answer("what does John 3:16 mean?", undefined, open, bible);
    const wrong = await answer("what does John 11:35 mean?", undefined, open, bible);
    expect(right).toEqual({ outcome: "spoiler", text: FALLBACK, attempts: 0 });
    expect(wrong).toEqual(right);
    expect(fake.answerQuestion).not.toHaveBeenCalled();
  });

  it("passes the quoted earlier answer along", async () => {
    says(draft("Jesus wept.", ["John 11:35"]));
    await answer("and then?", "earlier answer", none, bible);
    expect(fake.answerQuestion).toHaveBeenCalledWith("and then?", "earlier answer", undefined);
  });
});

describe("openGames", () => {
  const verse = {
    book: "John",
    chapter: 3,
    verseStart: 16,
    verseEnd: 16,
    clue: "c",
    text: "t",
    postedAt: NOW,
  };
  const story = { answers: ["noah"], reference: "Genesis 6-9", postedAt: NOW, closed: false };

  it("lists today's open games only", () => {
    const s = {
      today: verse,
      revealed: false,
      review: { verse: { ...verse, chapter: 4 }, closed: false },
      riddle: story,
      emojiGame: { ...story, closed: true },
    };
    const open = openGames(s as never, NOW);
    expect(open.verses.map(v => v.chapter)).toEqual([3, 4]);
    expect(open.stories).toEqual([{ answers: ["noah"], reference: "Genesis 6-9" }]);
  });

  it("lists the Word Search's unfound words and its reference while it's open", () => {
    const wordSearch = {
      theme: "Fruit of the Spirit",
      reference: "Galatians 5:22-23",
      words: ["LOVE", "JOY", "PEACE"].map(word => ({ word, cells: [] })),
      found: [{ word: "JOY", id: "1", name: "A", points: 1 }],
      postedAt: NOW,
      closed: false,
    };
    const open = openGames({ wordSearch } as never, NOW);
    expect(open.words).toEqual(["LOVE", "PEACE"]);
    expect(open.stories).toEqual([{ answers: [], reference: "Galatians 5:22-23" }]);
    expect(openGames({ wordSearch: { ...wordSearch, closed: true } } as never, NOW)).toEqual({
      verses: [],
      stories: [],
      words: [],
    });
  });

  it("says whether any game is open", () => {
    expect(anyGameOpen()).toBe(false);
    fake.state = { riddle: { answers: ["noah"], postedAt: NOW, closed: false } };
    expect(anyGameOpen()).toBe(true);
  });

  it("drops revealed, closed and yesterday's games", () => {
    const yesterday = NOW - 24 * 60 * 60_000;
    const s = {
      today: verse,
      revealed: true,
      review: { verse: { ...verse, postedAt: yesterday }, closed: false },
      riddle: { ...story, closed: true },
      emojiGame: { ...story, postedAt: yesterday },
    };
    expect(openGames(s as never, NOW)).toEqual({ verses: [], stories: [], words: [] });
  });
});

describe("ask", () => {
  it("asks for a question when there isn't one", async () => {
    expect(await ask("2@lid", "  ")).toBe(USAGE);
    expect(fake.answerQuestion).not.toHaveBeenCalled();
  });

  it("logs the outcome without the question or the sender's ID", async () => {
    says(draft("Jesus wept.", ["John 11:35"]));
    await ask("2@lid", "why did Jesus weep, says 233201234567?");
    const logged = JSON.stringify(fake.info.mock.calls.at(-1));
    expect(logged).toContain('"outcome":"answered"');
    expect(logged).not.toMatch(/weep|233201234567|2@lid/);
  });

  it("allows 5 questions an hour each, says so once, then stays quiet", async () => {
    fake.answerQuestion.mockResolvedValue(draft("Jesus wept.", ["John 11:35"]));
    for (let i = 0; i < 5; i++) expect(await ask("2@lid", "q")).toContain("Jesus wept.");
    expect(await ask("2@lid", "q")).toBe(HOURLY_LIMIT);
    expect(await ask("2@lid", "q")).toBeNull();
    expect(await ask("3@lid", "q")).toContain("Jesus wept."); // someone else
    vi.advanceTimersByTime(60 * 60_000);
    expect(await ask("2@lid", "q")).toContain("Jesus wept.");
  });

  it("stops at MAX_DAILY_QA_CALLS and tells the group once", async () => {
    fake.env.MAX_DAILY_QA_CALLS = "0";
    expect(await ask("2@lid", "q")).toBe(DAILY_LIMIT);
    expect(await ask("3@lid", "q")).toBeNull();
    expect(fake.answerQuestion).not.toHaveBeenCalled();
  });
});

describe("qaEnabled", () => {
  it("is off unless QA_ENABLED=true", () => {
    expect(qaEnabled()).toBe(true);
    fake.env.QA_ENABLED = undefined;
    expect(qaEnabled()).toBe(false);
    fake.env.QA_ENABLED = "yes";
    expect(qaEnabled()).toBe(false);
  });
});
