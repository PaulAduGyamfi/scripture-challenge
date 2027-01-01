// What a message earns: works out which game it answers and hands it to the right handler.
// Those save the game, so decide() is only called inside the inOrder queue in core.ts (I2). It never
// waits for the AI. It returns the question instead; core.ts asks it outside the queue, then calls
// decide() again, which checks everything afresh against the game as it is by then.
import { passageOf } from "./bible";
import { lateAnswer, onTrackAnswer, winEmoji, winReview, winRiddle, winToday, type Win } from "./answers";
import { dayKey } from "./domain/calendar";
import { isChatter } from "./domain/chatter";
import { describesAnswer } from "./domain/describes";
import { verifyInterpretation, type Interpretation } from "./domain/evidence";
import {
  isCorrect,
  matchesDecode,
  mightBeReference,
  namesStory,
  parseReference,
  quotesVerse,
  startsVerse,
} from "./domain/matching";
import { answersRiddle } from "./domain/riddle-matching";
import { guessedWord } from "./domain/wordsearch";
import type { Reply } from "./format";
import type { EmojiGame, RiddleGame, State } from "./state";
import type { Guess, Scripture } from "./types";
import { findWord } from "./wordsearch";

export interface Incoming {
  senderId: string;
  senderName: string;
  text: string;
  sentAt: number; // when the person sent it, in milliseconds
}

type Judged = Interpretation | "not_a_guess";
// What the AI has said about this message so far. Each answer remembers the puzzle it was asked
// about (its postedAt), so it can't count for one that was posted while the AI was thinking.
export interface Findings {
  reference?: { puzzles: number[]; guess: Guess | null };
  riddle?: { puzzle: number; result: Judged };
  emoji?: { puzzle: number; result: Judged };
}
export type Question =
  | { about: "reference"; puzzles: number[] }
  | { about: "riddle"; game: RiddleGame }
  | { about: "emoji"; game: EmojiGame };
export type Decision = { ask: Question } | { reply: Reply | null; cheer?: Win["cheer"] };

// For the log line about the message
export interface Trace {
  path?: "ai_ref" | "ai_riddle" | "ai_emoji" | "chatter";
  verification?: ReturnType<typeof verifyInterpretation>;
  rejectedAiWin?: boolean;
}

const judgingOn = () => process.env.AI_JUDGING?.trim().toLowerCase() !== "off";
// The listed answer, or any true description of the same person or thing
const solves = (text: string, { answers, reference }: RiddleGame) =>
  answersRiddle(text, answers) || describesAnswer(text, answers, passageOf(reference));
const tellsVerse = (reference: string | undefined, { book, chapter, verse }: Guess): boolean =>
  !!passageOf(reference)?.verses.some(v => v.book === book && v.chapter === chapter && v.verse === verse);
const nothing: Decision = { reply: null };
const react = (emoji: string): Decision => ({ reply: { kind: "react", emoji } });

