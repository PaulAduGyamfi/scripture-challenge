import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readSnapshot, writeSnapshot } from "./db";
import { logger, errorKind, hashSender } from "./logger";
import { BOOKS } from "./types";

// The exact shape of the saved game. If it doesn't match, the bot refuses to start
// instead of quietly wiping everyone's scores.
const TodaySchema = z.object({
  book: z.enum(BOOKS),
  chapter: z.number(),
  verseStart: z.number(),
  verseEnd: z.number(),
  clue: z.string(),
  text: z.string(),
  acronym: z.string().optional(),
  hint: z.string().optional(),
  translation: z.string().optional(),
  postedAt: z.number(),
});

const PlayerSchema = z.object({
  name: z.string(),
  points: z.number(),
  wins: z.number(),
  fastestMin: z.number().nullable(),
  season: z.number(),
  week: z.string(),
  weekPoints: z.number(),
  // Streaks never reset with the season. Defaults let older state.json files load.
  streak: z.number().default(0),
  bestStreak: z.number().default(0),
  lastSolvedDay: z.string().nullable().default(null), // "2026-03-04", the puzzle's day
  emojiWins: z.number().default(0), // Emoji Bible wins this season
  riddleWins: z.number().default(0), // Bible Riddle wins this season
});

const WinnerSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["both", "reference", "decoded"]),
  points: z.number(),
  minutes: z.number(),
});

// The 2 PM Midday Review: a verse from an earlier morning, open until 5 PM
const ReviewSchema = z.object({
  verse: TodaySchema,
  winner: WinnerSchema.nullable(),
  closed: z.boolean(), // won, or revealed at 5 PM
});

// The 7 PM Emoji Bible game, open until 8 PM
const EmojiGameSchema = z.object({
  story: z.string(),
  answers: z.array(z.string()),
  evidence: z.array(z.string()).default([]),
  reference: z.string().optional(),
  emoji: z.string(),
  postedAt: z.number(),
  winner: WinnerSchema.omit({ type: true }).nullable(),
  closed: z.boolean(),
});

// The 10 AM Bible Riddle, open until 12 PM
const RiddleGameSchema = z.object({
  riddle: z.string(),
  answers: z.array(z.string()),
  evidence: z.array(z.string()).default([]),
  reference: z.string().optional(),
  postedAt: z.number(),
  winner: WinnerSchema.omit({ type: true }).nullable(),
  closed: z.boolean(),
});

// The 2 PM Word Search, open until 5 PM or until every word is found
const WordSearchSchema = z.object({
  theme: z.string(),
  reference: z.string().optional(),
  grid: z.array(z.string()), // one string of letters per row
  words: z.array(z.object({ word: z.string(), cells: z.array(z.tuple([z.number(), z.number()])) })),
  found: z
    .array(z.object({ word: z.string(), id: z.string(), name: z.string(), points: z.number() }))
    .default([]), // in the order they were found
  postedAt: z.number(),
  closed: z.boolean(),
});

const WrappedSchema = z.object({
  since: z.string(),
  announced: z.string().optional(),
  archive: z
    .array(
      PlayerSchema.pick({
        name: true,
        points: true,
        wins: true,
        season: true,
        fastestMin: true,
        emojiWins: true,
        riddleWins: true,
      }).extend({ id: z.string() })
    )
    .default([]),
  events: z
    .array(
      z.object({
        day: z.string(),
        game: z.enum(["daily", "review", "emoji", "riddle", "partial", "late"]),
        id: z.string().optional(), // absent for puzzle openings
        points: z.number().optional(),
        seconds: z.number().optional(),
        ref: z.string().optional(),
        book: z.string().optional(),
        decoded: z.boolean().optional(),
      })
    )
    .default([]),
});

export const StateSchema = z.object({
  today: TodaySchema.nullable(),
  winner: WinnerSchema.nullable(),
  hintsGiven: z.number(),
  revealed: z.boolean().default(false), // the 9 PM reveal went out
  lateSolvers: z.array(z.string()).default([]), // correct after the winner, in order; the first 3 got +1
  hints: z.array(z.string()).default([]), // hints posted today, for !today
  onTrack: z.array(z.string()).default([]), // got today's +1 for starting or quoting the verse
  used: z.array(z.string()),
  history: z.array(z.string()).default([]), // every morning verse in order; never reset
  review: ReviewSchema.nullable().default(null),
  reviewed: z.array(z.string()).default([]), // review verses so far; reset when all have had a turn
  emojiGame: EmojiGameSchema.nullable().default(null),
  storiesUsed: z.array(z.string()).default([]), // Emoji Bible stories so far; reset when all used
  riddle: RiddleGameSchema.nullable().default(null),
  riddlesUsed: z.array(z.string()).default([]), // riddles so far; reset when all used
  wordSearch: WordSearchSchema.nullable().default(null),
  wordSearchesUsed: z.array(z.string()).default([]), // Word Search themes so far; reset when all used
  scores: z.record(z.string(), PlayerSchema),
  wrapped: WrappedSchema.optional(), // legacy games start tracking at the first new event
});

