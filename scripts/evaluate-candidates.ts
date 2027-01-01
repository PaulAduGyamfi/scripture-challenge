// Scores the labelled rows of evals/candidates.jsonl against today's prompts and matching rules.
// Usage: npm run eval:private              checks the labels only
//        npm run eval:private -- --live    asks the AI (sends messages and clues to Anthropic)
// Never opens the scores, the sheet or WhatsApp, and never prints a player's message.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { passageOf } from "../src/bible";
import { isChatter } from "../src/domain/chatter";
import { solvesRiddle, tellsVerse } from "../src/domain/describes";
import { isAccepted, verifyInterpretation } from "../src/domain/evidence";
import { findBook, mightBeReference, namesStory, parseReference } from "../src/domain/matching";
import type { Guess } from "../src/types";

const FILE = path.join("evals", "candidates.jsonl");
const AT_ONCE = 4; // gentle on the API key the live bot also uses
const MAX_API_ERRORS = 3;

const Base = { id: z.string().min(1), message: z.string().min(1), expected: z.string() };
const answers = {
  answers: z.array(z.string()).min(1),
  evidence: z.array(z.string()).default([]),
  reference: z.string().optional(),
};
const Row = z.discriminatedUnion("game", [
  z.object({ ...Base, game: z.literal("verse") }),
  z.object({
    ...Base,
    game: z.literal("riddle"),
    context: z.object({ puzzle: z.object({ riddle: z.string(), ...answers }).nullable() }),
  }),
  z.object({
    ...Base,
    game: z.literal("emoji"),
    context: z.object({ puzzle: z.object({ story: z.string(), emoji: z.string(), ...answers }).nullable() }),
  }),
]);
export type Row = z.infer<typeof Row>;
type Ai = Pick<typeof import("../src/ai"), "aiReadGuess" | "judgeRiddleGuess" | "judgeStoryGuess">;

export type Problem =
  | "false win"
  | "wrong reference"
  | "missed: AI didn't understand"
  | "missed: no matching evidence"
  | "wrong reaction";
// Most serious first
const PROBLEMS: Problem[] = [
  "false win",
  "wrong reference",
  "missed: AI didn't understand",
  "missed: no matching evidence",
  "wrong reaction",
];
export interface Result {
  got: string;
  problem: Problem | null;
}

// "John 3:16" or "John 3:16-17"
function verseLabel(label: string) {
  const m = /^(.+?)\s+(\d+):(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(label.trim());
  const book = m && findBook(m[1]!);
  if (!m || !book) return null;
  const from = Number(m[3]);
  const to = Number(m[4] ?? m[3]);
  return to >= from ? { book, chapter: Number(m[2]), from, to } : null;
}

function labelError(row: Row): string | null {
  const label = row.expected.trim();
  if (row.game === "verse")
    return label === "not_a_guess" || verseLabel(label)
      ? null
      : 'expected must be a reference like "John 3:16", or "not_a_guess"';
  return ["win", "close", "wrong", "not_a_guess"].includes(label)
    ? null
    : 'expected must be "win", "close", "wrong" or "not_a_guess"';
}

// Errors name the line, never its content
export function readRows(text: string) {
  const rows: Row[] = [];
  const errors: string[] = [];
  const skipped = { unlabelled: 0, "digits still masked": 0, "no puzzle": 0 };
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      errors.push(`Line ${i + 1}: not valid JSON`);
      continue;
    }
    const parsed = Row.safeParse(json);
    if (!parsed.success) {
      const fields = parsed.error.issues.map(issue => issue.path.join(".") || "row");
      errors.push(`Line ${i + 1}: missing or invalid ${[...new Set(fields)].join(", ")}`);
      continue;
    }
    const row = parsed.data;
    if (["", "TODO"].includes(row.expected.trim())) {
      skipped.unlabelled++;
      continue;
    }
    const error = labelError(row);
    if (error) errors.push(`Line ${i + 1}: ${error}`);
    else if (row.message.includes("#")) skipped["digits still masked"]++;
    else if (row.game !== "verse" && !row.context.puzzle) skipped["no puzzle"]++;
    else rows.push(row);
  }
  return { rows, errors, skipped };
}

// The steps below follow decide() in src/decide.ts; a test runs the same cases through both
async function readReference(message: string, ai: Ai): Promise<Guess | null> {
  return parseReference(message) ?? (mightBeReference(message) ? await ai.aiReadGuess(message) : null);
}

async function evaluateVerse(row: Row, ai: Ai): Promise<Result> {
  const guess = await readReference(row.message, ai);
  const want = verseLabel(row.expected);
  const got = guess ? `${guess.book} ${guess.chapter}:${guess.verse}` : "not_a_guess";
  if (!guess) return { got, problem: want ? "missed: AI didn't understand" : null };
  const right =
    want &&
    guess.book === want.book &&
    guess.chapter === want.chapter &&
    guess.verse >= want.from &&
    guess.verse <= want.to;
  return { got, problem: right ? null : "wrong reference" };
}

