import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, readSnapshot } from "../src/db";
import { logger } from "../src/logger";
import { load, save, type State } from "../src/state";

const root = process.cwd();
const id = "123456@c.us";
function fixture(): State {
  const verse = {
    book: "John" as const,
    chapter: 3,
    verseStart: 16,
    verseEnd: 17,
    clue: "clue",
    text: "verse",
    postedAt: 10,
    translation: "KJV",
    hint: "hint",
    acronym: "FG",
  };
  const win = { id, name: "Ama", points: 5, minutes: 1 };
  const winner = { ...win, type: "both" as const };
  const game = {
    evidence: ["approved description"],
    postedAt: 11,
    winner: win,
    closed: true,
    reference: "John 3",
    answers: ["one", "two"],
  };
  return {
    ...load(),
    today: verse,
    winner,
    hintsGiven: 2,
    hints: ["a", "b"],
    revealed: true,
    lateSolvers: ["other"],
    onTrack: [id],
    used: ["a"],
    history: ["a", "b", "a"],
    reviewed: ["b"],
    storiesUsed: ["c"],
    riddlesUsed: ["d"],
    review: { verse, winner, closed: true },
    emojiGame: { ...game, story: "story", emoji: "🐟" },
    riddle: { ...game, riddle: "question" },
    scores: {
      [id]: {
        name: "Ama",
        points: 23,
        wins: 4,
        fastestMin: null,
        season: 2026,
        week: "w",
        weekPoints: 3,
        streak: 2,
        bestStreak: 5,
        lastSolvedDay: "day",
        emojiWins: 1,
        riddleWins: 2,
      },
    },
  };
}

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "mirror-")));
  vi.stubEnv("SQLITE_PATH", "");
  vi.stubEnv("STORAGE_BACKEND", "json"); // SQLite as the mirror; see storage-backend.test.ts for the reverse
});
afterEach(() => {
  const dir = process.cwd();
  process.chdir(root);
  if (dir !== root) fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function run(script: string) {
  return spawnSync(
    process.execPath,
    [require.resolve("tsx/cli"), path.join(root, "scripts", script + ".ts")],
    { encoding: "utf8" }
  );
}
const migrate = () => run("migrate-json-to-sqlite");
const parity = () => run("check-parity");

it("imports twice without duplicating scores or deleting message IDs", () => {
  vi.stubEnv("SQLITE_PATH", "custom/test.db");
  const s = fixture();
  fs.writeFileSync("state.json", JSON.stringify(s));
  expect(migrate().status).toBe(0);
  expect(fs.existsSync("custom/test.db")).toBe(true);
  const db = openDb();
  expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
  expect(db.pragma("synchronous", { simple: true })).toBe(1);
  expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
  db.exec("INSERT INTO processed_messages VALUES ('m',1)");
  expect(migrate().status).toBe(0);
  expect(db.prepare("SELECT * FROM processed_messages").all()).toHaveLength(1);
  db.close();
  expect(readSnapshot()).toStrictEqual(s);
  expect(parity()).toMatchObject({ status: 0, stdout: "PARITY_OK\n" });
});

it("normalizes legacy input and refuses missing or damaged JSON", () => {
  fs.writeFileSync(
    "state.json",
    JSON.stringify({ today: null, winner: null, hintsGiven: 0, used: [], scores: {} })
  );
  const expected = load();
  expect(migrate().status).toBe(0);
  fs.unlinkSync("state.json");
  expect(migrate().status).toBe(1);
  fs.writeFileSync("state.json", "{}");
  expect(migrate().status).toBe(1);
  expect(readSnapshot()).toEqual(expected);
});

it("keeps JSON authoritative and reports every drift without leaking player data", () => {
  const s = fixture();
  save(s);
  expect(readSnapshot()).toStrictEqual(s);
  s.scores[id]!.points++;
  s.history[1] = "private";
  s.review!.closed = false;
  fs.writeFileSync("state.json", JSON.stringify(s));
  expect(load()).toEqual(s);
  const result = parity();
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/scores\.\w+\.points: JSON=24 SQLite=23/);
  expect(result.stderr).toContain("history[1]");
  expect(result.stderr).toContain("review.closed");
  expect(result.stderr).not.toMatch(/123456@c.us|private/);
  save({ ...s, scores: {} });
  expect(readSnapshot()).toEqual({ ...s, scores: {} });
});

it("rolls back SQLite after a partial failure while JSON advances", () => {
  const s = fixture();
  save(s);
  const db = openDb();
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON players BEGIN SELECT RAISE(ABORT,'private'); END");
  db.close();
  const log = vi.spyOn(logger, "error");
  const next = { ...s, hintsGiven: 8 };
  save(next);
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  expect(load()).toEqual(next);
  expect(readSnapshot()).toEqual(s);
});

it("survives database initialization and logging failures", () => {
  vi.stubEnv("SQLITE_PATH", "blocked/db");
  fs.writeFileSync("blocked", "file");
  vi.spyOn(logger, "error").mockImplementation(() => {
    throw new Error("log failed");
  });
  const s = fixture();
  save(s);
  expect(load()).toEqual(s);
});

it("never advances SQLite if JSON fails", () => {
  const s = fixture();
  save(s);
  fs.mkdirSync("state.json.tmp");
  expect(() => save({ ...s, hintsGiven: 7 })).toThrow();
  expect(readSnapshot()).toEqual(s);
});
