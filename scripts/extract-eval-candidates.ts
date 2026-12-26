// Drafts evals/candidates.jsonl from the bot's local Pino logs, for labelling by hand.
// Usage: npm run eval:extract -- [--days 5] [--backups backups] [--ignored 50] [--force] [log files]
// Player names typed inside a message can't be detected reliably: skim the output before sharing it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { config } from "dotenv";
import { z } from "zod";
import { dayKey } from "../src/domain/calendar";

const OUT = path.join("evals", "candidates.jsonl");
const DAY_MS = 86_400_000;
const SNIPPET_LIMIT = 120; // where src/logger.ts cuts a snippet

const GAMES = { aiReadGuess: "verse", judgeRiddleGuess: "riddle", judgeStoryGuess: "emoji" } as const;
const FN_FOR_PATH = {
  ai_ref: "aiReadGuess",
  ai_riddle: "judgeRiddleGuess",
  ai_emoji: "judgeStoryGuess",
} as const;

const AiEvent = z.object({
  event: z.literal("ai_function"),
  messageRef: z.string().optional(),
  time: z.number(),
  fn: z.enum(["aiReadGuess", "judgeRiddleGuess", "judgeStoryGuess"]),
  outcome: z.string(),
});
const MessageEvent = z.object({
  event: z.literal("message"),
  messageRef: z.string().optional(),
  time: z.number(),
  latencyMs: z.number(),
  path: z.string(),
  verdict: z.string(),
  verification: z.string().optional(),
  snippet: z.string().optional(),
});
const LogEvent = z.discriminatedUnion("event", [AiEvent, MessageEvent]);
type LogEvent = z.infer<typeof LogEvent>;
type AiEvent = z.infer<typeof AiEvent>;
type MessageEvent = z.infer<typeof MessageEvent>;

// Only puzzle fields are listed, so Zod drops scores, winners, names and IDs from a backup
const Verse = z.object({
  book: z.string(),
  chapter: z.number(),
  verseStart: z.number(),
  verseEnd: z.number(),
  clue: z.string(),
  text: z.string(),
  postedAt: z.number(),
});
const Answers = {
  answers: z.array(z.string()),
  evidence: z.array(z.string()).default([]),
  reference: z.string().optional(),
  postedAt: z.number(),
};
const Backup = z.object({
  today: Verse.nullish(),
  review: z.object({ verse: Verse }).nullish(),
  riddle: z.object({ riddle: z.string(), ...Answers }).nullish(),
  emojiGame: z.object({ story: z.string(), emoji: z.string(), ...Answers }).nullish(),
});
export type Backup = z.infer<typeof Backup>;

export interface Candidate {
  id: string;
  game: "verse" | "riddle" | "emoji";
  context: {
    day: string;
    function: keyof typeof GAMES;
    final_verdict: string;
    digits_masked: boolean;
    maybe_truncated: boolean;
    puzzle: Record<string, unknown> | null;
  };
  message: string;
  prod_verdict: string;
  expected: "TODO";
}

