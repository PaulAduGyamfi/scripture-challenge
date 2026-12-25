import { it, expect } from "vitest";
import { StateSchema } from "../src/state";
import { previous, report } from "../src/domain/wrapped";
import { groupWrapped, personalWrapped } from "../src/wrapped";
import { readFileSync } from "node:fs";
const fixture = JSON.parse(readFileSync("test/__snapshots__/day.characterization/state-final.json", "utf8"));
it("compares full months and distinguishes untracked days from missed days", () => {
  const s = StateSchema.parse(fixture);
  const id = Object.keys(s.scores)[0]!;
  s.wrapped = {
    since: "2026-01-01",
    archive: [],
    events: [
      { day: "2026-03-07", game: "daily" },
      { day: "2026-03-08", game: "daily" },
      { day: "2026-02-28", id, game: "daily", points: 2 },
      { day: "2026-03-07", id, game: "daily", points: 8, book: "John", ref: "John 3:16" },
      { day: "2026-03-08", id, game: "late", points: 1 },
      { day: "2026-03-09", id, game: "partial", points: 1 },
      { day: "2026-03-09", game: "daily" },
      { day: "2026-03-11", id: "other", game: "riddle", points: 11 },
    ],
  };
  const out = personalWrapped(s, id, "2026-03");
  expect(out.text).toContain("🟩⬜▫️");
  expect(out.text).toContain("Daily · 2/3 (67%)");
  expect(out.text).toContain("2 → 10 pts");
  expect(out.card?.rank).toBe("#2 of 2");
  expect(groupWrapped(s, "2026-03")).toContain("+8 pts");
  expect(report(s, "2026-03").rows[1]?.best).toBe(2);
  s.wrapped.since = "2026-02-14";
  expect(personalWrapped(s, id, "2026-03").text).not.toContain("Last month");
  expect(previous("2027-01")).toBe("2026-12");
});
