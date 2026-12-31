import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  GOLDEN,
  p95,
  readGolden,
  scoreGuess,
  scoreHint,
  summarize,
  type CaseResult,
} from "../evals/run-evals";
import { versesOf } from "../src/bible";

const { guesses, hints } = readGolden(readFileSync(GOLDEN, "utf8"));
const usage = { latencies: [100], cost: 0.01, apiErrors: 0 };
const fakeAi = () => ({
  aiReadGuess: vi.fn(async () => null),
  judgeRiddleGuess: vi.fn(async () => "not_a_guess" as const),
  judgeStoryGuess: vi.fn(async () => "not_a_guess" as const),
  makeHint: vi.fn(async () => "adored"),
});

describe("golden cases", () => {
  it("have unique ids and cover every game", () => {
    const ids = [...guesses, ...hints].map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(guesses.map(r => r.game))).toEqual(new Set(["verse", "riddle", "emoji"]));
    expect(hints.length).toBeGreaterThan(0);
  });

  it.each(guesses.map(row => [row.id, row] as const))("%s is decided by the AI", async (_, row) => {
    const ai = fakeAi();
    await scoreGuess(row, ai);
    const asked = { verse: ai.aiReadGuess, riddle: ai.judgeRiddleGuess, emoji: ai.judgeStoryGuess }[row.game];
    expect(asked).toHaveBeenCalledOnce();
  });

  // The worst AI: whatever the player says, it gives the listed answer and the listed verses. Only code is left
  // to stop a wrong guess. Not a measure of the real AI (npm run eval:golden).
  // These get through. Their words also fit the listed story, or the row gives a whole chapter that tells both,
  // so only the AI's own reading can refuse them.
  const FOOLED = ["04", "08", "12", "16", "32", "33"].map(n => `passage-${n}`);
  const judged = guesses.flatMap(r => (r.game === "verse" ? [] : [[r.id, r] as const]));
  it.each(judged)("%s wins only if it should, even with an AI that always agrees", async (_, row) => {
    const answer = row.context.puzzle?.answers[0] ?? "";
    const passages = versesOf(row.context.puzzle?.reference ?? "").map(v => ({ from: 1, to: 200, ...v }));
    const judge = vi.fn(async () => ({ intent: "answer" as const, candidate: answer, passages }));
    const result = await scoreGuess(row, { ...fakeAi(), judgeRiddleGuess: judge, judgeStoryGuess: judge });
    expect(result.falsePositive).toBe(FOOLED.includes(row.id));
    if (row.expected === "win") expect(result.problem).toBeNull();
  });
});

describe("scoring", () => {
  const verse = guesses.find(r => r.expected === "John 3:16")!;

  it("counts a reference the player didn't give as a false positive", async () => {
    const ai = {
      ...fakeAi(),
      aiReadGuess: vi.fn(async () => ({ book: "Mark" as const, chapter: 1, verse: 1 })),
    };
    expect(await scoreGuess(verse, ai)).toMatchObject({ falsePositive: true });
    expect(await scoreGuess(verse, fakeAi())).toMatchObject({ falsePositive: false, problem: /missed/ });
  });

  it("finds a leaked hint, but not in the fallback", async () => {
    const row = hints.find(r => r.verse.text === "Jesus wept.")!;
    const saying = (hint: string) => ({ ...fakeAi(), makeHint: vi.fn(async () => hint) });
    expect((await scoreHint(row, saying("wept; sobbed"))).problem).toContain("hint leak");
    expect(await scoreHint(row, saying('the first word is "Jesus"'))).toMatchObject({
      problem: null,
      fallback: true,
    });
  });

  it("takes the 95th percentile", () => {
    expect(p95(Array.from({ length: 100 }, (_, i) => 100 - i))).toBe(95);
    expect(p95([])).toBe(0);
  });
});

describe("pass or fail", () => {
  const right: CaseResult = { id: "a", kind: "guess", problem: null };
  const missed: CaseResult = { ...right, problem: "missed" };
  const good = Array.from({ length: 98 }, () => right);

  it("passes at 98% accuracy", () => {
    expect(summarize([...good, missed, missed], 100, usage)).toMatchObject({ accuracy: 0.98, passed: true });
  });

  it.each([
    ["accuracy under 98%", [...good, missed, missed, missed], usage],
    ["a false positive", [...good, { ...missed, falsePositive: true }], usage],
    ["a hint leak", [...good, { ...missed, kind: "hint" as const }], usage],
    ["an API error", good, { ...usage, apiErrors: 1 }],
  ])("fails on %s", (_, results, used) => {
    expect(summarize(results, results.length, used).passed).toBe(false);
  });

  it("fails if some cases were never scored", () => {
    expect(summarize(good, 99, usage).passed).toBe(false);
  });
});

it("shows what the AI said on a miss", async () => {
  const row = guesses.find(r => r.id === "passage-03")!;
  const ai = { ...fakeAi(), judgeStoryGuess: vi.fn(async () => ({ intent: "ambiguous" as const })) };
  expect((await scoreGuess(row, ai)).problem).toContain('the AI said {"intent":"ambiguous"}');
});
