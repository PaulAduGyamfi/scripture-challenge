import { groupWrapped, wrappedPeriod } from "./wrapped";
import { hashSender, logger, snippet } from "./logger";
import {
  parseReference,
  mightBeReference,
  isCorrect,
  formatRef,
  matchesDecode,
  namesStory,
  startsVerse,
  quotesVerse,
} from "./domain/matching";
import { aiReadGuess, makeHint, makeEmoji, judgeStoryGuess, judgeRiddleGuess } from "./ai";
import { loadScriptures, loadStories, loadRiddles } from "./sheet";
import * as state from "./state";
import type { Scripture } from "./types";
import { verifyInterpretation } from "./domain/evidence";
import { answersRiddle } from "./domain/riddle-matching";
import { dayKey } from "./domain/calendar";
import { oldVerses, REVIEW_MIN_POOL } from "./domain/review";
import { EMOJI_POINTS, REVIEW_POINTS, RIDDLE_POINTS } from "./domain/scoring";
import { lateAnswer, onTrackAnswer, winEmoji, winReview, winRiddle, winToday } from "./answers";
import { pick, plural, puzzleOf, riddleAnswer, verseBlock, type Reply } from "./format";
import { tracking } from "./players";
import { when } from "./schedule";

// bot.ts, sim.ts and the tests use everything through core
export { replyTo, type Post, type Reply } from "./format";
export { SCHEDULE, timeOf } from "./schedule";
export {
  todayPuzzle,
  leaderboard,
  myStats,
  streak,
  backupState,
  reminder,
  schedule,
  commands,
  help,
} from "./replies";

// Everything that changes state.json waits its turn here, one at a time, in order.
// Without this, a slow AI check could let a later answer "win", or an answer that was
// waiting on the AI could save over the 12 PM hint or the new puzzle with an old copy.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn);
  queue = p.catch(() => undefined);
  return p;
}

// ---------- Game ----------
export async function newPuzzle(): Promise<string> {
  const all = await loadScriptures(); // download outside the queue: answers keep flowing
  return inOrder(async () => pickPuzzle(all));
}

function pickPuzzle(all: Scripture[]): string {
  const s = state.load();
  let pool = all.filter(v => !s.used.includes(formatRef(v)));
  if (pool.length === 0) {
    s.used = [];
    pool = all;
  } // every verse used: start over
  const chosen = pick(pool);
  if (!chosen) throw new Error("No scriptures available");

  Object.assign(s, {
    today: { ...chosen, postedAt: Date.now() },
    winner: null,
    hintsGiven: 0,
    revealed: false,
    lateSolvers: [],
    hints: [],
    onTrack: [],
  });
  s.used.push(formatRef(chosen));
  if (s.history.length === 0) s.history = s.used.slice(0, -1); // first run: start from what's been used
  s.history.push(formatRef(chosen));
  tracking(s, Date.now()).events.push({ day: dayKey(Date.now()), game: "daily" });
  if (s.review) s.review.closed = true; // in case its closing time was missed
  state.save(s);

  const hintLine = chosen.hint ? `\n\n💡 *Hint:* ${chosen.hint}` : "";
  return (
    `☀️ *Good morning! Today's scripture*\n\n📜 *${puzzleOf(chosen)}*${hintLine}\n\n` +
    `💬 Reply with the reference, the decoded words, or both for the most points 🎯\n🏆 First correct answer wins! ⏱️ Go go go!`
  );
}

