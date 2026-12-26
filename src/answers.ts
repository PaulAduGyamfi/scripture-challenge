// What happens when someone answers correctly: points, streaks, badges and the reply.
// These save state.json, so only decide() calls them, inside the inOrder queue in core.ts (I2).
import { dayKey } from "./domain/calendar";
import { celebrate } from "./ai";
import { formatRef } from "./domain/matching";
import {
  EMOJI_POINTS,
  LATE_POINTS,
  LATE_SPOTS,
  ON_TRACK_POINTS,
  REVIEW_POINTS,
  RIDDLE_POINTS,
  answerType,
  scoreAnswer,
  type Matched,
} from "./domain/scoring";
import { badgesOf, recordSolve } from "./domain/streaks";
import { formatTime, pick, plural, riddleAnswer, tag, verseBlock, type Reply } from "./format";
import { getPlayer, newsLines, ranked, tracking } from "./players";
import * as state from "./state";
import type { State, Review, EmojiGame, RiddleGame } from "./state";
import type { AnswerType } from "./types";

const ANSWER_LABEL: Record<AnswerType, string> = {
  both: "Reference + decoded",
  reference: "Reference",
  decoded: "Decoded",
};

// Backup cheers in case the AI is unavailable
const CHEERS = [
  "🎉 Eeeeiiiii.....!!! 🙌",
  "🔥 Haaaa! We have a winner! 🏆",
  "😲 Woooooow! Somebody has been eating the Word! 📖🍽️",
  "🙌 Eeeeiii! This one is sozzled in the Word!! 📖🔥",
];

// Waits for the AI, so core.ts adds the cheer after leaving the queue
export async function cheer(name: string, ref: string): Promise<string> {
  try {
    return await celebrate(name, ref);
  } catch {
    return pick(CHEERS) ?? "🎉 Well done!";
  }
}

export interface Win {
  reply: Reply;
  cheer: { name: string; ref: string }; // whom to cheer, on a line above the reply
}

// First correct answer to the morning puzzle
export function winToday(
  s: State,
  today: NonNullable<State["today"]>,
  m: Matched,
  senderId: string,
  senderName: string,
  sentAt: number
): Win {
  const type = answerType(m);
  const minutes = Math.max(0, (sentAt - today.postedAt) / 60_000);
  const { base, bonus, points } = scoreAnswer(type, minutes, s.hintsGiven);
  const p = getPlayer(s, senderId, senderName, sentAt);
  const before = badgesOf(p);
  p.points += points;
  p.weekPoints += points;
  p.wins += 1;
  if (p.fastestMin === null || minutes < p.fastestMin) p.fastestMin = minutes;
  recordSolve(p, today.postedAt);
  tracking(s, sentAt).events.push({
    day: dayKey(sentAt),
    game: "daily",
    id: senderId,
    points,
    seconds: Math.round(minutes * 60),
    ref: formatRef(today),
    book: today.book,
    decoded: type !== "reference",
  });
  s.winner = { id: senderId, name: senderName, type, points, minutes };
  state.save(s);

  const rank = ranked(s, "season", sentAt).findIndex(r => r.id === senderId) + 1;
  return {
    reply: {
      kind: "win",
      text:
        `🥇 ${tag(senderId)} *got it first* in ⏱️ ${formatTime(minutes)}!\n\n` +
        `🎯 ${ANSWER_LABEL[type]}: *${base}*\n` +
        (bonus ? `⚡ Speed bonus: *+${bonus}*\n` : "") +
        `✨ *${plural(points, "point")}*\n\n` +
        `${verseBlock(today)}\n\n` +
        `📊 Season total: *${plural(p.points, "point")}* (#${rank} on the leaderboard)` +
        newsLines(p, before),
      mentions: [senderId],
    },
    cheer: { name: senderName, ref: formatRef(today) },
  };
}

// The start of the verse or a 5-word quote from it: +1 the first time, a nudge to finish
export function onTrackAnswer(s: State, senderId: string, senderName: string, sentAt: number): Reply | null {
  if (s.onTrack.includes(senderId)) return null;
  const p = getPlayer(s, senderId, senderName, sentAt);
  p.points += ON_TRACK_POINTS;
  p.weekPoints += ON_TRACK_POINTS;
  tracking(s, sentAt).events.push({
    day: dayKey(sentAt),
    game: "partial",
    id: senderId,
    points: ON_TRACK_POINTS,
  });
  s.onTrack.push(senderId);
  state.save(s);
  return {
    kind: "onTrack",
    text:
      `👍 ${tag(senderId)}, you're on the right track! *+${plural(ON_TRACK_POINTS, "point")}*\n` +
      "_Finish the decode or add the reference to win it_ 🏆",
    mentions: [senderId],
  };
}