export function decide(s: State, message: Incoming, found: Findings, trace: Trace): Decision {
  const { senderId, senderName, text, sentAt } = message;
  const today = s.today && !s.revealed ? s.today : null; // after the reveal, nothing left to win
  const review = s.review && !s.review.closed ? s.review : null;
  const game = s.emojiGame && dayKey(s.emojiGame.postedAt) === dayKey(sentAt) ? s.emojiGame : null;
  const riddle = s.riddle && dayKey(s.riddle.postedAt) === dayKey(sentAt) ? s.riddle : null;
  const ws = s.wordSearch;
  const search = ws && !ws.closed && dayKey(ws.postedAt) === dayKey(sentAt) ? ws : null;
  if (!today && !review && !game && !riddle && !search) return nothing;

  const parsed = today || review ? parseReference(text) : null;
  const guess = parsed ?? found.reference?.guess ?? null;
  // The AI only looks at messages that might be a reference, so "see you at 5pm" costs nothing
  const askReference = (today || review) && !parsed && !found.reference && mightBeReference(text);
  const matches = (v: Scripture & { postedAt: number }) => ({
    ref: isCorrect(parsed ?? (found.reference?.puzzles.includes(v.postedAt) ? guess : null), v),
    words: matchesDecode(text, v.clue),
  });

  // The morning puzzle comes first; the review only gets answers that are clearly for it
  const forToday = today ? matches(today) : { ref: false, words: false };
  if (today && (forToday.ref || forToday.words)) {
    if (s.winner) return { reply: lateAnswer(s, senderId, senderName, sentAt) };
    return winToday(s, today, forToday, senderId, senderName, sentAt);
  }
  // Knows the verse but hasn't decoded it all: +1 once, and the puzzle stays open for the full answer.
  // A reference spelled out in words could still win outright, so that's checked first.
  if (
    today &&
    !s.winner &&
    !askReference &&
    (startsVerse(text, today.clue) || quotesVerse(text, today.text))
  ) {
    return { reply: onTrackAnswer(s, senderId, senderName, sentAt) };
  }
  // Word Search: only messages made of hidden words (and a little filler), one word counted per message
  if (search) {
    const hidden = search.words.map(w => w.word);
    const hit = guessedWord(
      text,
      hidden,
      search.found.map(f => f.word)
    );
    if (hit === "already") return react("👏");
    if (hit) return { reply: findWord(s, search, hit.word, hit.others, senderId, senderName, sentAt) };
  }
  // Today's review, even once it's closed, so a late right answer gets 👏, not 🤔
  const lastReview = s.review && dayKey(s.review.verse.postedAt) === dayKey(sentAt) ? s.review : null;
  const forReview = lastReview ? matches(lastReview.verse) : { ref: false, words: false };
  if (lastReview && (forReview.ref || forReview.words)) {
    if (!lastReview.closed) return winReview(s, lastReview, forReview, senderId, senderName, sentAt);
    return lastReview.winner ? react("👏") : nothing; // after the reveal: nothing
  }

  if (askReference) {
    trace.path = "ai_ref";
    return {
      ask: { about: "reference", puzzles: [today, review?.verse].flatMap(v => (v ? [v.postedAt] : [])) },
    };
  }

  // Bible Riddle and Emoji Bible answers are names, so they're checked last: open games first,
  // then today's closed ones, so a late right answer gets 👏 (or nothing, once revealed)
  if (riddle && !riddle.closed && solves(text, riddle))
    return { reply: winRiddle(s, riddle, senderId, senderName, sentAt) };
  if (game && !game.closed && namesStory(text, game.answers, passageOf(game.reference)))
    return { reply: winEmoji(s, game, senderId, senderName, sentAt) };
  for (const g of [riddle, game]) {
    if (g?.closed && ("riddle" in g ? solves(text, g) : namesStory(text, g.answers, passageOf(g.reference))))
      return g.winner ? react("👏") : nothing;
  }

  // The riddle's own verse, but not who or what it's about. It would otherwise get 🤔 for the morning puzzle.
  const verse = riddle && !riddle.closed ? (parsed ?? parseReference(text)) : null;
  if (verse && tellsVerse(riddle?.reference, verse)) return react("👀");

  // A proposed identity also needs independent evidence from the original message
  const wordy = !guess && /[a-z]{3}/i.test(text);
  const judgeable = wordy && !isChatter(text);
  // Logged apart from other ignored messages, to measure the AI calls the filter saves
  if (wordy && !judgeable && judgingOn() && [riddle, game].some(g => g && !g.closed)) trace.path = "chatter";
  let judgedWrong = false;
  let judgedClose = false;
  for (const [about, open, finding] of [
    ["riddle", riddle, found.riddle],
    ["emoji", game, found.emoji],
  ] as const) {
    if (!open || !judgeable) continue;
    if (!finding) {
      if (open.closed) continue;
      if (judgingOn()) trace.path = about === "riddle" ? "ai_riddle" : "ai_emoji";
      return { ask: { about, game: open } as Question };
    }
    if (finding.puzzle !== open.postedAt) continue; // about a game that has since been replaced
    const judgment = verifyInterpretation(
      text,
      { ...open, game: about, passage: passageOf(open.reference) },
      finding.result
    );
    trace.verification = judgment;
    if (judgment === "verified") {
      if (open.closed) return open.winner ? react("👏") : nothing; // it closed while the AI was thinking
      return {
        reply:
          "riddle" in open
            ? winRiddle(s, open, senderId, senderName, sentAt)
            : winEmoji(s, open, senderId, senderName, sentAt),
      };
    }
    if (judgment === "unverified") {
      trace.rejectedAiWin = true;
      return nothing;
    }
    if (judgment === "close" && !open.closed) judgedClose = true;
    if (judgment === "wrong" && !open.closed) judgedWrong = true;
  }
  if (judgedClose) return react("👀"); // right area, but be more specific
  if (judgedWrong) return react("🤔");

  // A reference the AI read counts only against the puzzles it was asked about
  const aimedAt = (postedAt: number) => parsed || found.reference?.puzzles.includes(postedAt);
  const missed =
    (today && !s.winner && aimedAt(today.postedAt)) || (review && aimedAt(review.verse.postedAt));
  return guess && missed ? react("🤔") : nothing; // no spam, just a reaction
}
