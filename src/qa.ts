// !ask: answers a Bible question with verses from the bundled BSB. The AI drafts the answer and names
// its verses; this file checks them and quotes the text itself (ADR 0002). Writes nothing to state.json.
import { answerQuestion } from "./ai";
import { loadBsb } from "./bsb";
import { citation, parseCitation, verseText, type Bible, type VerseRef } from "./domain/bible";
import { dayKey } from "./domain/calendar";
import { asksByReference, proseProblem, spoils, type OpenGames } from "./domain/qa-check";
import { hashSender, logger } from "./logger";
import { allowAsker, firstTurnedAwayToday, qaCallsLeft, QUESTIONS_PER_HOUR } from "./qa-limits";
import * as state from "./state";

export const TRANSLATION = "BSB";
// Every answer carries this, so a reply to an answer can be told apart from a reply to a puzzle
export const ANSWER_MARK = `(${TRANSLATION})*`;
export const MAX_REFS = 3;

export const USAGE = "🙋 Ask me a Bible question, like *!ask why did Jesus weep?*";
export const FALLBACK = "🙏 I couldn't find a solid scripture for that one. Try asking it another way?";
export const HOURLY_LIMIT = `⏳ That's ${QUESTIONS_PER_HOUR} questions this hour. Ask me again a bit later!`;
export const DAILY_LIMIT = "😴 I've answered all the questions I can for today. Ask me again tomorrow!";

export type Outcome = "answered" | "declined" | "fallback" | "spoiler" | "unavailable";

// The games still open today, read from state.json without changing it
export function openGames(s: state.State = state.load(), now = Date.now()): OpenGames {
  const today = (at: number) => dayKey(at) === dayKey(now);
  const open: OpenGames = { verses: [], stories: [], words: [] };
  if (s.today && !s.revealed && today(s.today.postedAt)) open.verses.push(s.today);
  if (s.review && !s.review.closed && today(s.review.verse.postedAt)) open.verses.push(s.review.verse);
  for (const g of [s.riddle, s.emojiGame])
    if (g && !g.closed && today(g.postedAt))
      open.stories.push({ answers: g.answers, reference: g.reference });
  const ws = s.wordSearch;
  if (ws && !ws.closed && today(ws.postedAt)) {
    const found = new Set(ws.found.map(f => f.word));
    open.words = ws.words.map(w => w.word).filter(w => !found.has(w));
    if (ws.reference) open.stories.push({ answers: [], reference: ws.reference });
  }
  return open;
}

// True while any game is open, when an @mention or a reply is more likely a guess than a question
export function anyGameOpen(): boolean {
  const open = openGames();
  return open.verses.length > 0 || open.stories.length > 0 || (open.words ?? []).length > 0;
}

function format(prose: string, verses: { ref: VerseRef; text: string }[]): string {
  const quotes = verses.map(v => `📖 *${citation(v.ref)} ${ANSWER_MARK} ${v.text}`);
  return [prose.trim(), "", ...quotes].join("\n");
}

// One question, through the AI and every check. At most 2 AI calls: a rejected draft gets one retry.
export async function answer(
  question: string,
  quoted: string | undefined,
  open: OpenGames,
  bible: Bible
): Promise<{ outcome: Outcome; text: string; attempts: number }> {
  if (asksByReference(open, question)) return { outcome: "spoiler", text: FALLBACK, attempts: 0 };
  let problem: string | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const draft = await answerQuestion(question, quoted, problem);
    if (!draft) return { outcome: "unavailable", text: FALLBACK, attempts: attempt };
    if (draft.decline) {
      const bad = proseProblem(draft.answer, []) ?? (spoils(open, draft.answer, []) ? "spoiler" : null);
      return bad
        ? { outcome: "fallback", text: FALLBACK, attempts: attempt }
        : { outcome: "declined", text: draft.answer.trim(), attempts: attempt };
    }
    const checked = draft.refs.map(raw => {
      const ref = parseCitation(raw);
      const text = ref && verseText(bible, ref);
      return { raw, ref, text };
    });
    const verses = checked
      .flatMap(c => (c.ref && c.text ? [{ ref: c.ref, text: c.text }] : []))
      .slice(0, MAX_REFS);
    const cited = verses.map(v => v.ref);
    // The same reply as any other fallback, so it can't be used to check a guess at an open game
    const posted = [draft.answer, ...verses.map(v => v.text)].join("\n");
    if (spoils(open, posted, cited)) return { outcome: "spoiler", text: FALLBACK, attempts: attempt };
    problem =
      proseProblem(draft.answer, cited) ??
      (verses.length === 0
        ? `none of these references exist in the BSB: ${checked.map(c => c.raw).join(", ") || "(none given)"}`
        : undefined);
    if (!problem) return { outcome: "answered", text: format(draft.answer, verses), attempts: attempt };
  }
  return { outcome: "fallback", text: FALLBACK, attempts: 2 };
}

// !ask, an @mention or a reply to an answer. Null means say nothing (already told about a limit).
// Logs no question text and no IDs (C5).
export async function ask(senderId: string, question: string, quoted?: string): Promise<string | null> {
  const bible = loadBsb();
  if (!bible) return null;
  if (!question.trim()) return USAGE;
  const allowed = allowAsker(senderId);
  if (allowed !== "ok") return allowed === "limited" ? HOURLY_LIMIT : null;
  if (qaCallsLeft() === 0) return firstTurnedAwayToday() ? DAILY_LIMIT : null;
  const start = Date.now();
  const result = await answer(question, quoted, openGames(), bible);
  logger.info({
    event: "qa",
    hashedSenderId: hashSender(senderId),
    outcome: result.outcome,
    attempts: result.attempts,
    followUp: Boolean(quoted),
    latencyMs: Date.now() - start,
  });
  return result.text;
}