// sentAt = when the person sent the message, in milliseconds
export async function handleMessage(
  senderId: string,
  senderName: string,
  text: string,
  sentAt = Date.now()
): Promise<Reply | null> {
  const start = Date.now();
  let path: "ai_ref" | "ai_riddle" | "ai_emoji" | undefined;
  let verdict = "error";
  let rejectedAiWin = false;
  let verification: ReturnType<typeof verifyInterpretation> | undefined;
  try {
    const reply = await inOrder<Reply | null>(async () => {
      const s = state.load();
      const today = s.today && !s.revealed ? s.today : null; // after the reveal, nothing left to win
      const review = s.review && !s.review.closed ? s.review : null;
      const game = s.emojiGame && dayKey(s.emojiGame.postedAt) === dayKey(sentAt) ? s.emojiGame : null;
      const riddle = s.riddle && dayKey(s.riddle.postedAt) === dayKey(sentAt) ? s.riddle : null;
      if (!today && !review && !game && !riddle) return null;

      // The AI only looks at messages that might be a reference, so "see you at 5pm" costs nothing
      let guess = !today && !review ? null : parseReference(text);
      if ((today || review) && !guess && mightBeReference(text)) {
        path = "ai_ref";
        guess = await aiReadGuess(text);
      }
      const matches = (v: Scripture) => ({ ref: isCorrect(guess, v), words: matchesDecode(text, v.clue) });

      // The morning puzzle comes first; the review only gets answers that are clearly for it
      const forToday = today ? matches(today) : { ref: false, words: false };
      if (today && (forToday.ref || forToday.words)) {
        if (s.winner) return lateAnswer(s, senderId, senderName, sentAt);
        return winToday(s, today, forToday, senderId, senderName, sentAt);
      }
      // Knows the verse but hasn't decoded it all: +1 once, and the puzzle stays open for the full answer
      if (today && !s.winner && (startsVerse(text, today.clue) || quotesVerse(text, today.text))) {
        return onTrackAnswer(s, senderId, senderName, sentAt);
      }
      // Today's review, even once it's closed, so a late right answer gets 👏, not 🤔
      const lastReview = s.review && dayKey(s.review.verse.postedAt) === dayKey(sentAt) ? s.review : null;
      const forReview = lastReview ? matches(lastReview.verse) : { ref: false, words: false };
      if (lastReview && (forReview.ref || forReview.words)) {
        if (!lastReview.closed) return winReview(s, lastReview, forReview, senderId, senderName, sentAt);
        return lastReview.winner ? { kind: "react", emoji: "👏" } : null; // after the reveal: nothing
      }

      // Bible Riddle and Emoji Bible answers are names, so they're checked last: open games first,
      // then today's closed ones, so a late right answer gets 👏 (or nothing, once revealed)
      if (riddle && !riddle.closed && answersRiddle(text, riddle.answers))
        return winRiddle(s, riddle, senderId, senderName, sentAt);
      if (game && !game.closed && namesStory(text, game.answers))
        return winEmoji(s, game, senderId, senderName, sentAt);
      for (const g of [riddle, game]) {
        if (g?.closed && ("riddle" in g ? answersRiddle(text, g.answers) : namesStory(text, g.answers)))
          return g.winner ? { kind: "react", emoji: "👏" } : null;
      }
      // A proposed identity also needs independent evidence from the original message.
      const judgeable = !guess && /[a-z]{3}/i.test(text);
      let judgedWrong = false;
      if (riddle && !riddle.closed && judgeable) {
        if (process.env.AI_JUDGING?.trim().toLowerCase() !== "off") path = "ai_riddle";
        const result = await judgeRiddleGuess(text, riddle);
        const judgment = verifyInterpretation(text, riddle, result);
        verification = judgment;
        if (judgment === "verified") return winRiddle(s, riddle, senderId, senderName, sentAt);
        if (judgment === "unverified") {
          rejectedAiWin = true;
          return null;
        }
        if (judgment === "wrong") judgedWrong = true;
      }
      if (game && !game.closed && judgeable) {
        if (process.env.AI_JUDGING?.trim().toLowerCase() !== "off") path = "ai_emoji";
        const result = await judgeStoryGuess(text, game);
        const judgment = verifyInterpretation(text, game, result);
        verification = judgment;
        if (judgment === "verified") return winEmoji(s, game, senderId, senderName, sentAt);
        if (judgment === "unverified") {
          rejectedAiWin = true;
          return null;
        }
        if (judgment === "wrong") judgedWrong = true;
      }
      if (judgedWrong) return { kind: "react", emoji: "🤔" };

      const somethingOpen = (today && !s.winner) || review;
      return guess && somethingOpen ? { kind: "react", emoji: "🤔" } : null; // no spam, just a reaction
    });
    verdict =
      reply?.kind === "react" ? (reply.emoji === "🤔" ? "wrong" : "late") : (reply?.kind ?? "ignored");
    return reply;
  } finally {
    logger.info({
      event: "message",
      hashedSenderId: hashSender(senderId),
      path: path ?? (verdict === "ignored" ? "ignored" : "deterministic"),
      latencyMs: Date.now() - start,
      verdict,
      ...(verification ? { verification } : {}),
      ...(rejectedAiWin ? { rejectedAiWin } : {}),
      ...(path ? { snippet: snippet(text) } : {}),
    });
  }
}

