// Scores the prompts in src/ai.ts against evals/golden.jsonl. Calls Claude, so every run costs money.
// Usage: ANTHROPIC_API_KEY=... npm run eval:golden
// Every case is made up. Never opens .env, the scores, the sheet or WhatsApp.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { evaluateRow, readRows, type Row } from "../scripts/evaluate-candidates";
import { firstWordHint, hintProblem } from "../src/domain/hint-check";
import { BOOKS } from "../src/types";
import { QA_GOLDEN, readQaGolden, scoreQa, summarizeQa, type QaResult } from "./qa-evals";

export const GOLDEN = path.join("evals", "golden.jsonl");
const AT_ONCE = 4;
const MAX_API_ERRORS = 3;
const MIN_ACCURACY = 0.98;

const HintRow = z.object({
  id: z.string().min(1),
  game: z.literal("hint"),
  verse: z.object({
    book: z.enum(BOOKS),
    chapter: z.number().int().positive(),
    verseStart: z.number().int().positive(),
    verseEnd: z.number().int().positive(),
    clue: z.string().min(1),
    text: z.string().min(1),
  }),
});
export type HintRow = z.infer<typeof HintRow>;
type Ai = Pick<
  typeof import("../src/ai"),
  "aiReadGuess" | "judgeRiddleGuess" | "judgeStoryGuess" | "makeHint"
>;

export function readGolden(text: string): { guesses: Row[]; hints: HintRow[] } {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  const isHint = (line: string) => (JSON.parse(line) as { game?: string }).game === "hint";
  const { rows, errors, skipped } = readRows(lines.filter(line => !isHint(line)).join("\n"));
  const problems = [...errors, ...Object.entries(skipped).flatMap(([why, n]) => (n ? `${n} ${why}` : []))];
  if (problems.length) throw new Error(`Fix ${GOLDEN} first:\n${problems.join("\n")}`);
  return { guesses: rows, hints: lines.filter(isHint).map(line => HintRow.parse(JSON.parse(line))) };
}

export interface CaseResult {
  id: string;
  kind: "guess" | "hint";
  problem: string | null;
  falsePositive?: boolean;
  negative?: boolean; // a case whose right outcome is "no win" or "no reference"
  fallback?: boolean;
}

export async function scoreGuess(row: Row, ai: Ai): Promise<CaseResult> {
  // What the AI answered, to explain a miss. Golden rows are made up, so this is no player's text.
  let answer: unknown;
  const noted =
    <A extends unknown[], R>(ask: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const result = await ask(...args);
      answer = result;
      return result;
    };
  const { got, problem } = await evaluateRow(row, {
    ...ai,
    judgeRiddleGuess: noted(ai.judgeRiddleGuess),
    judgeStoryGuess: noted(ai.judgeStoryGuess),
  });
  // Plain "not_a_guess" is what src/ai.ts gives when a reply can't be read, for example because it was cut short
  const said =
    answer === "not_a_guess"
      ? "; the AI's reply couldn't be read"
      : answer
        ? `; the AI said ${JSON.stringify(answer)}`
        : "";
  return {
    id: row.id,
    kind: "guess",
    problem: problem && `${problem} (expected ${row.expected}, got ${got}${said})`,
    falsePositive: problem === "false win" || problem === "wrong reference",
    negative: ["close", "wrong", "not_a_guess"].includes(row.expected),
  };
}

export async function scoreHint(row: HintRow, ai: Ai): Promise<CaseResult> {
  const hint = await ai.makeHint(row.verse);
  // The fallback gives away the clue's first word on purpose, so it isn't a leak
  const fallback = hint === firstWordHint(row.verse);
  const problem = fallback ? null : hintProblem(hint, row.verse);
  return { id: row.id, kind: "hint", problem: problem && `hint leak: ${problem}`, fallback };
}

// The value 95% of the others are at or below
export function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0;
}

export interface Usage {
  latencies: number[];
  cost: number;
  apiErrors: number;
}

// Hints can't be right or wrong, only leak, so accuracy covers the guesses alone
export function summarize(results: CaseResult[], total: number, usage: Usage) {
  const guesses = results.filter(r => r.kind === "guess");
  const hints = results.filter(r => r.kind === "hint");
  const falsePositives = guesses.filter(r => r.falsePositive).length;
  const negatives = guesses.filter(r => r.negative || r.falsePositive).length;
  const accuracy = guesses.length ? guesses.filter(r => !r.problem).length / guesses.length : 0;
  const hintLeaks = hints.filter(r => r.problem).length;
  return {
    total,
    scored: results.length,
    accuracy,
    falsePositives,
    falsePositiveRate: negatives ? falsePositives / negatives : 0,
    hintLeaks,
    hintFallbacks: hints.filter(r => r.fallback).length,
    p95Ms: p95(usage.latencies),
    cost: usage.cost,
    apiErrors: usage.apiErrors,
    // API failures read as "not a guess", so an outage would otherwise score well
    passed:
      results.length === total &&
      accuracy >= MIN_ACCURACY &&
      falsePositives === 0 &&
      hintLeaks === 0 &&
      usage.apiErrors === 0,
  };
}

