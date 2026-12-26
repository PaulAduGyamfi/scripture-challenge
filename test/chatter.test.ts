import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isChatter } from "../src/domain/chatter";

describe("isChatter", () => {
  it.each([
    "amen",
    "Ameeen!! 🙏",
    "haha",
    "hahahaha 😂",
    "lol",
    "Good morning",
    "Good morning everyone ☀️",
    "thanks",
    "Thank you so much!",
    "see you",
    "see you later",
    "ok thanks",
    "😂😂🔥",
    "👍🏾",
    "12:30",
    "a".repeat(141),
  ])("skips %j", text => expect(isChatter(text)).toBe(true));

  it.each([
    "Amen! The man who built the ark",
    "good morning, is it the one who built the ark",
    "haha the big fish guy",
    "see you at the lion's den",
    "Moses",
    "Eve",
    "the good samaritan",
    "yes the shepherd boy",
    "x".repeat(140),
  ])("keeps %j", text => expect(isChatter(text)).toBe(false));

  it("never skips a winning answer from the eval sets", () => {
    const rows = (file: string) =>
      readFileSync(file, "utf8")
        .trim()
        .split(/\r?\n/)
        .map(line => JSON.parse(line) as Record<string, unknown>);
    const wins = [
      ...rows("test/semantic.jsonl")
        .filter(r => r.win)
        .map(r => String(r.guess)),
      ...rows("evals/golden.jsonl")
        .filter(r => r.expected === "win")
        .map(r => String(r.message)),
    ];
    expect(wins.length).toBeGreaterThan(100);
    expect(wins.filter(isChatter)).toEqual([]);
  });

  it("stays fast on long repeats", () => {
    const start = performance.now();
    isChatter("thank you so much ".repeat(7) + "zzz");
    expect(performance.now() - start).toBeLessThan(100);
  });
});
