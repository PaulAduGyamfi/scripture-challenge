// The !ask switch and its limits, counted in memory: a restart starts them again.
// Kept apart from MAX_DAILY_AI_CALLS, so questions can't use up the calls the games need.
import { loadBsb } from "./bsb";
import { optionalEnv } from "./config";
import { dayKey } from "./domain/calendar";
import { logger } from "./logger";

export const QUESTIONS_PER_HOUR = 5;
const HOUR = 60 * 60_000;
const DEFAULT_DAILY_CALLS = 150;

// QA_ENABLED=true in .env turns !ask on, if the bundled Bible loads. Read on every message.
export function qaEnabled(): boolean {
  return optionalEnv("QA_ENABLED")?.toLowerCase() === "true" && loadBsb() !== null;
}

let day = "";
let calls = 0;
const asked = new Map<string, number[]>(); // sender -> when they asked, this past hour
const toldOff = new Set<string>(); // senders already told they've hit the hourly limit

function dailyLimit(): number {
  const value = optionalEnv("MAX_DAILY_QA_CALLS");
  return value && /^\d+$/.test(value) ? Number(value) : DEFAULT_DAILY_CALLS;
}

function newDay(now: number): boolean {
  const today = dayKey(now);
  if (today === day) return false;
  day = today;
  calls = 0;
  return true;
}

// "ok", or "limited" the first time someone goes over 5 an hour, then "quiet" until the hour frees up
export function allowAsker(senderId: string, now = Date.now()): "ok" | "limited" | "quiet" {
  const recent = (asked.get(senderId) ?? []).filter(t => now - t < HOUR);
  if (recent.length >= QUESTIONS_PER_HOUR) {
    asked.set(senderId, recent);
    if (toldOff.has(senderId)) return "quiet";
    toldOff.add(senderId);
    return "limited";
  }
  toldOff.delete(senderId);
  asked.set(senderId, [...recent, now]);
  return "ok";
}

// AI calls left for questions today
export function qaCallsLeft(now = Date.now()): number {
  newDay(now);
  return Math.max(0, dailyLimit() - calls);
}

// Counts one AI call for a question and says whether it may go ahead
export function takeQaCall(now = Date.now()): boolean {
  newDay(now);
  if (calls >= dailyLimit()) {
    logger.warn({ event: "qa_cap", limit: dailyLimit() }, "Daily !ask limit reached");
    return false;
  }
  calls++;
  return true;
}

// True the first time today that the daily limit turns someone away, so the group hears it once
let toldGroup = "";
export function firstTurnedAwayToday(now = Date.now()): boolean {
  if (toldGroup === dayKey(now)) return false;
  toldGroup = dayKey(now);
  return true;
}

// For tests
export function resetQaLimits(): void {
  day = "";
  calls = 0;
  toldGroup = "";
  asked.clear();
  toldOff.clear();
}
