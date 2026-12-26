import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { State } from "./state";

const dbFile = () => process.env.SQLITE_PATH?.trim() || "./data/scripture.db";

export function openDb(readonly = false): Database.Database {
  // Even loading native bindings must be inside the caller's failure boundary.
  const SQLite: typeof Database = require("better-sqlite3");
  const file = dbFile();
  if (!readonly) fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new SQLite(file, { readonly });
  try {
    if (db.pragma("journal_mode = WAL", { simple: true }) !== "wal") {
      throw new Error("WAL unavailable");
    }
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 5000");
    if (!readonly)
      db.exec(`
      CREATE TABLE IF NOT EXISTS game_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data TEXT NOT NULL CHECK (json_valid(data))
      );
      CREATE TABLE IF NOT EXISTS players (
        player_id TEXT PRIMARY KEY,
        data TEXT NOT NULL CHECK (json_valid(data))
      );
      CREATE TABLE IF NOT EXISTS processed_messages (
        message_id TEXT PRIMARY KEY, processed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scheduled_jobs (
        job_date TEXT NOT NULL,
        slot_type TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'skipped')),
        ran_at INTEGER NOT NULL,
        PRIMARY KEY (job_date, slot_type)
      );
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Acquire the writer lock before the importer reads JSON, so a concurrent
// bot save can never be overwritten by an earlier import snapshot.
export function writeSnapshot(source: () => State) {
  const db = openDb();
  try {
    db.transaction(() => {
      const { scores, ...game } = source();
      db.prepare("INSERT OR REPLACE INTO game_state (id, data) VALUES (1, ?)").run(JSON.stringify(game));
      db.exec("DELETE FROM players");
      const add = db.prepare("INSERT INTO players (player_id, data) VALUES (?, ?)");
      for (const [id, player] of Object.entries(scores)) add.run(id, JSON.stringify(player));
    }).immediate();
  } finally {
    db.close();
  }
}

// The saved game, or undefined if nothing has been saved in SQLite yet
export function readSnapshot(): unknown {
  if (!fs.existsSync(dbFile())) return undefined;
  const db = openDb(true);
  try {
    return db.transaction(() => {
      const row = db.prepare<[], { data: string }>("SELECT data FROM game_state WHERE id = 1").get();
      if (!row) return undefined;
      const players = db
        .prepare<[], { player_id: string; data: string }>(
          "SELECT player_id, data FROM players ORDER BY rowid"
        )
        .all();
      return {
        ...JSON.parse(row.data),
        scores: Object.fromEntries(players.map(p => [p.player_id, JSON.parse(p.data)])),
      };
    })();
  } finally {
    db.close();
  }
}

function withDb<T>(work: (db: Database.Database) => T): T {
  const db = openDb();
  try {
    return work(db);
  } finally {
    db.close();
  }
}

// WhatsApp message IDs that were already handled, so a repeat after a reconnect is ignored
const KEEP_MESSAGES_MS = 7 * 24 * 60 * 60_000;

export function wasProcessed(messageId: string): boolean {
  return withDb(
    db => db.prepare("SELECT 1 FROM processed_messages WHERE message_id = ?").get(messageId) !== undefined
  );
}

export function markProcessed(messageId: string, now: number): void {
  withDb(db => {
    db.prepare("INSERT OR IGNORE INTO processed_messages (message_id, processed_at) VALUES (?, ?)").run(
      messageId,
      now
    );
    db.prepare("DELETE FROM processed_messages WHERE processed_at < ?").run(now - KEEP_MESSAGES_MS);
  });
}

// Which scheduled posts ran on which day (scheduler.ts). A row means the slot is taken, whatever its status.
export function claimedJobs(date: string): Set<string> {
  return withDb(
    db =>
      new Set(
        db
          .prepare<[string], string>("SELECT slot_type FROM scheduled_jobs WHERE job_date = ?")
          .pluck()
          .all(date)
      )
  );
}

// True for exactly one caller, even with two processes: the primary key allows one row per slot and day
export function claimJob(date: string, slot: string, now: number): boolean {
  return withDb(
    db =>
      db.prepare("INSERT OR IGNORE INTO scheduled_jobs VALUES (?, ?, 'running', ?)").run(date, slot, now)
        .changes === 1
  );
}

export function finishJob(
  date: string,
  slot: string,
  status: "done" | "failed" | "skipped",
  now: number
): void {
  withDb(db =>
    db
      .prepare("UPDATE scheduled_jobs SET status = ?, ran_at = ? WHERE job_date = ? AND slot_type = ?")
      .run(status, now, date, slot)
  );
}

export function releaseJob(date: string, slot: string): void {
  withDb(db => db.prepare("DELETE FROM scheduled_jobs WHERE job_date = ? AND slot_type = ?").run(date, slot));
}

// Jobs a crash cut short. They may have been sent, so they're closed, not retried.
export function failInterruptedJobs(now: number): string[] {
  return withDb(db =>
    db
      .prepare<[number], string>(
        "UPDATE scheduled_jobs SET status = 'failed', ran_at = ? WHERE status = 'running' RETURNING slot_type"
      )
      .pluck()
      .all(now)
  );
}

export function hasJobs(): boolean {
  return withDb(db => db.prepare("SELECT 1 FROM scheduled_jobs LIMIT 1").get() !== undefined);
}

export function skipJobs(date: string, slots: string[], now: number): void {
  withDb(db => {
    const add = db.prepare("INSERT OR IGNORE INTO scheduled_jobs VALUES (?, ?, 'skipped', ?)");
    db.transaction(() => slots.forEach(slot => add.run(date, slot, now)))();
  });
}
