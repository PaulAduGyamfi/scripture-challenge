import { it, expect, vi } from "vitest";
vi.mock("../src/sheet", () => import("./helpers/core-setup").then(f => f.sheetMock));
vi.mock("../src/ai", () => import("./helpers/core-setup").then(f => f.aiMock));
import * as core from "../src/core";
import * as state from "../src/state";
import { AMA, KOFI, ESI, YAW, AKUA, fakes, freshGameEachTest } from "./helpers/core-setup";
freshGameEachTest();

it("keeps existing season totals after January resets without inventing monthly solves", async () => {
  await core.handleMessage(AMA, "Ama", "John 3:16", Date.now() + 42000);
  const s = state.load();
  delete s.wrapped;
  Object.assign(s.scores[AMA]!, { wins: 12, points: 87, riddleWins: 4, emojiWins: 3 });
  state.save(s);
  expect(core.personalRecap(AMA, "2026").card).toMatchObject({
    points: 87,
    wins: 12,
    extraWins: 7,
    speed: "42s",
  });
  expect(core.personalRecap(AMA, "now").card).toBeUndefined();
  vi.setSystemTime(new Date(2026, 11, 31, 7));
  await core.newPuzzle();
  await core.handleMessage(AMA, "Ama", "John 3:16", Date.now() + 60000);
  const final = core.personalRecap(AMA, "2026");
  expect(final.card?.wins).toBe(13);
  expect(final.text).toContain("Details tracked since 2026-12-31");
  expect(final.text).toContain("1 daily solve day");
  vi.setSystemTime(new Date(2027, 0, 1, 7));
  await core.newPuzzle();
  await core.handleMessage(AMA, "Ama", "John 3:16", Date.now() + 10000);
  expect(core.personalRecap(AMA, "2026")).toEqual(final);
  expect(core.personalRecap(AMA, "").card?.wins).toBe(1);
  expect(core.personalRecap(AMA, "2027").card?.wins).toBe(1);
  expect(core.groupRecap()).toContain("!wrapped 2026");
});

it("counts zero-point late solves once and reserves one announcement", async () => {
  for (const id of [AMA, KOFI, ESI, YAW, AKUA, AKUA]) await core.handleMessage(id, "Player", "John 3:16");
  const recap = core.personalRecap(AKUA, "now");
  expect(recap.text).toContain("Quiet Achiever");
  expect(recap.text).toContain("1 late solve");
  expect(recap.card?.points).toBe(0);
  vi.setSystemTime(new Date(2026, 3, 1, 20, 30));
  const both = await Promise.all([core.monthlyAnnouncement(), core.monthlyAnnouncement()]);
  expect(both.filter(Boolean)).toEqual([core.groupRecap()]);
  expect(both[0]).toContain("5 combined solve days");
  expect(both[0]).toContain("Both appear in this group");
  expect(core.commands()).toContain("posts your recap in this group");
  expect(await core.monthlyAnnouncement()).toBeNull();
});

it("matches scored points across all four games", async () => {
  await core.handleMessage(AMA, "Ama", "John 3:16");
  fakes.riddles = [fakes.noah];
  await core.newRiddle();
  await core.handleMessage(AMA, "Ama", "Noah");
  fakes.stories = [fakes.goliath];
  await core.newEmojiGame();
  await core.handleMessage(AMA, "Ama", "Goliath");
  fakes.verses = [fakes.john, ...fakes.old];
  const s = state.load();
  s.history = [...fakes.old.map(v => "Psalms " + v.chapter + ":1"), "John 3:16"];
  state.save(s);
  await core.newReview();
  await core.handleMessage(AMA, "Ama", "Psalms " + state.load().review!.verse.chapter + ":1");
  const out = core.personalRecap(AMA, "now");
  expect(out.text).toContain("All-Rounder");
  expect(out.card?.points).toBe(state.load().scores[AMA]?.points);
});
