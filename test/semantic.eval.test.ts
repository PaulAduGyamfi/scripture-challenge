import { readFileSync } from "node:fs";
import { z } from "zod";
import { expect, it, vi, afterEach } from "vitest";
import { AMA, KOFI, fakes, freshGameEachTest } from "./helpers/core-setup";
import * as core from "../src/core";
import * as state from "../src/state";
import { logger } from "../src/logger";

const create = vi.hoisted(() => {
  process.env.ANTHROPIC_API_KEY = "offline";
  process.env.AI_JUDGING = "on";
  return vi.fn();
});
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
freshGameEachTest();
afterEach(() => {
  create.mockReset();
  vi.restoreAllMocks();
});

const row = z
  .object({
    game: z.enum(["riddle", "emoji"]),
    answer: z.string().min(1),
    clue: z.string().min(1),
    guess: z.string().min(1),
    tag: z.string(),
    evidence: z.array(z.string()),
    win: z.boolean(),
  })
  .strict();
const cases = readFileSync("test/semantic.jsonl", "utf8")
  .trim()
  .split(/\r?\n/)
  .map(line => row.parse(JSON.parse(line)));
async function post({ game, answer, clue, evidence }: z.infer<typeof row>) {
  const common = { answers: [answer], evidence };
  if (game === "emoji") {
    fakes.stories = [{ ...common, story: answer, emoji: clue }];
    await core.newEmojiGame();
  } else {
    fakes.riddles = [{ ...common, riddle: clue }];
    await core.newRiddle();
  }
}
function respond(result: unknown) {
  create.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify(result) }] });
}

// Worst-case false positives: the model always supplies the expected identity, even for attacks.
it.each(cases)("$game $answer $tag", async data => {
  await post(data);
  const before = state.load();
  const info = vi.spyOn(logger, "info").mockImplementation(() => {});
  respond({ intent: "answer", candidate: data.answer });
  const first = core.handleMessage(AMA, "Ama", data.guess);
  if (!data.win) {
    expect(await first).toBeNull();
    expect(state.load()).toEqual(before);
    return;
  }
  const win = await first;
  const late = await core.handleMessage(KOFI, "Kofi", data.answer);
  expect(win?.kind).toBe("win");
  expect(late).toEqual({ kind: "react", emoji: "👏" });
  expect(state.load().scores[AMA]?.points).toBe(data.game === "riddle" ? 3 : 2);
  expect(state.load().scores[KOFI]).toBeUndefined();
  if (data.tag === "direct") expect(create).not.toHaveBeenCalled();
  else
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ verification: "verified", verdict: "win" }));
});

it.each(["disabled", "timeout", "several guesses", "mismatch", "missing evidence", "invalid"])(
  "fails closed on %s",
  async mode => {
    const data = cases[0]!;
    await post({ ...data, evidence: mode === "missing evidence" ? [] : data.evidence });
    if (mode === "disabled") vi.stubEnv("AI_JUDGING", "off");
    if (mode === "timeout") create.mockRejectedValue(new DOMException("expired", "TimeoutError"));
    else if (mode === "invalid") respond({ intent: "answer", candidate: data.answer, verified: true });
    else if (mode === "several guesses") respond({ intent: "several_guesses" });
    else respond({ intent: "answer", candidate: mode === "mismatch" ? "Abel" : data.answer });
    const before = state.load();
    expect(await core.handleMessage(AMA, "Ama", data.guess)).toBeNull();
    expect(state.load()).toEqual(before);
    vi.unstubAllEnvs();
  }
);
