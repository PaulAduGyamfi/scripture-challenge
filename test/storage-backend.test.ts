import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, readSnapshot } from "../src/db";
import { logger } from "../src/logger";
import { backup, load, save, type Player, type State } from "../src/state";
import { seedState } from "./helpers/saved-state";

const root = process.cwd();
const use = (backend: string) => vi.stubEnv("STORAGE_BACKEND", backend);
const readFile = () => JSON.parse(fs.readFileSync("state.json", "utf8"));

const player = (name: string): Player => ({
  name,
  points: 5,
  wins: 1,
  fastestMin: null,
  season: 2026,
  week: "2026-03-02",
  weekPoints: 5,
  streak: 3,
  bestStreak: 3,
  lastSolvedDay: "2026-03-04",
  emojiWins: 0,
  riddleWins: 0,
});
const game = (hintsGiven = 0): State => ({
  ...load(),
  hintsGiven,
  scores: { "9@c.us": player("Kofi"), "1@c.us": player("Ama"), "5@c.us": player("Esi") },
});

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "storage-")));
  use("sqlite");
});
afterEach(() => {
  const dir = process.cwd();
  process.chdir(root);
  if (dir !== root) fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("uses SQLite by default, even when state.json says something else", () => {
  use("");
  const s = game(1);
  save(s);
  fs.writeFileSync("state.json", JSON.stringify({ ...s, hintsGiven: 9 }));
  expect(load()).toEqual(s);
});

it("refuses an unknown backend", () => {
  use("postgres");
  expect(() => load()).toThrow(/STORAGE_BACKEND/);
});

it.each(["no database", "an empty database"])("refuses to start fresh over state.json with %s", kind => {
  fs.writeFileSync("state.json", JSON.stringify(game()));
  if (kind === "an empty database") openDb().close();
  expect(() => load()).toThrow(/npm run db:migrate/);
  expect(() => backup()).toThrow(/npm run db:migrate/);
});

it("doesn't put WhatsApp IDs in the damaged-data error", () => {
  seedState({ ...game(), scores: { "233555@c.us": { name: "Ama" } } });
  expect(() => load()).toThrow(/looks damaged \(scores\.\w{10}\.points/);
  expect(() => load()).not.toThrow(/233555/);
});

it("keeps both stores unchanged when the SQLite save fails", () => {
  const s = game(1);
  save(s);
  const db = openDb();
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON players BEGIN SELECT RAISE(ABORT,'no'); END");
  db.close();
  expect(() => save({ ...s, hintsGiven: 2 })).toThrow();
  expect(load()).toEqual(s);
  expect(readFile()).toEqual(s);
});

it("keeps the save when only the JSON copy fails", () => {
  const log = vi.spyOn(logger, "error");
  fs.mkdirSync("state.json.tmp");
  const s = game(1);
  save(s);
  expect(load()).toEqual(s);
  expect(log.mock.calls[0]?.[0]).toMatchObject({ event: "json_mirror_failed" });
});

it("switches to JSON and back without losing progress", () => {
  save(game(1));
  use("json");
  expect(load().hintsGiven).toBe(1);
  save({ ...load(), hintsGiven: 2 });
  use("sqlite");
  expect(load()).toEqual(game(2));
});

it("keeps tied players in the order they were saved", () => {
  save(game());
  expect(Object.values(load().scores).map(p => p.name)).toEqual(["Kofi", "Ama", "Esi"]);
});

it("exports a JSON snapshot from SQLite that the JSON backend can load", () => {
  const s = game(4);
  save(s);
  fs.writeFileSync("state.json", "{ stale or broken");
  const run = spawnSync(
    process.execPath,
    [require.resolve("tsx/cli"), path.join(root, "scripts/export-state.ts")],
    { encoding: "utf8" }
  );
  const file = run.stdout.match(/^EXPORT_OK (backups\/state-\d{4}-\d\d-\d\d\.json)$/m)?.[1] ?? "";
  expect(run.status).toBe(0);
  expect(fs.readdirSync("backups")).toEqual([path.basename(file)]); // no temp file left
  fs.copyFileSync(file, "state.json");
  use("json");
  expect(load()).toEqual(s);
  expect(readSnapshot()).toEqual(s);
});
