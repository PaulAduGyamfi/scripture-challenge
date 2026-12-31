// No sheet, game state or WhatsApp connection. Only --live contacts Anthropic.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { answersRiddle } from "../src/domain/riddle-matching";
import { namesStory } from "../src/domain/matching";
import { verifyInterpretation } from "../src/domain/evidence";

const fixture = z.object({
  game: z.enum(["riddle", "emoji"]).default("riddle"),
  answer: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  guess: z.string().min(1),
  win: z.boolean(),
  clue: z.string().default(""),
  evidence: z.array(z.string()).default([]),
  tag: z.string().default("riddle"),
});
const AT_ONCE = 4; // live requests at a time
const live = process.argv.includes("--live");
const rows = ["riddle-answers", "semantic"].flatMap(file =>
  readFileSync("test/" + file + ".jsonl", "utf8")
    .trim()
    .split(/\r?\n/)
    .map(line => fixture.parse(JSON.parse(line)))
);
const counts = () => ({ tp: 0, fp: 0, tn: 0, fn: 0 });
function record(c: ReturnType<typeof counts>, expected: boolean, actual: boolean) {
  c[expected ? (actual ? "tp" : "fn") : actual ? "fp" : "tn"]++;
}
function summary(c: ReturnType<typeof counts>) {
  return { ...c, accuracy: (c.tp + c.tn) / rows.length, recall: c.tp / (c.tp + c.fn) };
}

async function run() {
  if (live && !process.env.ANTHROPIC_API_KEY?.trim())
    throw new Error("Live eval requires ANTHROPIC_API_KEY in the process environment");
  process.env.DOTENV_CONFIG_PATH = "/dev/null";
  process.env.AI_JUDGING = "on";
  process.env.MAX_DAILY_AI_CALLS = "1000000"; // the cap is for the live bot
  delete process.env.BETTER_STACK_SOURCE_TOKEN;
  const ai = live ? await import("../src/ai") : null;
  const baseline = counts(),
    evaluated = counts();
  const misses: number[] = [];
  let requests = 0,
    errors = 0,
    cost = 0,
    latency = 0;
  if (ai) {
    const { logger } = await import("../src/logger");
    // Capture only request-level totals in this isolated CLI. Never print input or model output.
    logger.info = (event: unknown) => {
      if (!event || typeof event !== "object") return;
      const r = event as Record<string, unknown>;
      if (r.event === "ai_request") {
        requests++;
        latency += Number(r.latencyMs);
        cost += Number(r.estimatedCostUsd ?? 0); // a model missing from the price table logs no cost
      }
      if (r.event === "ai_function" && r.outcome === "error") errors++;
    };
  }
  const queue = [...rows.entries()];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await score(...next);
  };
  const score = async (index: number, row: (typeof rows)[number]) => {
    const answers = [row.answer, ...row.aliases],
      puzzle = { answers, evidence: row.evidence };
    const direct = (row.game === "emoji" ? namesStory : answersRiddle)(row.guess, answers);
    record(baseline, row.win, direct);
    let win = direct;
    if (!direct && row.evidence.length && /[a-z]{3}/i.test(row.guess)) {
      const result = ai
        ? row.game === "emoji"
          ? await ai.judgeStoryGuess(row.guess, { ...puzzle, story: row.answer, emoji: row.clue })
          : await ai.judgeRiddleGuess(row.guess, { ...puzzle, riddle: row.clue })
        : { intent: "answer" as const, candidate: row.answer };
      win = verifyInterpretation(row.guess, puzzle, result) === "verified";
    }
    record(evaluated, row.win, win);
    if (win !== row.win) misses.push(index + 1);
    if (errors >= 3) {
      queue.length = 0;
      throw new Error("Stopped after three API or response errors");
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  misses.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        mode: live ? "live" : "simulated candidate",
        cases: rows.length,
        baseline: summary(baseline),
        evaluated: summary(evaluated),
        misses,
        requests,
        errors,
        estimatedCostUsd: cost,
        meanRequestMs: requests ? latency / requests : null,
      },
      null,
      2
    )
  );
  if (errors || evaluated.fp || summary(evaluated).recall < 0.98) process.exitCode = 1;
}
run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
