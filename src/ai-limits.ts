import { optionalEnv } from "./config";
import { dayKey } from "./domain/calendar";
import { logger } from "./logger";

const DEFAULT_DAILY_CALLS = 1000;

// Kept in memory only, so a restart starts the day's count again
let day = "";
let calls = 0;
let warned = false;

// MAX_DAILY_AI_CALLS in .env, read on every call. Anything but a whole number uses the default.
function dailyLimit(): number {
  const value = optionalEnv("MAX_DAILY_AI_CALLS");
  return value && /^\d+$/.test(value) ? Number(value) : DEFAULT_DAILY_CALLS;
}

// Counts one AI call and says whether it may go ahead. Essential calls count but are never refused.
export function takeAiCall({ essential = false } = {}): boolean {
  const today = dayKey(Date.now());
  if (today !== day) {
    day = today;
    calls = 0;
    warned = false;
  }
  const limit = dailyLimit();
  if (!essential && calls >= limit) {
    if (!warned) logger.warn({ event: "ai_cap", limit }, "Daily AI call limit reached");
    warned = true;
    return false;
  }
  calls++;
  return true;
}
