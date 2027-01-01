import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import * as state from "../src/state";
import { seedState } from "./helpers/saved-state";

// The saved game lives in the current folder, so each test gets an empty folder
const home = process.cwd();
beforeEach(() => process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "state-test-"))));
afterEach(() => {
  process.chdir(home);
  vi.unstubAllEnvs();
});

const player = {
  name: "Ama",
  points: 11,
  wins: 1,
  fastestMin: 2,
  season: 2026,
  week: "2026-03-02",
  weekPoints: 11,
  streak: 2,
  bestStreak: 4,
  lastSolvedDay: "2026-03-04",
  emojiWins: 0,
  riddleWins: 0,
};

describe("state", () => {
  it("starts empty when there is no state.json", () => {
    expect(state.load()).toEqual({
      today: null,
      winner: null,
      hintsGiven: 0,
      revealed: false,
      lateSolvers: [],
      hints: [],
      onTrack: [],
      used: [],
      history: [],
      review: null,
      reviewed: [],
      emojiGame: null,
      storiesUsed: [],
      riddle: null,
      riddlesUsed: [],
      wordSearch: null,
      wordSearchesUsed: [],
      scores: {},
    });
  });

  it("saves and loads back the same data, without leaving a temp file", () => {
    const s = state.load();
    s.used.push("John 3:16");
    s.scores["111@c.us"] = { ...player };
    state.save(s);
    expect(state.load()).toEqual(s);
    expect(fs.existsSync("state.json.tmp")).toBe(false);
  });

  it("loads a state.json saved before streaks existed", () => {
    seedState({
      today: null,
      winner: null,
      hintsGiven: 0,
      used: [],
      scores: {
        "111@c.us": {
          name: "Ama",
          points: 6,
          wins: 1,
          fastestMin: 2,
          season: 2026,
          week: "2026-03-02",
          weekPoints: 6,
        },
      },
    });
    const s = state.load();
    expect(s).toMatchObject({
      revealed: false,
      lateSolvers: [],
      hints: [],
      history: [],
      review: null,
      reviewed: [],
    });
    expect(s).toMatchObject({ riddle: null, riddlesUsed: [] });
    expect(s.scores["111@c.us"]).toMatchObject({
      points: 6,
      streak: 0,
      bestStreak: 0,
      lastSolvedDay: null,
      riddleWins: 0,
    });
  });

  it("refuses to load broken JSON instead of wiping scores", () => {
    vi.stubEnv("STORAGE_BACKEND", "json");
    fs.writeFileSync("state.json", "{ not json");
    expect(() => state.load()).toThrow(/not valid JSON/);
  });

  it("refuses to load a file with the wrong shape", () => {
    seedState({ today: null, scores: "oops" });
    expect(() => state.load()).toThrow(/looks damaged/);
  });
});

describe("backup", () => {
  it("does nothing before there is a state.json", () => {
    expect(state.backup()).toBeNull();
  });

  it("copies state.json into backups/ with the date", () => {
    state.save(state.load());
    expect(state.backup(new Date(2026, 2, 4))).toBe(path.join("backups", "state-2026-03-04.json"));
    expect(fs.readFileSync("backups/state-2026-03-04.json", "utf8")).toBe(
      fs.readFileSync("state.json", "utf8")
    );
  });

  it("keeps only the newest 30 backups", () => {
    state.save(state.load());
    for (let day = 1; day <= 35; day++) state.backup(new Date(2026, 0, day));
    const files = fs.readdirSync("backups").sort();
    expect(files).toHaveLength(30);
    expect(files[0]).toBe("state-2026-01-06.json");
  });
});

it.each(["write", "rename"])("preserves the previous save when %s fails", stage => {
  vi.stubEnv("STORAGE_BACKEND", "json");
  const previous = state.load();
  previous.scores["111@c.us"] = { ...player };
  state.save(previous);
  const write = fs.writeFileSync;
  const failure =
    stage === "write"
      ? vi.spyOn(fs, "writeFileSync").mockImplementationOnce(file => {
          write(file, "{");
          throw new Error("interrupted");
        })
      : vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
          throw new Error("interrupted");
        });
  try {
    expect(() => state.save({ ...previous, scores: {} })).toThrow("interrupted");
    expect(state.load()).toEqual(previous);
    expect(fs.existsSync("state.json.tmp")).toBe(true);
  } finally {
    failure.mockRestore();
  }
  state.save(previous);
  expect(fs.existsSync("state.json.tmp")).toBe(false);
});

it("loads both games from before evidence was supported", () => {
  const common = { answers: ["Noah"], closed: false, postedAt: 1, winner: null };
  seedState({
    ...state.load(),
    riddle: { ...common, riddle: "Who?" },
    emojiGame: { ...common, story: "Flood", emoji: "🌊" },
  });
  const legacy = state.load();
  expect(legacy.riddle?.evidence).toEqual([]);
  expect(legacy.emojiGame?.evidence).toEqual([]);
});

it("loads a game saved before Wrapped without adding fictional history", () => {
  const s = state.load();
  delete s.wrapped;
  seedState(s);
  expect(state.load().wrapped).toBeUndefined();
});

it("loads a game saved before the Word Search", () => {
  const { wordSearch: _game, wordSearchesUsed: _used, ...before } = state.load();
  seedState(before);
  expect(state.load()).toMatchObject({ wordSearch: null, wordSearchesUsed: [] });
});

it("loads a Word Search saved before anyone found a word, without the found list", () => {
  seedState({
    ...state.load(),
    wordSearch: {
      theme: "Psalm 23",
      grid: ["LORD"],
      words: [
        {
          word: "LORD",
          cells: [
            [0, 0],
            [0, 1],
            [0, 2],
            [0, 3],
          ],
        },
      ],
      postedAt: 1,
      closed: false,
    },
  });
  expect(state.load().wordSearch?.found).toEqual([]);
});
