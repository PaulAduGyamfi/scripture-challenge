import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateRow, main, readRows, type Row } from "../scripts/evaluate-candidates";
import * as ai from "../src/ai";
import * as core from "../src/core";
import { logger } from "../src/logger";
import { AMA, fakes, freshGameEachTest } from "./helpers/core-setup";

// Made-up rows and a fake Anthropic client, so the real src/ai.ts runs offline
const create = vi.hoisted(() => {
  process.env.ANTHROPIC_API_KEY = "offline";
  return vi.fn();
});
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
freshGameEachTest();
beforeEach(() => {
  vi.stubEnv("AI_JUDGING", "on");
  vi.stubEnv("BETTER_STACK_SOURCE_TOKEN", "");
});
afterEach(() => {
  create.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const reply = (value: unknown) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  usage: { input_tokens: 100, output_tokens: 20 },
});
const says = (candidate: string) => ({ intent: "answer", candidate });
const chat = { intent: "not_a_guess" };

const evidence = ["built the ark"];
const riddle = (message: string, expected: string) => ({
  id: "riddle-1",
  game: "riddle" as const,
  context: { puzzle: { riddle: "Who built a boat?", answers: ["noah"], evidence } },
  message,
  expected,
});
const emoji = (message: string, expected: string) => ({
  id: "emoji-1",
  game: "emoji" as const,
  context: { puzzle: { story: "Noah", emoji: "🚢🌧️", answers: ["noah"], evidence } },
  message,
  expected,
});
const verse = (message: string, expected: string) => ({
  id: "verse-1",
  game: "verse" as const,
  message,
  expected,
});
const john = (v: number) => ({ book: "John", chapter: 3, verse: v });

// message, label, AI reply, result, problem
const answerCases = [
  ["noah", "win", chat, "win", null],
  ["he built the ark", "win", chat, "not_a_guess", "missed: AI didn't understand"],
  ["the man who built the ark", "win", says("Noah"), "win", null],
  ["the rainy boat fellow", "win", says("Noah"), "unverified", "missed: no matching evidence"],
  ["the man who built the ark", "win", says("Moses"), "unverified", "missed: AI didn't understand"],
  ["the whale guy", "wrong", says("Jonah"), "wrong", null],
  ["the whale guy", "wrong", chat, "not_a_guess", "wrong reaction"],
  ["good morning all", "not_a_guess", chat, "not_a_guess", null],
  ["good morning all", "not_a_guess", says("Moses"), "not_a_guess", null], // chatter never reaches the AI
  ["the bus is late", "not_a_guess", chat, "not_a_guess", null],
  ["the bus is late", "not_a_guess", says("Moses"), "wrong", "wrong reaction"],
  ["noah", "wrong", chat, "win", "false win"],
  ["John 5:2", "wrong", says("Noah"), "wrong", null],
] as const;
const cupbearer = (message: string, expected: string) => ({
  ...emoji(message, expected),
  context: {
    puzzle: {
      story: "x",
      emoji: "⛓️",
      answers: ["cupbearer and baker"],
      evidence: [],
      reference: "Genesis 40",
    },
  },
});
const verseCases = [
  ["john three sixteen", "John 3:16", john(16), "John 3:16", null],
  ["john three seventeen", "John 3:16-17", john(17), "John 3:17", null],
  ["john three sixteen", "John 3:16", john(18), "John 3:18", "wrong reference"],
  ["john three sixteen", "John 3:16", "null", "not_a_guess", "missed: AI didn't understand"],
  ["john has three cars", "not_a_guess", "null", "not_a_guess", null],
  ["john has three cars", "not_a_guess", john(3), "John 3:3", "wrong reference"],
] as const;

describe("scoring", () => {
  for (const row of [riddle, emoji])
    it.each(answerCases)(`${row("x", "").game}: %s as %s`, async (message, label, aiSays, got, problem) => {
      create.mockResolvedValue(reply(aiSays));
      expect(await evaluateRow(row(message, label), ai)).toEqual({ got, problem });
    });

  it.each([
    ["Joseph", "close", "close", null],
    ["Joseph", "wrong", "close", "wrong reaction"],
    ["Moses", "close", "wrong", "wrong reaction"],
    ["the baker and the butler", "win", "win", null],
  ])("scores 👀: %s as %s", async (message, label, got, problem) => {
    create.mockResolvedValue(reply(says("someone")));
    expect(await evaluateRow(cupbearer(message, label), ai)).toEqual({ got, problem });
  });

  it.each(verseCases)("verse: %s as %s", async (message, label, aiSays, got, problem) => {
    create.mockResolvedValue(reply(aiSays));
    expect(await evaluateRow(verse(message, label), ai)).toEqual({ got, problem });
  });
});

