import { afterEach, expect, it, vi } from "vitest";
import { fakes, freshGameEachTest } from "./helpers/core-setup";
import { skipJobs } from "../src/db";
import { JOBS } from "../src/jobs";
import { logger } from "../src/logger";
import { SCHEDULE } from "../src/schedule";
import { createScheduler, type Outgoing } from "../src/scheduler";
import * as state from "../src/state";

// The real jobs, playing the real game (freshGameEachTest posts 4 March's puzzle at 7 AM)
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));
freshGameEachTest();
afterEach(() => vi.restoreAllMocks());

function restart() {
  vi.spyOn(logger, "info").mockImplementation(() => {});
  const posts: string[] = [];
  const send = async (out: Outgoing) => {
    if (out) posts.push(typeof out === "string" ? out : out.text);
  };
  const scheduler = createScheduler({ jobs: JOBS, send, isConnected: async () => true });
  scheduler.prepare();
  return { posts, tick: scheduler.tick };
}

it("posts a Morning Drop missed at 7:00 when the bot is back at 7:20, once", async () => {
  skipJobs("2026-03-04", ["reveal"], 0);
  fakes.verses = [fakes.psalm];
  vi.setSystemTime(new Date(2026, 2, 5, 7, 20));
  const first = restart();
  await first.tick();
  const second = restart();
  await second.tick();
  expect(first.posts.filter(p => p.includes("Today's scripture"))).toHaveLength(1);
  expect(second.posts).toEqual([]);
  expect(state.load().today).toMatchObject({ book: "Psalms", postedAt: Date.now() });
});

it("doesn't replace a puzzle that was already posted this morning", async () => {
  skipJobs("2026-03-03", ["reveal"], 0); // ran before, but has no record of today
  const before = state.load().today;
  vi.setSystemTime(new Date(2026, 2, 4, 7, 20));
  const bot = restart();
  await bot.tick();
  expect(bot.posts).toEqual([]);
  expect(state.load().today).toEqual(before);
});

it("has a job for every slot", () => expect(Object.keys(JOBS).sort()).toEqual(Object.keys(SCHEDULE).sort()));
