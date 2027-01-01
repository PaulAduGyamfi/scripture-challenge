import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AMA, ESI, KOFI, MIN, START, fakes, freshGameEachTest, postedAt, textOf } from "./helpers/core-setup";
import * as ai from "../src/ai";
import * as core from "../src/core";
import { openDb } from "../src/db";
import { logger } from "../src/logger";
import * as state from "../src/state";

vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));
freshGameEachTest();
beforeEach(() => vi.stubEnv("AI_JUDGING", "on"));
afterEach(() => {
  vi.mocked(ai.judgeRiddleGuess).mockReset().mockResolvedValue("not_a_guess");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const john = { book: "John" as const, chapter: 3, verse: 16 };
const noah = { intent: "answer" as const, candidate: "Noah" };
const points = (id: string) => state.load().scores[id]?.points;

// A promise the test finishes by hand, standing in for a slow AI call
function slow<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>(resolve => (finish = resolve));
  return { promise, finish };
}
async function postRiddle() {
  fakes.riddles = [{ ...fakes.noah, evidence: ["built the ark", "the boat builder"] }];
  await core.newRiddle();
}

describe("a slow AI call", () => {
  it("doesn't block a fast exact winner, and still earns its late point", async () => {
    const call = slow<typeof john>();
    vi.mocked(ai.aiReadGuess).mockReturnValueOnce(call.promise as never);
    const waiting = core.handleMessage(AMA, "Ama", "john three sixteen", postedAt + MIN);
    await vi.waitFor(() => expect(ai.aiReadGuess).toHaveBeenCalled());

    const fast = await core.handleMessage(KOFI, "Kofi", "John 3:16", postedAt + MIN);
    expect(fast?.kind).toBe("win"); // Ama's call hasn't finished yet

    call.finish(john);
    expect((await waiting)?.kind).toBe("late");
    expect(state.load().winner?.id).toBe(KOFI);
    expect([points(KOFI), points(AMA)]).toEqual([11, 1]);
  });

  it("can't win a riddle that someone else won meanwhile", async () => {
    await postRiddle();
    const call = slow<typeof noah>();
    vi.mocked(ai.judgeRiddleGuess).mockReturnValueOnce(call.promise);
    const waiting = core.handleMessage(AMA, "Ama", "the boat builder");
    await vi.waitFor(() => expect(ai.judgeRiddleGuess).toHaveBeenCalled());
    expect((await core.handleMessage(KOFI, "Kofi", "Noah"))?.kind).toBe("win");
    call.finish(noah);
    expect(await waiting).toEqual({ kind: "react", emoji: "👏" });
    expect([points(KOFI), points(AMA)]).toEqual([5, undefined]);
  });

  it("can't win a riddle that was closed and revealed meanwhile", async () => {
    await postRiddle();
    const call = slow<typeof noah>();
    vi.mocked(ai.judgeRiddleGuess).mockReturnValueOnce(call.promise);
    const waiting = core.handleMessage(AMA, "Ama", "the boat builder");
    await vi.waitFor(() => expect(ai.judgeRiddleGuess).toHaveBeenCalled());
    await core.closeRiddle();
    call.finish(noah);
    expect(await waiting).toBeNull();
    expect(state.load().scores).toEqual({});
  });

  it("lets the earlier of two descriptions win, even if its AI call is slower", async () => {
    await postRiddle();
    const [first, second] = [slow<typeof noah>(), slow<typeof noah>()];
    vi.mocked(ai.judgeRiddleGuess).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const ama = core.handleMessage(AMA, "Ama", "the man who built the ark");
    const kofi = core.handleMessage(KOFI, "Kofi", "the boat builder");
    await vi.waitFor(() => expect(ai.judgeRiddleGuess).toHaveBeenCalledTimes(2)); // both at once
    second.finish(noah);
    await new Promise(r => setTimeout(r, 20));
    expect(state.load().riddle?.winner).toBeNull();
    first.finish(noah);
    expect((await ama)?.kind).toBe("win");
    expect(await kofi).toEqual({ kind: "react", emoji: "👏" });
  });

  it("ignores a reference that was read for a puzzle since replaced", async () => {
    const call = slow<typeof john>();
    vi.mocked(ai.aiReadGuess).mockReturnValueOnce(call.promise as never);
    const waiting = core.handleMessage(AMA, "Ama", "john three sixteen", postedAt + MIN);
    await vi.waitFor(() => expect(ai.aiReadGuess).toHaveBeenCalled());
    vi.setSystemTime(START.getTime() + 60 * MIN);
    await core.newPuzzle(); // the same verse again, but a different puzzle
    call.finish(john);
    expect(await waiting).toBeNull(); // not a win, and no 🤔 either
    expect(state.load()).toMatchObject({ winner: null, scores: {} });
  });

  it("doesn't hold up the next answer while the winner's cheer is written", async () => {
    const cheer = slow<string>();
    vi.mocked(ai.celebrate).mockReturnValueOnce(cheer.promise);
    const winner = core.handleMessage(AMA, "Ama", "John 3:16", postedAt + MIN);
    const next = await core.handleMessage(KOFI, "Kofi", "John 3:16", postedAt + MIN);
    expect(next?.kind).toBe("late");
    cheer.finish("Slow cheer!");
    expect(textOf(await winner)).toMatch(/^Slow cheer!\n\n🥇/);
  });
});

describe("repeated messages", () => {
  const send = (who: string, text: string, id?: string) =>
    core.handleMessage(who, "Someone", text, postedAt + MIN, id);

  it("ignores an ID that was already handled, without asking the AI again", async () => {
    await postRiddle();
    await send(AMA, "the bus is late", "ID1");
    expect(await send(AMA, "the bus is late", "ID1")).toBeNull();
    expect(ai.judgeRiddleGuess).toHaveBeenCalledOnce();
  });

  it("handles two copies arriving together only once", async () => {
    const replies = await Promise.all([send(AMA, "John 3:16", "ID1"), send(AMA, "John 3:16", "ID1")]);
    expect(replies.map(r => r?.kind)).toEqual(["win", undefined]);
    expect(points(AMA)).toBe(11);
  });

  it("remembers IDs after a restart, even once a new puzzle is out", async () => {
    await send(AMA, "John 3:16", "ID1");
    await core.newPuzzle();
    vi.resetModules();
    const restarted = await import("../src/core");
    expect(await restarted.handleMessage(AMA, "Ama", "John 3:16", postedAt + MIN, "ID1")).toBeNull();
    expect(state.load().winner).toBeNull();
  });

  it("treats messages with different IDs, or none, as separate", async () => {
    expect((await send(AMA, "John 3:16", "ID1"))?.kind).toBe("win");
    expect((await send(KOFI, "John 3:16", "ID2"))?.kind).toBe("late");
    expect((await send(ESI, "John 3:16"))?.kind).toBe("late");
  });

  it("can be tried again when handling it failed", async () => {
    vi.spyOn(state, "save").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(send(AMA, "John 3:16", "ID1")).rejects.toThrow("disk full");
    expect((await send(AMA, "John 3:16", "ID1"))?.kind).toBe("win");
  });

  it("forgets IDs after 7 days", async () => {
    await send(AMA, "hello", "OLD");
    vi.setSystemTime(START.getTime() + 8 * 24 * 60 * MIN);
    await send(AMA, "hello", "NEW");
    const db = openDb();
    expect(db.prepare("SELECT message_id FROM processed_messages").pluck().all()).toEqual(["NEW"]);
    db.close();
  });

  it("keeps the game going if the IDs can't be read", async () => {
    vi.stubEnv("STORAGE_BACKEND", "json"); // the game itself doesn't need SQLite here
    fs.mkdirSync("broken.db");
    vi.stubEnv("SQLITE_PATH", "broken.db");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    expect((await send(AMA, "John 3:16", "SECRET-ID"))?.kind).toBe("win");
    expect(JSON.stringify(warn.mock.calls)).toContain("dedupe_failed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET-ID");
  });
});

describe("chatter", () => {
  it("costs no AI call", async () => {
    await postRiddle();
    for (const text of ["amen", "haha", "good morning everyone", "😂😂", "so anyway ".repeat(20)])
      expect(await core.handleMessage(AMA, "Ama", text)).toBeNull();
    expect(ai.judgeRiddleGuess).not.toHaveBeenCalled();
  });

  it("still judges a greeting with a guess in it, and an exact answer still wins", async () => {
    await postRiddle();
    await core.handleMessage(AMA, "Ama", "Amen! The man who built the ark");
    expect(ai.judgeRiddleGuess).toHaveBeenCalledOnce();
    expect((await core.handleMessage(AMA, "Ama", "Noah 🙏"))?.kind).toBe("win");
  });
});