// The runner repeats the order of checks in src/decide.ts: this fails if they drift apart
describe("matches the real game", () => {
  const seen = (r: core.Reply | null) => (r?.kind === "react" ? r.emoji : (r?.kind ?? null));
  const shown = (got: string) => (got === "win" ? "win" : got === "wrong" ? "🤔" : null);

  for (const row of [riddle, emoji])
    it.each(answerCases)(`${row("x", "").game}: %s as %s`, async (message, label, aiSays) => {
      const puzzle = { answers: ["noah"], evidence };
      if (row === riddle) {
        fakes.riddles = [{ ...puzzle, riddle: "Who built a boat?" }];
        await core.newRiddle();
      } else {
        fakes.stories = [{ ...puzzle, story: "Noah", emoji: "🚢🌧️" }];
        await core.newEmojiGame();
      }
      create.mockResolvedValue(reply(aiSays));
      const { got } = await evaluateRow(row(message, label), ai);
      expect(seen(await core.handleMessage(AMA, "Ama", message))).toBe(shown(got));
    });

  it.each([
    ["the young man who fled naked", "win", "win"],
    ["Mark 14:51 - the young man who fled naked", "win", "win"],
    ["Mark 14:51", "close", "👀"],
    ["Mark 14:10", "wrong", "🤔"],
  ])("riddle with a verse: %s as %s", async (message, label, reaction) => {
    const puzzle = {
      answers: ["The young man at the arrest of Jesus"],
      evidence: [],
      reference: "Mark 14:51-52",
      riddle: "Who am I?",
    };
    fakes.riddles = [puzzle];
    await core.newRiddle();
    const { got } = await evaluateRow({ ...riddle(message, label), context: { puzzle } } as Row, ai);
    expect(got).toBe(label);
    expect(seen(await core.handleMessage(AMA, "Ama", message))).toBe(reaction);
  });

  // The posted verse is John 3:16
  it.each(verseCases)("verse: %s as %s", async (message, _label, aiSays) => {
    create.mockResolvedValue(reply(aiSays));
    const { got } = await evaluateRow(verse(message, "John 3:16"), ai);
    const expected = got === "John 3:16" ? "win" : got === "not_a_guess" ? null : "🤔";
    expect(seen(await core.handleMessage(AMA, "Ama", message))).toBe(expected);
  });
});

const jsonl = (...rows: unknown[]) => rows.map(r => JSON.stringify(r)).join("\n") + "\n";

describe("reading labels", () => {
  it("counts the rows it can't score", () => {
    const { rows, errors, skipped } = readRows(
      jsonl(
        riddle("noah", "win"),
        riddle("noah", "TODO"),
        verse("john # ##", "John 3:16"),
        { ...riddle("noah", "win"), context: { puzzle: null } },
        verse("john 3 16", "Psalm 23:1-3")
      )
    );
    expect(rows).toHaveLength(2);
    expect(errors).toEqual([]);
    expect(skipped).toEqual({ unlabelled: 1, "digits still masked": 1, "no puzzle": 1 });
  });

  it("names the line of a mistake but not its text", () => {
    const { errors } = readRows(
      jsonl(
        verse("secret words", "Jhon 3:16"),
        verse("secret words", "John 3:16-2"),
        riddle("secret words", "Win!"),
        { id: "x", game: "riddle", message: "secret words", expected: "win" }
      ) + "{secret words"
    );
    expect(errors.map(e => e.split(":")[0])).toEqual(["Line 1", "Line 2", "Line 3", "Line 4", "Line 5"]);
    expect(errors.join()).not.toContain("secret");
  });
});

describe("command line", () => {
  let printed: string[] = [];
  const save = (...rows: Row[]) => {
    fs.mkdirSync("evals", { recursive: true });
    fs.writeFileSync("evals/candidates.jsonl", jsonl(...rows));
  };
  beforeEach(() => {
    printed = [];
    vi.spyOn(console, "log").mockImplementation(line => void printed.push(String(line)));
  });

  it("never calls the AI without --live", async () => {
    save(riddle("the whale guy", "wrong"));
    expect(await main([])).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it("stops on a bad label before any AI call", async () => {
    save(riddle("the whale guy", "wrong"), riddle("secret words", "nope"));
    await expect(main(["--live"])).rejects.toThrow("Line 2");
    expect(create).not.toHaveBeenCalled();
  });

  it("reports ids and totals without message text, and leaves the saved game alone", async () => {
    const before = fs.readFileSync("state.json", "utf8");
    const info = logger.info;
    save(riddle("the rainy boat fellow", "win"), riddle("noah", "win"));
    create.mockResolvedValue(reply(says("Noah")));
    expect(await main(["--live"])).toBe(true);
    const out = printed.join("\n");
    expect(out).toContain("riddle: 1 of 2 passed");
    expect(out).toContain("riddle-1: expected win, got unverified");
    expect(out).toContain("AI requests: 1. Estimated cost: $0.0002.");
    expect(out).not.toContain("rainy");
    expect(logger.info).toBe(info);
    expect(fs.readFileSync("state.json", "utf8")).toBe(before);
  });

  it("fails on a false win", async () => {
    save(riddle("noah", "wrong"));
    expect(await main(["--live"])).toBe(false);
  });

  it("leaves API errors out of the scores and stops after three", async () => {
    save(...Array.from({ length: 30 }, () => riddle("the bus is late", "not_a_guess")));
    create.mockRejectedValue(Object.assign(new Error("down"), { status: 500 }));
    expect(await main(["--live"])).toBe(false);
    expect(create.mock.calls.length).toBeLessThanOrEqual(6); // three, plus calls already under way
    const out = printed.join("\n");
    expect(out).toContain("Stopped early");
    expect(out).not.toContain("passed");
  });

  it("scores an unreadable AI reply as the bot would, and counts it", async () => {
    save(riddle("the whale guy", "not_a_guess"));
    create.mockResolvedValue(reply("I think it's Jonah"));
    expect(await main(["--live"])).toBe(true);
    expect(printed.join("\n")).toContain("Unreadable AI replies: 1. API errors: 0. Not scored: 0.");
  });
});