// First correct answer to the Midday Review: smaller prize, no bonus spots after it
export function winReview(
  s: State,
  review: Review,
  m: Matched,
  senderId: string,
  senderName: string,
  sentAt: number
): Win {
  const type = answerType(m);
  const points = REVIEW_POINTS[type];
  const minutes = Math.max(0, (sentAt - review.verse.postedAt) / 60_000);
  const p = getPlayer(s, senderId, senderName, sentAt);
  p.points += points;
  p.weekPoints += points;
  tracking(s, sentAt).events.push({
    day: dayKey(sentAt),
    game: "review",
    id: senderId,
    points,
    ref: formatRef(review.verse),
  });
  review.winner = { id: senderId, name: senderName, type, points, minutes };
  review.closed = true;
  state.save(s);

  return {
    reply: {
      kind: "win",
      text:
        `🔁 ${tag(senderId)} *won the Midday Review* in ⏱️ ${formatTime(minutes)}!\n\n` +
        `🎯 ${ANSWER_LABEL[type]}: *${plural(points, "point")}*\n\n` +
        `${verseBlock(review.verse)}\n\n` +
        `📊 Season total: *${plural(p.points, "point")}*` +
        (s.today && !s.winner && !s.revealed
          ? "\n\n☀️ This morning's puzzle is still open!\n_Send !today to see it_"
          : ""),
      mentions: [senderId],
    },
    cheer: { name: senderName, ref: formatRef(review.verse) },
  };
}

// First correct answer to Emoji Bible
export function winEmoji(
  s: State,
  game: EmojiGame,
  senderId: string,
  senderName: string,
  sentAt: number
): Reply {
  const minutes = Math.max(0, (sentAt - game.postedAt) / 60_000);
  const p = getPlayer(s, senderId, senderName, sentAt);
  const before = badgesOf(p);
  p.points += EMOJI_POINTS;
  p.weekPoints += EMOJI_POINTS;
  p.emojiWins += 1;
  tracking(s, sentAt).events.push({ day: dayKey(sentAt), game: "emoji", id: senderId, points: EMOJI_POINTS });
  game.winner = { id: senderId, name: senderName, points: EMOJI_POINTS, minutes };
  game.closed = true;
  state.save(s);
  return {
    kind: "win",
    text:
      `🎉 ${tag(senderId)} *got it* in ⏱️ ${formatTime(minutes)}! ${game.emoji}\n\n` +
      `😀 It's *${game.story}*` +
      (game.reference ? ` (📖 ${game.reference})` : "") +
      "\n" +
      `✨ *+${plural(EMOJI_POINTS, "point")}*` +
      newsLines(p, before),
    mentions: [senderId],
  };
}

// First correct answer to the Bible Riddle
export function winRiddle(
  s: State,
  riddle: RiddleGame,
  senderId: string,
  senderName: string,
  sentAt: number
): Reply {
  const minutes = Math.max(0, (sentAt - riddle.postedAt) / 60_000);
  const p = getPlayer(s, senderId, senderName, sentAt);
  const before = badgesOf(p);
  p.points += RIDDLE_POINTS;
  p.weekPoints += RIDDLE_POINTS;
  p.riddleWins += 1;
  tracking(s, sentAt).events.push({
    day: dayKey(sentAt),
    game: "riddle",
    id: senderId,
    points: RIDDLE_POINTS,
  });
  riddle.winner = { id: senderId, name: senderName, points: RIDDLE_POINTS, minutes };
  riddle.closed = true;
  state.save(s);
  return {
    kind: "win",
    text:
      `🧩 ${tag(senderId)} *solved the riddle* in ⏱️ ${formatTime(minutes)}!\n\n` +
      `💡 It's *${riddleAnswer(riddle)}*` +
      (riddle.reference ? ` (📖 ${riddle.reference})` : "") +
      "\n" +
      `✨ *+${plural(RIDDLE_POINTS, "point")}*` +
      newsLines(p, before),
    mentions: [senderId],
  };
}

// Correct, but someone already won. The next 3 people get +1; after that it's just a well done
// (both count for their streak), so copying the answer from the chat isn't worth much.
export function lateAnswer(s: State, senderId: string, senderName: string, sentAt: number): Reply | null {
  const winner = s.winner;
  if (!winner || !s.today || senderId === winner.id || s.lateSolvers.includes(senderId)) return null;
  s.lateSolvers.push(senderId);
  const spot = s.lateSolvers.length;
  const firstBy = `🏃💨 ${tag(winner.id)} got it first today`;

  const p = getPlayer(s, senderId, senderName, sentAt);
  const before = badgesOf(p);
  recordSolve(p, s.today.postedAt); // every correct answer keeps the streak going

  tracking(s, sentAt).events.push({
    day: dayKey(sentAt),
    game: "late",
    id: senderId,
    points: spot > LATE_SPOTS ? 0 : LATE_POINTS,
    ref: formatRef(s.today),
    book: s.today.book,
  });
  if (spot > LATE_SPOTS) {
    state.save(s);
    return {
      kind: "late",
      text:
        `✅ Correct, ${tag(senderId)}! 👏 All ${LATE_SPOTS} bonus spots are taken today.\n${firstBy}` +
        newsLines(p, before),
      mentions: [senderId, winner.id],
    };
  }

  p.points += LATE_POINTS;
  p.weekPoints += LATE_POINTS;
  state.save(s);
  return {
    kind: "late",
    text:
      `✅ Correct, ${tag(senderId)}! *+${plural(LATE_POINTS, "point")}* (bonus spot ${spot} of ${LATE_SPOTS}) 👏\n${firstBy}` +
      newsLines(p, before),
    mentions: [senderId, winner.id],
  };
}
