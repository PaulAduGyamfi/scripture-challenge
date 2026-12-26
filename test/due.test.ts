import { describe, expect, it } from "vitest";
import { dueSlot, slotTime } from "../src/domain/due";
import { CATCH_UP_MIN, SCHEDULE, type Slot } from "../src/schedule";

const slots = Object.keys(SCHEDULE) as Slot[];
const daily = slots.filter(s => !["weeklyWrap", "monthlyWrapped", "seasonFinale"].includes(s));
const at = (month: number, day: number, hour = 23, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute).getTime();
const runsOn = (month: number, day: number) =>
  slots.filter(s => slotTime(SCHEDULE[s], at(month, day)) !== null && !daily.includes(s));

describe("slotTime", () => {
  it("understands every entry, and gives the daily ones a time each day", () => {
    for (const slot of daily) {
      const [minute, hour] = SCHEDULE[slot].split(" ").map(Number);
      expect(slotTime(SCHEDULE[slot], at(3, 4))).toBe(at(3, 4, hour, minute));
    }
  });

  it("runs the special ones only on their days", () => {
    expect(runsOn(3, 4)).toEqual([]); // a Wednesday
    expect(runsOn(3, 8)).toEqual(["weeklyWrap"]); // a Sunday
    expect(runsOn(4, 1)).toEqual(["monthlyWrapped"]);
    expect(runsOn(11, 1)).toEqual(["weeklyWrap", "monthlyWrapped"]); // a Sunday the 1st
    expect(runsOn(12, 31)).toEqual(["seasonFinale"]);
  });

  it.each(["*/5 * * * *", "0 7 * * 1-5", "0 7 * *", "* 7 * * *", ""])("refuses %j", cron =>
    expect(() => slotTime(cron, at(3, 4))).toThrow(/Unsupported/)
  );
});

describe("dueSlot", () => {
  it.each([
    [6, 59, false],
    [7, 0, true],
    [8, 59, true],
    [9, 0, false],
  ])("a 7:00 post with 2 hours to catch up, at %i:%i", (hour, minute, due) =>
    expect(dueSlot("0 7 * * *", at(3, 4, hour, minute), 120) !== null).toBe(due)
  );

  it("never opens a game at or after its closing time", () => {
    for (const [open, close] of [
      ["riddle", "closeRiddle"],
      ["review", "closeReview"],
      ["emoji", "closeEmoji"],
    ] as const) {
      const opens = slotTime(SCHEDULE[open], at(3, 4))!;
      expect(opens + CATCH_UP_MIN[open] * 60_000).toBeLessThan(slotTime(SCHEDULE[close], at(3, 4))!);
    }
  });

  it("never catches up for more than 2 hours, or past midnight", () => {
    for (const slot of slots) {
      expect(CATCH_UP_MIN[slot]).toBeLessThanOrEqual(120);
      const [minute = 0, hour = 0] = SCHEDULE[slot].split(" ").map(Number);
      expect(hour * 60 + minute + CATCH_UP_MIN[slot]).toBeLessThan(24 * 60);
    }
  });
});
