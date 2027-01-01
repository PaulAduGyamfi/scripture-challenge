import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../src/logger";

const create = vi.hoisted(() => {
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  return vi.fn();
});
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));

import { aiReadGuess, celebrate, judgeRiddleGuess, judgeStoryGuess, makeEmoji, makeHint } from "../src/ai";
import { takeAiCall } from "../src/ai-limits";

const noah = { riddle: "Who built a boat?", answers: ["noah"] };
const jonah = { story: "Jonah", answers: ["jonah"], emoji: "🐋" };
const verse = {
  book: "John",
  chapter: 3,
  verseStart: 16,
  verseEnd: 16,
  clue: "For God so loved",
  text: "For God so loved",
} as const;

// Each test gets its own day, so counts never carry over
let day = 1;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, day++, 12));
  vi.stubEnv("AI_JUDGING", "on");
  create.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("once the daily limit is reached", () => {
  beforeEach(() => vi.stubEnv("MAX_DAILY_AI_CALLS", "0"));

  it("player-triggered calls fail gracefully without asking the AI", async () => {
    expect(await aiReadGuess("john three sixteen")).toBeNull();
    expect(await judgeRiddleGuess("the boat builder", noah)).toBe("not_a_guess");
    expect(await judgeStoryGuess("the whale guy", jonah)).toBe("not_a_guess");
    await expect(celebrate("Ama", "John 3:16")).rejects.toThrow("limit"); // answers.ts has backup cheers
    expect(create).not.toHaveBeenCalled();
  });

  it("scheduled hints and emoji clues still go out", async () => {
    create.mockResolvedValueOnce({ content: [{ type: "text", text: "adored" }] });
    expect(await makeHint(verse)).toBe("adored");
    create.mockResolvedValueOnce({ content: [{ type: "text", text: "🐋" }] });
    expect(await makeEmoji("Jonah")).toBe("🐋");
  });

  it("warns once a day, without the player's text", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await aiReadGuess("secret one");
    await aiReadGuess("secret two");
    expect(warn).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ fn: "aiReadGuess", outcome: "capped" }));
    expect(JSON.stringify([warn.mock.calls, info.mock.calls])).not.toContain("secret");
  });
});

it("allows calls up to the limit, then starts again the next day", () => {
  vi.stubEnv("MAX_DAILY_AI_CALLS", "2");
  expect([takeAiCall(), takeAiCall(), takeAiCall()]).toEqual([true, true, false]);
  vi.setSystemTime(new Date(2026, 0, day++, 12));
  expect(takeAiCall()).toBe(true);
});

it("counts essential calls towards the limit", () => {
  vi.stubEnv("MAX_DAILY_AI_CALLS", "1");
  expect([takeAiCall({ essential: true }), takeAiCall()]).toEqual([true, false]);
});

it.each(["", "lots", "-1", "1.5"])("uses 1000 when MAX_DAILY_AI_CALLS is %j", value => {
  vi.stubEnv("MAX_DAILY_AI_CALLS", value);
  for (let i = 0; i < 1000; i++) expect(takeAiCall()).toBe(true);
  expect(takeAiCall()).toBe(false);
});
