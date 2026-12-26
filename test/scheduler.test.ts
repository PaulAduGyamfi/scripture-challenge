import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimJob, failInterruptedJobs, openDb, skipJobs } from "../src/db";
import { logger } from "../src/logger";
import { SCHEDULE, type Slot } from "../src/schedule";
import { createScheduler, type Job } from "../src/scheduler";

const root = process.cwd();
const DATE = "2026-03-04"; // a Wednesday
const clock = (hour: number, minute = 0, second = 0) =>
  vi.setSystemTime(new Date(2026, 2, 4, hour, minute, second));

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-")));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
  skipJobs("2026-03-03", ["reveal"], 0); // the bot has run before
});
afterEach(() => {
  const dir = process.cwd();
  process.chdir(root);
  fs.rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const status = (slot: Slot) => {
  const db = openDb();
  try {
    return db
      .prepare("SELECT status FROM scheduled_jobs WHERE job_date = ? AND slot_type = ?")
      .pluck()
      .get(DATE, slot);
  } finally {
    db.close();
  }
};

// A bot whose jobs post their own name. start() is what a restart does, without the timers.
function bot(jobs: Partial<Record<Slot, Partial<Job>>> = {}, options = {}) {
  const sent: string[] = [];
  const all = Object.fromEntries(
    (Object.keys(SCHEDULE) as Slot[]).map(slot => [slot, { prepare: () => slot, ...jobs[slot] }])
  ) as Record<Slot, Job>;
  const send = vi.fn(async (out: unknown) => {
    sent.push(String(out));
  });
  const isConnected = vi.fn(async () => true);
  const scheduler = createScheduler({ jobs: all, send, isConnected, ...options });
  return {
    sent,
    send,
    isConnected,
    tick: scheduler.tick,
    start: async () => {
      scheduler.prepare();
      await scheduler.tick();
    },
  };
}

describe("on time", () => {
  it("posts each slot once, however often it ticks", async () => {
    const b = bot();
    clock(6, 59, 30);
    await b.tick();
    b.sent.length = 0; // the reminder and backup
    clock(7);
    await b.tick();
    clock(7, 0, 30);
    await b.tick();
    expect(b.sent).toEqual(["puzzle"]);
    expect(status("puzzle")).toBe("done");
  });

  it("closes the riddle before the noon hint", async () => {
    clock(9, 59);
    skipJobs(DATE, ["puzzleSoon", "backup", "puzzle", "riddleSoon"], 0);
    const b = bot();
    clock(12);
    await b.tick();
    expect(b.sent).toEqual(["closeRiddle", "hint"]);
  });

  it("doesn't overlap itself while a post is slow", async () => {
    let finish = () => {};
    const prepare = vi.fn(() => new Promise<string>(r => (finish = () => r("slow"))));
    const b = bot({ puzzle: { prepare } });
    skipJobs(DATE, ["backup"], 0);
    clock(7);
    const first = b.tick();
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled());
    await b.tick();
    finish();
    await first;
    expect(prepare).toHaveBeenCalledOnce();
    expect(b.sent).toEqual(["slow"]);
  });
});

describe("after a restart", () => {
  beforeEach(() => skipJobs(DATE, ["puzzleSoon", "backup"], 0));

  it("recovers a missed post once", async () => {
    clock(8, 30);
    const b = bot();
    await b.start();
    await b.tick();
    await bot().start(); // and another restart
    expect(b.sent).toEqual(["puzzle"]);
  });

  it("leaves a post alone once its window has passed", async () => {
    clock(9, 1);
    const b = bot();
    await b.start();
    expect(b.sent).toEqual([]);
  });

  it("doesn't repost what a crash cut short, and says so", async () => {
    clock(7);
    claimJob(DATE, "puzzle", Date.now()); // claimed, then the process died
    clock(7, 1);
    const b = bot();
    await b.start();
    expect(b.sent).toEqual([]);
    expect(status("puzzle")).toBe("failed");
    expect(logger.error).toHaveBeenCalledWith({ event: "scheduled_job_interrupted", slot: "puzzle" });
  });

  it("lets only one of two processes post", async () => {
    clock(7);
    const [a, b] = [bot(), bot()];
    await Promise.all([a.tick(), b.tick()]);
    expect([...a.sent, ...b.sent]).toEqual(["puzzle"]);
  });
});

it("posts nothing old the first time it ever runs, then carries on", async () => {
  fs.rmSync("data", { recursive: true });
  clock(8);
  const b = bot();
  await b.start();
  expect(b.sent).toEqual([]);
  expect(status("puzzle")).toBe("skipped");
  clock(9, 50);
  await b.tick();
  expect(b.sent).toEqual(["riddleSoon"]);
});

describe("when something goes wrong", () => {
  beforeEach(() => {
    skipJobs(DATE, ["puzzleSoon", "backup"], 0);
    clock(7);
  });

  it("waits for WhatsApp without using up the slot", async () => {
    const b = bot();
    b.isConnected.mockResolvedValueOnce(false);
    await b.tick();
    expect([b.sent, status("puzzle")]).toEqual([[], undefined]);
    await b.tick();
    expect(b.sent).toEqual(["puzzle"]);
  });

  it("tries again if the post couldn't be prepared", async () => {
    const prepare = vi.fn(async () => "puzzle").mockRejectedValueOnce(new Error("sheet down"));
    const b = bot({ puzzle: { prepare } });
    await b.tick();
    expect([b.sent, status("puzzle")]).toEqual([[], undefined]);
    await b.tick();
    expect(b.sent).toEqual(["puzzle"]);
  });

  it("never resends after a failed send, and reports it", async () => {
    const onError = vi.fn();
    const b = bot({}, { onError });
    b.send.mockRejectedValueOnce(new Error("detached Frame"));
    await b.tick();
    await b.tick();
    await bot().start();
    expect(b.send).toHaveBeenCalledOnce();
    expect(status("puzzle")).toBe("failed");
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each(["prepare", "send"])(
    "gives up on a %s that never returns, so later posts still go out",
    async stage => {
      const never = () => new Promise<never>(() => {});
      const b = bot(stage === "prepare" ? { puzzle: { prepare: never } } : {}, { timeoutMs: 20 });
      if (stage === "send") b.send.mockImplementationOnce(never);
      await b.tick();
      expect(status("puzzle")).toBe("failed");
      clock(9, 50);
      await b.tick();
      expect(b.sent).toEqual(["riddleSoon"]);
    }
  );

  it("skips a new game that was already posted since its time", async () => {
    const prepare = vi.fn(() => "puzzle");
    const b = bot({ puzzle: { prepare, lastPosted: () => Date.now() } });
    clock(7, 5);
    await b.tick();
    expect(prepare).not.toHaveBeenCalled();
    expect(status("puzzle")).toBe("skipped");
  });

  it("still posts once, on time, if the database is unavailable, but doesn't catch up", async () => {
    fs.mkdirSync("broken.db");
    vi.stubEnv("SQLITE_PATH", "broken.db");
    const b = bot();
    await b.start();
    clock(7, 0, 30);
    await b.tick();
    expect(b.sent).toEqual(["puzzle"]);
    clock(10, 5);
    await b.tick();
    expect(b.sent).toEqual(["puzzle"]);
  });
});

it("only closes jobs that were still running", () => {
  claimJob(DATE, "hint", 1);
  expect(failInterruptedJobs(2)).toEqual(["hint"]);
  expect(failInterruptedJobs(3)).toEqual([]);
});