// Removes contact details. The logger already masks digits as #, so # counts as a digit here.
export function scrub(text: string): string {
  return text
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "[link]")
    .replace(/\S*@\S*/g, "[contact]") // emails, WhatsApp IDs and mentions, even when cut short
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|me|co|gh|uk|app|ly)\b(?:\/\S*)?/gi, "[link]")
    .replace(/[+(]*[\p{N}#](?:[\s().\p{Pd}]*[\p{N}#])*/gu, run =>
      (run.match(/[\p{N}#]/gu) ?? []).length >= 7 ? "[phone]" : run
    )
    .replace(/[\p{Cc}\p{Cf}]/gu, char => (char === "\u200d" ? char : " ")) // \u200d joins emoji
    .replace(/\s+/g, " ")
    .trim();
}

// PM2's --time option puts a timestamp before the JSON; other console lines aren't JSON at all
export function parseLog(text: string): LogEvent[] {
  return text.split(/\r?\n/).flatMap(line => {
    const start = line.indexOf("{");
    if (start < 0) return [];
    try {
      const parsed = LogEvent.safeParse(JSON.parse(line.slice(start)));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

export function parseBackup(text: string): Backup | null {
  try {
    return Backup.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

function scrubAll<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, v) => (typeof v === "string" ? scrub(v) : v));
}

// The puzzle of that day that was already posted when the message was handled
function latest<T extends { postedAt: number }>(puzzles: (T | null | undefined)[], at: number) {
  return puzzles
    .filter(p => p != null)
    .filter(p => p.postedAt <= at && dayKey(p.postedAt) === dayKey(at))
    .sort((a, b) => b.postedAt - a.postedAt)[0];
}

function verseContext(v: z.infer<typeof Verse> | undefined) {
  if (!v) return null;
  const end = v.verseEnd === v.verseStart ? "" : `-${v.verseEnd}`;
  return { reference: `${v.book} ${v.chapter}:${v.verseStart}${end}`, clue: v.clue, text: v.text };
}

function puzzleFor(game: Candidate["game"], backups: Backup[], at: number): Record<string, unknown> | null {
  if (game === "verse") {
    // aiReadGuess serves both verse games, and the log doesn't say which one the player meant
    const today = verseContext(
      latest(
        backups.map(b => b.today),
        at
      )
    );
    const review = verseContext(
      latest(
        backups.map(b => b.review?.verse),
        at
      )
    );
    return today || review ? { today, review } : null;
  }
  const found = latest<{ postedAt: number }>(
    backups.map(b => (game === "riddle" ? b.riddle : b.emojiGame)),
    at
  );
  if (!found) return null;
  const { postedAt: _postedAt, ...puzzle } = found;
  return puzzle;
}

function verdictOf(ai: AiEvent, message: MessageEvent, isLast: boolean): string {
  if (ai.outcome === "error") return "error";
  if (ai.fn === "aiReadGuess") return ai.outcome === "success" ? "read_as_reference" : ai.outcome;
  if (isLast) return message.verification ?? ai.outcome;
  // The game only goes on to a second judge when the first one's answer was wrong or no answer
  return ai.outcome === "answer" ? "wrong" : ai.outcome;
}

// AI events belong to the message with the same messageRef. Older logs have none: there the game
// handled one message at a time, so the events logged just before a message are its own.
// Returns null when they don't fit the message's path, rather than guessing.
function pair(message: MessageEvent, pending: AiEvent[]): AiEvent[] | null {
  const expected = FN_FOR_PATH[message.path as keyof typeof FN_FOR_PATH];
  const started = message.time - message.latencyMs;
  const events = pending.filter(e => e.time >= started);
  const unique = new Set(events.map(e => e.fn)).size === events.length;
  return expected && unique && events.at(-1)?.fn === expected ? events : null;
}

export function extract(
  events: LogEvent[],
  { since = 0, backups = [], ignored = 50 }: { since?: number; backups?: Backup[]; ignored?: number } = {}
) {
  const found = new Map<string, Candidate>();
  let unpaired = 0;
  let pending: AiEvent[] = []; // without a messageRef
  const byRef = new Map<string, AiEvent[]>();
  for (const event of [...events].sort((a, b) => a.time - b.time)) {
    if (event.event === "ai_function") {
      const ref = event.messageRef;
      if (ref) byRef.set(ref, [...(byRef.get(ref) ?? []), event]);
      else pending.push(event);
      continue;
    }
    const before = event.messageRef ? (byRef.get(event.messageRef) ?? []) : pending;
    if (event.messageRef) byRef.delete(event.messageRef);
    else pending = [];
    if (event.time < since || event.snippet === undefined) continue;
    const calls = pair(event, before);
    if (!calls) {
      unpaired++;
      continue;
    }
    const message = scrub(event.snippet);
    if (!message) continue;
    const at = event.time - event.latencyMs;
    for (const [i, ai] of calls.entries()) {
      if (ai.outcome === "disabled" || ai.outcome === "capped") continue; // the AI never saw it
      const game = GAMES[ai.fn];
      const day = dayKey(at);
      const puzzle = scrubAll(puzzleFor(game, backups, at));
      const key = JSON.stringify([game, day, message.toLowerCase()]);
      const id = `${game}-${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
      if (found.has(id)) continue;
      found.set(id, {
        id,
        game,
        context: {
          day,
          function: ai.fn,
          final_verdict: event.verdict,
          digits_masked: event.snippet.includes("#"),
          // An ID is masked after the cut, so it can hide that the snippet was full
          maybe_truncated: event.snippet.length >= SNIPPET_LIMIT || event.snippet.includes("[id]"),
          puzzle,
        },
        message,
        prod_verdict: verdictOf(ai, event, i === calls.length - 1),
        expected: "TODO",
      });
    }
  }

  // Ordinary chat would swamp the real guesses, so keep a repeatable sample of it (ids are hashes)
  const all = [...found.values()];
  const isChat = (c: Candidate) => c.prod_verdict === "not_a_guess" && c.context.final_verdict === "ignored";
  const chat = all.filter(isChat).sort((a, b) => (a.id.slice(-12) < b.id.slice(-12) ? -1 : 1));
  const kept = new Set(chat.slice(0, ignored));
  return {
    candidates: all.filter(c => !isChat(c) || kept.has(c)),
    unpaired,
    ignoredLeftOut: chat.length - kept.size,
  };
}

function defaultLogs(): string[] {
  const dir = path.join(os.homedir(), ".pm2", "logs");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(f => /^scripture-bot-out.*\.log(?:\.gz)?$/.test(f))
    .map(f => path.join(dir, f));
}

function readLog(file: string): string {
  const data = fs.readFileSync(file);
  return (file.endsWith(".gz") ? gunzipSync(data) : data).toString("utf8");
}

export function main(args: string[]): void {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      days: { type: "string", default: "5" },
      backups: { type: "string" },
      ignored: { type: "string", default: "50" },
      force: { type: "boolean", default: false },
    },
  });
  const days = Number(values.days);
  const ignored = Number(values.ignored);
  if (!(days > 0)) throw new Error("--days must be a number above 0");
  if (!Number.isInteger(ignored) || ignored < 0) throw new Error("--ignored must be 0 or more");
  if (fs.existsSync(OUT) && !values.force)
    throw new Error(
      `${OUT} already exists and may hold your labels. Move it, or pass --force to replace it.`
    );

  const logs = [...new Set((positionals.length ? positionals : defaultLogs()).map(f => path.resolve(f)))];
  if (logs.length === 0) throw new Error("No PM2 logs found. Pass the log files as arguments.");
  const events = logs.flatMap(file => parseLog(readLog(file)));

  const dir = values.backups;
  const files = dir ? fs.readdirSync(dir).filter(f => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(f)) : [];
  const parsed = files.map(f => parseBackup(fs.readFileSync(path.join(dir!, f), "utf8")));
  const backups = parsed.filter(b => b !== null);

  const result = extract(events, { since: Date.now() - days * DAY_MS, backups, ignored });
  if (result.candidates.length === 0)
    throw new Error("No AI-checked messages found, so nothing was written.");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, result.candidates.map(c => JSON.stringify(c) + "\n").join(""), {
    mode: 0o600,
    flag: values.force ? "w" : "wx",
  });
  console.log(
    `Wrote ${result.candidates.length} candidates to ${OUT} from ${logs.length} log file(s).\n` +
      `Without a puzzle: ${result.candidates.filter(c => !c.context.puzzle).length}. ` +
      `Ignored messages left out of the sample: ${result.ignoredLeftOut}. ` +
      `Skipped, unclear AI call: ${result.unpaired}. Unreadable backups: ${parsed.length - backups.length}.\n` +
      "Check for names typed in messages before sharing this file."
  );
}

if (process.argv[1] && path.basename(process.argv[1]) === "extract-eval-candidates.ts") {
  config({ quiet: true });
  // The bot's day (as in src/bot.ts), so messages match the right puzzle
  process.env.TZ = process.env.TZ_NAME?.trim() || "America/New_York";
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  }
}