async function evaluateAnswer(row: Exclude<Row, { game: "verse" }>, ai: Ai): Promise<Result> {
  const passage = passageOf(row.context.puzzle!.reference);
  const puzzle = { ...row.context.puzzle!, game: row.game, passage };
  const { message } = row;
  const label = row.expected.trim();
  const guess = await readReference(message, ai);
  const direct =
    row.game === "riddle"
      ? solvesRiddle(message, puzzle.answers, passage)
      : namesStory(message, puzzle.answers, passage);
  let got: string = guess ? "wrong" : "not_a_guess"; // a verse reference gets 🤔
  let namedIt = false;
  if (direct) got = "win";
  else if (row.game === "riddle" && guess && tellsVerse(passage, guess))
    got = "close"; // the riddle's own verse
  else if (!guess && /[a-z]{3}/i.test(message) && !isChatter(message)) {
    const result =
      row.game === "riddle"
        ? await ai.judgeRiddleGuess(message, row.context.puzzle!)
        : await ai.judgeStoryGuess(message, row.context.puzzle!);
    const judgment = verifyInterpretation(message, puzzle, result);
    got = judgment === "verified" ? "win" : judgment;
    namedIt =
      typeof result === "object" && result.intent === "answer" && isAccepted(result.candidate, puzzle);
  }
  if (got === "win") return { got, problem: label === "win" ? null : "false win" };
  if (label === "win")
    return { got, problem: namedIt ? "missed: no matching evidence" : "missed: AI didn't understand" };
  // Players only see 🤔, 👀 or nothing
  const shown = (outcome: string) => (["wrong", "close"].includes(outcome) ? outcome : "nothing");
  return { got, problem: shown(label) === shown(got) ? null : "wrong reaction" };
}

export function evaluateRow(row: Row, ai: Ai): Promise<Result> {
  return row.game === "verse" ? evaluateVerse(row, ai) : evaluateAnswer(row, ai);
}

async function runLive(rows: Row[]) {
  // Set before src/ai.ts loads .env, which never replaces a value that's already set
  process.env.AI_JUDGING = "on";
  process.env.MAX_DAILY_AI_CALLS = "1000000"; // the cap is for the live bot
  process.env.BETTER_STACK_SOURCE_TOKEN = "";
  const ai = await import("../src/ai");
  const { logger } = await import("../src/logger");
  const current = new AsyncLocalStorage<{ apiError: boolean; unreadable: boolean }>();
  const stats = { requests: 0, apiErrors: 0, unreadable: 0, cost: 0 };
  const results = new Map<Row, Result>();
  const original = logger.info;
  // src/ai.ts turns failures into "not a guess", so its log events are the only sign of an outage
  logger.info = (event: unknown) => {
    const e = event as { event?: string; outcome?: string; estimatedCostUsd?: number };
    const call = current.getStore();
    if (e.event === "ai_request") {
      stats.requests++;
      stats.cost += e.estimatedCostUsd ?? 0;
      if (e.outcome === "error" && call) call.apiError = true;
    } else if (e.event === "ai_function" && e.outcome === "error" && call) call.unreadable = true;
  };
  const queue = [...rows];
  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const next = row;
      const call = { apiError: false, unreadable: false };
      const result = await current.run(call, () => evaluateRow(next, ai));
      if (call.apiError) {
        if (++stats.apiErrors >= MAX_API_ERRORS) queue.length = 0;
        continue;
      }
      if (call.unreadable) stats.unreadable++;
      results.set(next, result);
    }
  };
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  } finally {
    logger.info = original;
  }
  return { results, stats };
}

// Returns false if the run should count as failed
export async function main(args: string[]): Promise<boolean> {
  const { values } = parseArgs({ args, options: { live: { type: "boolean", default: false } } });
  if (!fs.existsSync(FILE)) throw new Error(`${FILE} not found. Create it with: npm run eval:extract`);
  const { rows, errors, skipped } = readRows(fs.readFileSync(FILE, "utf8"));
  if (errors.length) throw new Error(`Fix these rows in ${FILE} first:\n${errors.join("\n")}`);

  const skips = Object.entries(skipped).map(([why, n]) => `${n} ${why}`);
  console.log(`Ready to score: ${rows.length}. Skipped: ${skips.join(", ")}.`);
  if (rows.length === 0) throw new Error("No labelled rows to score.");
  if (!values.live) {
    console.log("Labels are fine. Nothing was sent to the AI; add -- --live to score them.");
    return true;
  }

  const { results, stats } = await runLive(rows);
  const scored = rows.flatMap(row => {
    const result = results.get(row);
    return result ? [{ row, ...result }] : [];
  });
  for (const game of ["verse", "riddle", "emoji"] as const) {
    const mine = scored.filter(s => s.row.game === game);
    const passed = mine.filter(s => s.problem === null || s.problem === "wrong reaction").length;
    if (mine.length) console.log(`${game}: ${passed} of ${mine.length} passed`);
  }
  for (const problem of PROBLEMS) {
    const mine = scored.filter(s => s.problem === problem);
    if (mine.length) console.log(`\n${problem} (${mine.length})`);
    for (const s of mine) console.log(`  ${s.row.id}: expected ${s.row.expected.trim()}, got ${s.got}`);
  }
  console.log(
    `\nAI requests: ${stats.requests}. Estimated cost: $${stats.cost.toFixed(4)}. ` +
      `Unreadable AI replies: ${stats.unreadable}. API errors: ${stats.apiErrors}. ` +
      `Not scored: ${rows.length - scored.length}.`
  );
  if (stats.apiErrors >= MAX_API_ERRORS) console.log("Stopped early: too many API errors.");
  return stats.apiErrors === 0 && !scored.some(s => s.problem === "false win");
}

if (process.argv[1] && path.basename(process.argv[1]) === "evaluate-candidates.ts") {
  main(process.argv.slice(2)).then(
    ok => {
      if (!ok) process.exitCode = 1;
    },
    error => {
      console.error(error instanceof Error ? error.message : "Unknown error");
      process.exitCode = 1;
    }
  );
}