// The scheduled hints skip a solved puzzle; the admin's !grouphint passes evenIfSolved to give one anyway
export async function hint({ evenIfSolved = false } = {}): Promise<string | null> {
  const s = await inOrder(async () => {
    const s = state.load();
    if (!s.today || (s.winner && !evenIfSolved)) return null;
    s.hintsGiven += 1;
    state.save(s);
    return s;
  });
  const today = s?.today;
  if (!s || !today) return null;
  const line =
    s.hintsGiven === 1 // AI writes the hint outside the queue
      ? "💡 *Extra hint:* " +
        (await makeHint(today).catch(() => `the first word is "${today.clue.split(/\s+/)[0] ?? ""}"`))
      : `🔦 *Last hint:* it's in the book of 📘 *${today.book}*!`;

  await inOrder(async () => {
    // remember it for !today
    const now = state.load();
    if (now.today?.postedAt !== today.postedAt) return; // a new puzzle came out meanwhile
    now.hints.push(line);
    state.save(now);
  });
  return s.hintsGiven === 1
    ? line.replace("*Extra hint:*", "*Extra hint* _(no more ⚡ speed bonus today)_:")
    : line;
}

export function reveal(): Promise<string | null> {
  return inOrder(async () => {
    const s = state.load();
    if (!s.today || s.winner) return null;
    s.revealed = true;
    state.save(s);
    return `😮 *Nobody got it today!* It was:\n\n${verseBlock(s.today)}\n\n🙏 _Meditate on it and come back tomorrow!_ 💪`;
  });
}

// ---------- Midday Review ----------
// Posts a verse from an earlier morning (2+ weeks ago), so the sheet is never used up faster.
// Returns null until enough old verses exist.
export async function newReview(): Promise<string | null> {
  const all = await loadScriptures();
  return inOrder(async () => {
    const s = state.load();
    const old = oldVerses(s);
    const byRef = new Map(all.map(v => [formatRef(v), v]));
    const eligible = old.filter(ref => byRef.has(ref) && ref !== (s.today && formatRef(s.today)));
    if (eligible.length < REVIEW_MIN_POOL) return null;

    let pool = eligible.filter(ref => !s.reviewed.includes(ref));
    if (pool.length === 0) {
      s.reviewed = [];
      pool = eligible;
    } // all reviewed: start over
    const ref = pick(pool);
    const chosen = ref ? byRef.get(ref) : undefined;
    if (!ref || !chosen) return null;

    s.review = { verse: { ...chosen, postedAt: Date.now() }, winner: null, closed: false };
    s.reviewed.push(ref);
    tracking(s, Date.now()).events.push({ day: dayKey(Date.now()), game: "review" });
    state.save(s);

    const morningOpen = s.today && !s.winner && !s.revealed;
    return (
      `🔁 *Midday Review*\nA verse we've had before. Do you remember it? 🧠\n\n📜 *${puzzleOf(chosen)}*\n\n` +
      `🎯 First correct answer wins *${plural(REVIEW_POINTS.both, "point")}*!\n⏳ Closes at ${when("closeReview")}` +
      (morningOpen ? "\n\n☀️ This morning's puzzle is still open too.\n_Send !today to see it_" : "")
    );
  });
}

// closeReview time: closes the review, revealing the answer if nobody got it
// ---------- Bible Riddle ----------
// riddle time: a Bible riddle from the Riddles tab. Returns null if there's no Riddles tab.
export async function newRiddle(): Promise<string | null> {
  const riddles = await loadRiddles();
  if (riddles.length === 0) return null;
  return inOrder(async () => {
    const s = state.load();
    const fresh = riddles.filter(r => !s.riddlesUsed.includes(r.riddle));
    const startOver = fresh.length === 0; // every riddle used: start over
    const chosen = pick(startOver ? riddles : fresh);
    if (!chosen) return null;
    s.riddle = {
      ...chosen,
      evidence: chosen.evidence ?? [],
      postedAt: Date.now(),
      winner: null,
      closed: false,
    };
    s.riddlesUsed = [...(startOver ? [] : s.riddlesUsed), chosen.riddle];
    tracking(s, Date.now()).events.push({ day: dayKey(Date.now()), game: "riddle" });
    state.save(s);
    return (
      `🧩 *Bible Riddle*\n\n${chosen.riddle} 🤔\n\n` +
      `🎯 First right answer wins *${plural(RIDDLE_POINTS, "point")}*!\n⏳ Closes at ${when("closeRiddle")}`
    );
  });
}

