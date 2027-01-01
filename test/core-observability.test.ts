import { it, expect, vi, afterEach } from "vitest";
import { freshGameEachTest, AMA, fakes, aiMock } from "./helpers/core-setup";
import { hashSender, logger } from "../src/logger";
import * as core from "../src/core";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));
freshGameEachTest();
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  ["ignored", "hello", "ignored"],
  ["deterministic", "John 3:16", "win"],
  ["ai_ref", "chapter three verse sixteen", "ignored"],
  ["ai_emoji", "the whale", "wrong"],
  ["ai_riddle", "the boat builder", "wrong"],
  ["disabled", "the boat builder", "ignored"],
])("logs one summary for %s", async (route, text, verdict) => {
  vi.stubEnv("AI_JUDGING", route === "disabled" ? "off" : "on");
  if (route === "ai_emoji") {
    fakes.stories = [fakes.jonah];
    await core.newEmojiGame();
    aiMock.judgeStoryGuess.mockResolvedValueOnce({ intent: "answer", candidate: "Moses" });
  }
  if (route === "ai_riddle" || route === "disabled") {
    fakes.riddles = [fakes.noah];
    await core.newRiddle();
    if (route === "ai_riddle")
      aiMock.judgeRiddleGuess.mockResolvedValueOnce({ intent: "answer", candidate: "Moses" });
  }
  const info = vi.spyOn(logger, "info").mockImplementation(() => {});
  await core.handleMessage(AMA, "Ama", text);
  expect(info).toHaveBeenCalledOnce();
  const event = info.mock.calls[0]?.[0];
  expect(event).toMatchObject({
    event: "message",
    hashedSenderId: hashSender(AMA),
    path: route === "disabled" ? "ignored" : route,
    verdict,
    latencyMs: expect.any(Number),
  });
  if (route.startsWith("ai_")) expect(event).toHaveProperty("snippet", text);
  else expect(event).not.toHaveProperty("snippet");
  expect(JSON.stringify(event)).not.toContain(AMA);
});

it("reports the last AI path once when both judges run", async () => {
  vi.stubEnv("AI_JUDGING", "on");
  fakes.riddles = [fakes.noah];
  fakes.stories = [fakes.jonah];
  await core.newRiddle();
  await core.newEmojiGame();
  const info = vi.spyOn(logger, "info").mockImplementation(() => {});
  await core.handleMessage(AMA, "Ama", "the whale +1 (555) 123-4567");
  expect(aiMock.judgeRiddleGuess).toHaveBeenCalledOnce();
  expect(aiMock.judgeStoryGuess).toHaveBeenCalledOnce();
  expect(info).toHaveBeenCalledOnce();
  expect(info.mock.calls[0]?.[0]).toMatchObject({ path: "ai_emoji", snippet: "the whale +# (###) ###-####" });
});

it.each(["riddle", "emoji"])("flags an unverified %s win separately from chatter", async game => {
  vi.stubEnv("AI_JUDGING", "on");
  if (game === "riddle") {
    fakes.riddles = [fakes.noah];
    await core.newRiddle();
    aiMock.judgeRiddleGuess.mockResolvedValueOnce({ intent: "answer", candidate: "Noah" });
  } else {
    fakes.stories = [fakes.jonah];
    await core.newEmojiGame();
    aiMock.judgeStoryGuess.mockResolvedValueOnce({ intent: "answer", candidate: "Jonah" });
  }
  const info = vi.spyOn(logger, "info").mockImplementation(() => {});
  await core.handleMessage(AMA, "Ama", "the traveler");
  await core.handleMessage(AMA, "Ama", "hello everyone");
  expect(info.mock.calls[0]?.[0]).toMatchObject({
    path: "ai_" + game,
    verdict: "ignored",
    rejectedAiWin: true,
  });
  expect(info.mock.calls[1]?.[0]).not.toHaveProperty("rejectedAiWin");
});

it.each([
  ["an open riddle", "riddle", "on", "chatter"],
  ["an open emoji game", "emoji", "on", "chatter"],
  ["no open game", "none", "on", "ignored"],
  ["judging off", "riddle", "off", "ignored"],
])("logs everyday chat with %s (game %s, judging %s) as %s", async (_label, open, judging, path) => {
  vi.stubEnv("AI_JUDGING", judging);
  if (open === "riddle") {
    fakes.riddles = [fakes.noah];
    await core.newRiddle();
  }
  if (open === "emoji") {
    fakes.stories = [fakes.jonah];
    await core.newEmojiGame();
  }
  const info = vi.spyOn(logger, "info").mockImplementation(() => {});
  await core.handleMessage(AMA, "Ama", "good morning everyone");
  expect(aiMock.judgeRiddleGuess).not.toHaveBeenCalled();
  expect(aiMock.judgeStoryGuess).not.toHaveBeenCalled();
  expect(info).toHaveBeenCalledOnce();
  const event = info.mock.calls[0]?.[0];
  expect(event).toMatchObject({ event: "message", path, verdict: "ignored" });
  expect(event).not.toHaveProperty("snippet");
});
