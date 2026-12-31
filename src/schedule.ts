// ---------- Schedule ----------
// Every scheduled post, in one place (cron format: minute hour day month weekday).
// scheduler.ts runs these (jobs.ts says what each one does); !schedule, !help and the bot's messages read their times from here.
export const SCHEDULE = {
  puzzleSoon: "50 6 * * *", // the "... in 10 minutes" reminders
  backup: "55 6 * * *",
  puzzle: "0 7 * * *",
  riddleSoon: "50 9 * * *",
  riddle: "0 10 * * *",
  closeRiddle: "0 12 * * *",
  hint: "0 12 * * *",
  wordSearchSoon: "50 13 * * *",
  wordSearch: "0 14 * * *",
  closeWordSearch: "0 17 * * *",
  closeReview: "0 17 * * *", // the Midday Review is off the schedule; this closes one an admin starts
  bookHint: "0 18 * * *",
  emojiSoon: "50 18 * * *",
  emoji: "0 19 * * *",
  closeEmoji: "0 20 * * *",
  reveal: "0 21 * * *",
  weeklyWrap: "5 20 * * 0",
  seasonFinale: "0 20 31 12 *",
} as const;
export type Slot = keyof typeof SCHEDULE;

// How many minutes late a post may still go out after a restart. A game needs time left before it
// closes, and "in 10 minutes" has to stay roughly true.
export const CATCH_UP_MIN: Record<Slot, number> = {
  puzzleSoon: 5,
  backup: 120,
  puzzle: 120,
  riddleSoon: 5,
  riddle: 90, // open for 2 hours
  closeRiddle: 120,
  hint: 120,
  wordSearchSoon: 5,
  wordSearch: 120, // open for 3 hours
  closeWordSearch: 120,
  closeReview: 120,
  bookHint: 120,
  emojiSoon: 5,
  emoji: 30, // open for 1 hour
  closeEmoji: 120,
  reveal: 120,
  weeklyWrap: 120,
  seasonFinale: 120,
};

// "0 14 * * *" -> "2 PM", "5 20 * * 0" -> "8:05 PM"
export function timeOf(cron: string): string {
  const [min = 0, hour = 0] = cron.split(" ").map(Number);
  const minutes = min ? `:${String(min).padStart(2, "0")}` : "";
  return `${hour % 12 || 12}${minutes} ${hour < 12 ? "AM" : "PM"}`;
}
export const when = (job: keyof typeof SCHEDULE) => timeOf(SCHEDULE[job]);
