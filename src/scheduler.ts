// Runs the scheduled posts. Every 30 seconds it looks for slots that are due and not yet claimed in the
// scheduled_jobs table, so a post missed during a restart goes out as soon as the bot is back.
//
// A slot is claimed before anything is sent, and never sent again once sending has started. WhatsApp
// can't say whether a failed send arrived, so a rare missed post is chosen over a double one (ADR 0007).
import { claimJob, claimedJobs, failInterruptedJobs, finishJob, hasJobs, releaseJob, skipJobs } from "./db";
import { dayKey } from "./domain/calendar";
import { dueSlot, slotTime } from "./domain/due";
import type { Post } from "./format";
import { errorKind, logger } from "./logger";
import { CATCH_UP_MIN, SCHEDULE, type Slot } from "./schedule";

export type Outgoing = string | Post | null;
export interface Job {
  prepare: () => Outgoing | Promise<Outgoing>; // plays the game's part and returns what to post
  lastPosted?: () => number | undefined; // for a new game: when the saved one was posted
  heartbeat?: "morning" | "riddle" | "wordsearch" | "emoji";
}
export interface Options {
  jobs: Record<Slot, Job>;
  isConnected: () => Promise<boolean>;
  send: (out: Outgoing, heartbeat?: Job["heartbeat"]) => Promise<void>;
  onError?: (error: unknown) => void;
  timeoutMs?: number;
}

const TICK_MS = 30_000;
const WITHOUT_DB_MIN = 1; // with no record of what ran before a restart, don't catch up

class TimedOut extends Error {}

// So one call that never returns can't stop every later post
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut()), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createScheduler({ jobs, isConnected, send, onError, timeoutMs = 3 * 60_000 }: Options) {
  const slots = Object.keys(SCHEDULE) as Slot[];
  const ranHere = new Set<string>(); // what this process claimed, in case the database fails
  const key = (date: string, slot: Slot) => `${date} ${slot}`;
  let ticking = false;

  // The posts still go out if the database is unavailable
  function fromDb<T>(work: () => T): T | undefined {
    try {
      return work();
    } catch (error) {
      logger.error({ event: "scheduler_db_failed", error: errorKind(error) });
      return undefined;
    }
  }

  function due(now: number) {
    const date = dayKey(now);
    const claimed = fromDb(() => claimedJobs(date));
    return slots
      .flatMap(slot => {
        const window = claimed ? CATCH_UP_MIN[slot] : WITHOUT_DB_MIN;
        const at = dueSlot(SCHEDULE[slot], now, window);
        return at === null || claimed?.has(slot) || ranHere.has(key(date, slot)) ? [] : [{ slot, at, date }];
      })
      .sort((a, b) => a.at - b.at); // the same minute keeps SCHEDULE's order
  }

  async function run({ slot, at, date }: { slot: Slot; at: number; date: string }): Promise<void> {
    const claimed =
      fromDb(() => claimJob(date, slot, Date.now())) ?? Date.now() < at + WITHOUT_DB_MIN * 60_000;
    if (!claimed) return; // another process got it first
    ranHere.add(key(date, slot));
    const finish = (status: "done" | "failed" | "skipped") => {
      fromDb(() => finishJob(date, slot, status, Date.now()));
      logger.info({ event: "scheduled_job", slot, status, lateMs: Date.now() - at });
    };

    const job = jobs[slot];
    let out: Outgoing;
    try {
      if ((job.lastPosted?.() ?? 0) >= at) return finish("skipped"); // already posted, e.g. by !new
      out = await within(timeoutMs, (async () => job.prepare())());
    } catch (error) {
      logger.error({ event: "scheduled_job_not_ready", slot, error: errorKind(error) });
      // Nothing was sent, so try again at the next tick. After a timeout it may still be running, so don't.
      if (error instanceof TimedOut) return finish("failed");
      // Free the slot here only once the database has: otherwise it stays claimed in both
      if (fromDb(() => (releaseJob(date, slot), true))) ranHere.delete(key(date, slot));
      return;
    }
    try {
      await within(timeoutMs, send(out, job.heartbeat));
      finish("done");
    } catch (error) {
      logger.error({ event: "scheduled_job_not_sent", slot, error: errorKind(error) });
      finish("failed");
      onError?.(error);
    }
  }

  async function tick(): Promise<void> {
    if (ticking) return; // the last one is still working
    ticking = true;
    try {
      for (const next of due(Date.now())) {
        // Unclaimed until WhatsApp is back, so the slot isn't used up by a send that can't work
        if (!(await isConnected())) {
          logger.warn({ event: "scheduler_waiting", slot: next.slot });
          return;
        }
        await run(next);
      }
    } catch (error) {
      logger.error({ event: "scheduler_failed", error: errorKind(error) });
    } finally {
      ticking = false;
    }
  }

  // Tidies up after the last run. Call once, before the first tick.
  function prepare(now = Date.now()): void {
    const interrupted = fromDb(() => failInterruptedJobs(now)) ?? [];
    for (const slot of interrupted) logger.error({ event: "scheduled_job_interrupted", slot });
    // The first start ever: earlier posts today were sent before this table existed
    if (fromDb(hasJobs) === false) {
      const earlier = slots.filter(slot => (slotTime(SCHEDULE[slot], now) ?? Infinity) <= now);
      fromDb(() => skipJobs(dayKey(now), earlier, now));
    }
  }

  // Ticks at once, then on every :00 and :30
  function start(): void {
    prepare();
    const next = () =>
      setTimeout(
        () => {
          void tick();
          next();
        },
        TICK_MS - (Date.now() % TICK_MS)
      );
    void tick();
    next();
  }

  return { start, prepare, tick };
}
