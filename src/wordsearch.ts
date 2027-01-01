// The 2 PM Word Search: what a find does, and the posts that open and close the game.
// findWord saves state.json, so only decide() calls it, inside the inOrder queue in core.ts (I2).
import { LAST_WORD_BONUS, WORD_POINTS } from "./domain/scoring";
import { plural, tag, wordGrid, wordList, wordSearchTitle, type Reply } from "./format";
import { getPlayer } from "./players";
import { when } from "./schedule";
import * as state from "./state";
import type { State, WordSearch } from "./state";

const BOARD_EVERY = 3; // the updated board comes with every 3rd find, so the chat isn't all grids

export function openingPost(g: WordSearch): string {
  return [
    wordSearchTitle(g),
    "",
    wordGrid(g),
    "",
    `🧩 *${plural(g.words.length, "word")}* are hiding in here`,
    wordList(g),
    "",
    "➡️ ⬇️ ↘️ Across, down or diagonal",
    `💬 One word per message · *+${plural(WORD_POINTS, "pt")}* each`,
    `🏁 Find the last word: *+${LAST_WORD_BONUS} bonus*`,
    `⏳ Until ${when("closeWordSearch")}`,
  ].join("\n");
}

// "🏆 Top finders: Ama 3 · Kofi 2", most words first, ties in the order they started finding
function topFinders(g: WordSearch): string {
  const counts = new Map<string, { name: string; words: number }>();
  for (const f of g.found) {
    const c = counts.get(f.id) ?? { name: f.name, words: 0 };
    c.words += 1;
    counts.set(f.id, c);
  }
  const list = [...counts.values()].sort((a, b) => b.words - a.words);
  return `🏆 Top finders: ${list.map(c => `${c.name} ${c.words}`).join(" · ")}`;
}

// A word nobody had found yet. `others`: the message held more, which don't count.
export function findWord(
  s: State,
  g: WordSearch,
  word: string,
  others: boolean,
  senderId: string,
  senderName: string,
  sentAt: number
): Reply {
  const last = g.found.length + 1 >= g.words.length;
  const points = WORD_POINTS + (last ? LAST_WORD_BONUS : 0);
  const p = getPlayer(s, senderId, senderName, sentAt);
  p.points += points;
  p.weekPoints += points;
  g.found.push({ word, id: senderId, name: senderName, points });
  if (last) g.closed = true;
  state.save(s);

  if (last) {
    return {
      kind: "win",
      text:
        `🏁 ${tag(senderId)} found the last word, *${word}*! *+${plural(WORD_POINTS, "pt")} +${LAST_WORD_BONUS} bonus*\n` +
        `🎉 All ${g.words.length} words found!\n\n${wordGrid(g)}\n\n${wordList(g)}\n\n${topFinders(g)}`,
      mentions: [senderId],
    };
  }
  const n = g.found.length;
  const note = others
    ? `\n☝️ One word per message, so only *${word}* counted. Send the others one at a time!`
    : "";
  const board = n % BOARD_EVERY === 0 ? `\n\n${wordGrid(g)}\n\n${wordList(g)}` : "";
  return {
    kind: "win",
    text:
      `✅ ${tag(senderId)} found *${word}*! *+${plural(WORD_POINTS, "pt")}*${note}\n` +
      `🔎 ${n} of ${g.words.length} found · ${g.words.length - n} to go${board}`,
    mentions: [senderId],
  };
}

// closeWordSearch time, when some words were never found
export function closingPost(g: WordSearch): string {
  const left = g.words.filter(w => !g.found.some(f => f.word === w.word)).map(w => `*${w.word}*`);
  const head =
    g.found.length === 0
      ? "🔎 *Word Search closed!* Nobody found a word 😮"
      : `🔎 *Word Search closed!* ${g.found.length} of ${g.words.length} found\nStill hiding: ${left.join(" · ")}`;
  return [
    head,
    "",
    wordGrid(g, true),
    "",
    wordList(g, true),
    ...(g.found.length ? ["", topFinders(g)] : []),
    "",
    `_New Word Search tomorrow at ${when("wordSearch")}!_ 🙌`,
  ].join("\n");
}