export type State = z.infer<typeof StateSchema>;
export type Player = z.infer<typeof PlayerSchema>;
export type Review = z.infer<typeof ReviewSchema>;
export type EmojiGame = z.infer<typeof EmojiGameSchema>;
export type RiddleGame = z.infer<typeof RiddleGameSchema>;
export type WordSearch = z.infer<typeof WordSearchSchema>;

const FILE = "state.json";
const BACKUPS = "backups";
const KEEP_BACKUPS = 30;

// Where the game is saved. STORAGE_BACKEND=json is the rollback; each backend also keeps the
// other one's copy up to date, so switching only takes a restart.
function backend(): "json" | "sqlite" {
  const value = process.env.STORAGE_BACKEND?.trim() || "sqlite";
  if (value !== "json" && value !== "sqlite") {
    throw new Error('STORAGE_BACKEND must be "json" or "sqlite"');
  }
  return value;
}

export function load(): State {
  return (backend() === "sqlite" ? readSqlite() : readJson()) ?? emptyState();
}

function emptyState(): State {
  return {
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
  };
}

function readJson(): State | null {
  if (!fs.existsSync(FILE)) return null;
  const restore = `Copy the newest file from the ${BACKUPS} folder over ${FILE}.`;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    throw new Error(`${FILE} is not valid JSON. ${restore}`);
  }
  return validate(raw, FILE, restore);
}

function readSqlite(): State | null {
  const raw = readSnapshot();
  if (raw === undefined) {
    // Starting empty here would wipe everyone's scores, so make the import a deliberate step
    if (fs.existsSync(FILE)) {
      throw new Error(`SQLite has no saved game, but ${FILE} exists. Import it with: npm run db:migrate`);
    }
    return null;
  }
  const restore = `Copy the newest file from the ${BACKUPS} folder over ${FILE}, then run: npm run db:migrate`;
  return validate(raw, "The SQLite database", restore);
}

function validate(raw: unknown, source: string, restore: string): State {
  const parsed = StateSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map(({ path: keys, message }) => {
    // scores is keyed by WhatsApp ID, which must not reach the logs
    const field = keys.map((key, i) =>
      i === 1 && keys[0] === "scores" ? hashSender(String(key)) : String(key)
    );
    return `${field.join(".")}: ${message}`;
  });
  throw new Error(`${source} looks damaged (${problems.join("; ")}). ${restore}`);
}

// The chosen backend must succeed. The other one is only a copy, so its failure is logged.
export function save(s: State): void {
  if (backend() === "sqlite") {
    writeSnapshot(() => s);
    mirror("json_mirror_failed", () => writeJson(FILE, s));
  } else {
    writeJson(FILE, s);
    mirror("sqlite_mirror_failed", () => writeSnapshot(() => s));
  }
}

// Writes to a temporary file first, then swaps it in, so a crash mid-save
// can never leave a half-written file.
function writeJson(file: string, s: State): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, file);
}

function mirror(event: string, write: () => void): void {
  try {
    write();
  } catch (error) {
    try {
      logger.error({ event, error: errorKind(error) }, "Storage mirror failed");
    } catch {
      // A logging failure must not invalidate a completed save.
    }
  }
}

// Saves the game as JSON in backups/state-2026-03-04.json, keeping the newest 30 days
export function backup(now = new Date()): string | null {
  const sqlite = backend() === "sqlite";
  const s = sqlite ? readSqlite() : null;
  if (sqlite ? !s : !fs.existsSync(FILE)) return null;
  fs.mkdirSync(BACKUPS, { recursive: true });
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, "0"))
    .join("-");
  const dest = path.join(BACKUPS, `state-${day}.json`);
  if (s) writeJson(dest, s);
  else fs.copyFileSync(FILE, dest);
  const old = fs
    .readdirSync(BACKUPS)
    .filter(f => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .slice(0, -KEEP_BACKUPS);
  for (const f of old) fs.rmSync(path.join(BACKUPS, f));
  return dest;
}