// closeRiddle time: closes the riddle, revealing the answer if nobody got it
export function closeRiddle(): Promise<string | null> {
  return inOrder(async () => {
    const s = state.load();
    const r = s.riddle;
    if (!r || r.closed) return null;
    r.closed = true;
    state.save(s);
    return (
      `🧩 *Bible Riddle closed!* Nobody got it 😮\nThe answer was *${riddleAnswer(r)}*` +
      (r.reference ? ` (📖 ${r.reference})` : "") +
      `\n\n_New riddle tomorrow at ${when("riddle")}!_ 🙌`
    );
  });
}

// ---------- Emoji Bible ----------
// emoji time: a Bible story told in emoji, from the Stories tab. Returns null if there's no Stories tab.
export async function newEmojiGame(): Promise<string | null> {
  const stories = await loadStories();
  if (stories.length === 0) return null;
  const fresh = stories.filter(st => !state.load().storiesUsed.includes(st.story));
  const startOver = fresh.length === 0; // every story used: start over
  const chosen = pick(startOver ? stories : fresh);
  if (!chosen) return null;
  const emoji = chosen.emoji ?? (await makeEmoji(chosen.story)); // the AI call happens outside the queue

  return inOrder(async () => {
    const s = state.load();
    s.emojiGame = {
      ...chosen,
      evidence: chosen.evidence ?? [],
      emoji,
      postedAt: Date.now(),
      winner: null,
      closed: false,
    };
    s.storiesUsed = [...(startOver ? [] : s.storiesUsed), chosen.story];
    tracking(s, Date.now()).events.push({ day: dayKey(Date.now()), game: "emoji" });
    state.save(s);
    return (
      `😀 *Emoji Bible*\nWhich Bible story is this? 🎬\n\n${emoji}\n\n` +
      `🎯 Name the story _(who or where, not what the emoji show)_!\n` +
      `First right answer wins *${plural(EMOJI_POINTS, "point")}*.\n⏳ Closes at ${when("closeEmoji")}`
    );
  });
}

// closeEmoji time: closes Emoji Bible, revealing the story if nobody got it
export function closeEmojiGame(): Promise<string | null> {
  return inOrder(async () => {
    const s = state.load();
    const g = s.emojiGame;
    if (!g || g.closed) return null;
    g.closed = true;
    state.save(s);
    return (
      `😀 *Emoji Bible closed!* Nobody got it 😮\n${g.emoji} was *${g.story}*` +
      (g.reference ? ` (📖 ${g.reference})` : "") +
      `\n\n_See you tomorrow at ${when("emoji")}!_ 🙌`
    );
  });
}

export function closeReview(): Promise<string | null> {
  return inOrder(async () => {
    const s = state.load();
    const r = s.review;
    if (!r || r.closed) return null;
    r.closed = true;
    state.save(s);
    const morningOpen = s.today && !s.winner && !s.revealed;
    return (
      `🔁 *Midday Review closed!* Nobody got it 😮 It was:\n\n${verseBlock(r.verse)}` +
      (morningOpen
        ? `\n\n☀️ This morning's puzzle is still open until ${when("reveal")}.\n_Send !today to see it_ 💪`
        : "")
    );
  });
}

export { renderCard, deliverPrivate } from "./wrapped-card";
export { personalRecap, groupRecap } from "./wrapped";

// Reserve before sending so a repeated cron callback cannot spam the group.
export function monthlyAnnouncement() {
  return inOrder(async () => {
    const s = state.load();
    const month = wrappedPeriod("", Date.now());
    if (!s.wrapped || s.wrapped.announced === month) return null;
    const text = groupWrapped(s, month);
    if (text) {
      s.wrapped.announced = month;
      state.save(s);
    }
    return text;
  });
}