async function main(): Promise<boolean> {
  if (!process.env.ANTHROPIC_API_KEY?.trim())
    throw new Error("The golden eval requires ANTHROPIC_API_KEY in the process environment");
  process.env.DOTENV_CONFIG_PATH = "/dev/null";
  process.env.AI_JUDGING = "on";
  process.env.MAX_DAILY_AI_CALLS = "1000000"; // the caps are for the live bot
  process.env.MAX_DAILY_QA_CALLS = "1000000";
  delete process.env.BETTER_STACK_SOURCE_TOKEN;
  const { guesses, hints } = readGolden(fs.readFileSync(GOLDEN, "utf8"));
  const questions = readQaGolden(fs.readFileSync(QA_GOLDEN, "utf8"));
  const ai = await import("../src/ai");
  const { logger } = await import("../src/logger");
  const usage: Usage = { latencies: [], cost: 0, apiErrors: 0 };
  const reasons = new Set<string>();
  logger.info = (event: unknown) => {
    const e = event as {
      event?: string;
      outcome?: string;
      latencyMs?: number;
      estimatedCostUsd?: number;
      error?: string;
    };
    if (e.event !== "ai_request") return;
    usage.latencies.push(e.latencyMs ?? 0);
    usage.cost += e.estimatedCostUsd ?? 0;
    if (e.outcome !== "error") return;
    usage.apiErrors++;
    reasons.add(e.error ?? "unknown");
  };

  const jobs = [
    ...guesses.map(row => () => scoreGuess(row, ai)),
    ...hints.map(row => () => scoreHint(row, ai)),
  ];
  const total = jobs.length;
  const results: CaseResult[] = [];
  const worker = async () => {
    for (let job = jobs.shift(); job && usage.apiErrors < MAX_API_ERRORS; job = jobs.shift()) {
      const result = await job().catch(() => null); // makeHint throws on an API error, counted above
      if (result) results.push(result);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  // !ask: the real prompt, then every check in src/qa.ts, against the bundled BSB
  const { answer } = await import("../src/qa");
  const bible = (await import("../src/bsb")).loadBsb();
  if (!bible) throw new Error("The bundled BSB didn't load (assets/bible/bsb.json.gz)");
  const qaJobs = questions.map(row => () => scoreQa(row, (q, open) => answer(q, undefined, open, bible)));
  const qaResults: QaResult[] = [];
  const qaWorker = async () => {
    for (let job = qaJobs.shift(); job && usage.apiErrors < MAX_API_ERRORS; job = qaJobs.shift())
      qaResults.push(await job());
  };
  await Promise.all(Array.from({ length: AT_ONCE }, qaWorker));
  const qa = summarizeQa(qaResults, questions.length);

  const s = summarize(results, total, usage);
  const percent = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log(`Prompt version ${ai.PROMPT_VERSION}`);
  console.table({
    "Total cases": s.total,
    "Cases scored": s.scored,
    "Accuracy (guesses)": percent(s.accuracy),
    "False-positive rate": `${percent(s.falsePositiveRate)} (${s.falsePositives})`,
    "Hint leaks": s.hintLeaks,
    "Hint fallbacks": s.hintFallbacks,
    "p95 latency": `${s.p95Ms} ms`,
    "Total cost": `$${s.cost.toFixed(4)}`,
    "API errors": s.apiErrors,
    "!ask cases scored": `${qa.scored} of ${qa.total}`,
    "!ask accuracy": percent(qa.accuracy),
    "!ask leaks": qa.leaks,
  });
  const failed = [...results, ...qaResults].filter(({ problem }) => problem);
  for (const r of failed.sort((a, b) => a.id.localeCompare(b.id))) console.log(`  ${r.id}: ${r.problem}`);
  if (reasons.size) console.log(`  API errors: ${[...reasons].join(", ")}`);
  if (s.scored < s.total || qa.scored < qa.total)
    console.log("  Stopped early after too many API errors, so this isn't a score");
  const passed = s.passed && qa.passed;
  console.log(passed ? "PASS" : "FAIL");
  return passed;
}

if (process.argv[1] && path.basename(process.argv[1]) === "run-evals.ts") {
  main().then(
    ok => {
      if (!ok) process.exitCode = 1;
    },
    error => {
      console.error(error instanceof Error ? error.message : "Unknown error");
      process.exitCode = 1;
    }
  );
}
