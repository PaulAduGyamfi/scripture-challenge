import { readFileSync } from "node:fs";
import { z } from "zod";
import { expect, it, vi } from "vitest";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));

import * as core from "../src/core";
import * as ai from "../src/ai";
import * as state from "../src/state";
import { fakes, MIN, AMA, KOFI, START, textOf, freshGameEachTest } from "./helpers/core-setup";

freshGameEachTest();

const row = z
  .object({
    answer: z.string().min(1),
    aliases: z.array(z.string().min(1)).default([]),
    guess: z.string().min(1),
    win: z.boolean(),
  })
  .strict();
const cases = readFileSync("test/riddle-answers.jsonl", "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line, index) => {
    try {
      return row.parse(JSON.parse(line));
    } catch (cause) {
      throw new Error("Invalid riddle-answers.jsonl line " + (index + 1), { cause });
    }
  });

it.each(cases)("$answer ← $guess (win = $win)", async ({ answer, aliases, guess: message, win }) => {
  vi.setSystemTime(START.getTime() + 180 * MIN);
  fakes.riddles = [{ riddle: "What am I?", answers: [answer, ...aliases] }];
  await core.newRiddle();
  if (!win) {
    const before = state.load();
    vi.mocked(ai.judgeRiddleGuess).mockResolvedValue({ intent: "answer", candidate: answer });
    const reply = await core.handleMessage(AMA, "Ama", message);
    expect(reply).toBeNull();
    expect(state.load().scores[AMA]).toBeUndefined();
    expect(state.load()).toEqual(before);
    return;
  }
  const [first, second] = await Promise.all([
    core.handleMessage(AMA, "Ama", message),
    core.handleMessage(KOFI, "Kofi", answer),
  ]);
  expect(textOf(first)).toContain(answer);
  expect(second).toEqual({ kind: "react", emoji: "👏" });
  expect(state.load().scores[AMA]).toMatchObject({ points: 3, riddleWins: 1 });
  expect(state.load().scores[KOFI]).toBeUndefined();
  expect(ai.judgeRiddleGuess).not.toHaveBeenCalled();
});
