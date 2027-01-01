// Shared by the game (core.ts, answers.ts) and the read-only replies (replies.ts)
import { formatRef, makeAcronym } from "./domain/matching";
import type { RiddleGame, WordSearch } from "./state";
import type { Scripture } from "./types";

// A message that @mentions people: bot.ts passes `mentions` to WhatsApp so the tags ping
export interface Post {
  text: string;
  mentions: string[]; // WhatsApp IDs of everyone tagged in text
}

// What handleMessage hands back to bot.ts
export type Reply =
  | (Post & { kind: "win" | "late" | "onTrack" }) // late: correct after the winner; onTrack: part of it
  | { kind: "react"; emoji: string }; // no message, just an emoji on theirs (🤔 wrong, 👏 right but late)

// "123456@c.us" -> "@123456", which WhatsApp shows as the person's name
export const tag = (id: string) => `@${id.split("@")[0]}`;

// Every reply tags the person it answers: "@Ama 📋 Commands...".
// Replies that already tag them (like !me) are left alone, so nobody is tagged twice.
export function replyTo(senderId: string, out: string | Post): Post {
  const post = typeof out === "string" ? { text: out, mentions: [] } : out;
  if (post.mentions.includes(senderId)) return post;
  return { text: `${tag(senderId)} ${post.text}`, mentions: [senderId, ...post.mentions] };
}

export function formatTime(minutes: number): string {
  if (minutes < 1) return `${Math.max(1, Math.round(minutes * 60))} sec`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  return `${Math.floor(minutes / 60)} hr ${Math.round(minutes % 60)} min`;
}

// "1 Kings 15:5 (ESV)"
export function fullRef(v: Scripture): string {
  return formatRef(v) + (v.translation ? ` (${v.translation})` : "");
}

// The verse as it appears in every message: the reference in bold, then the text as a quote
//   📖 *John 3:16 (KJV)*
//   > For God so loved the world...
export function verseBlock(v: Scripture): string {
  const quote = v.text
    .split("\n")
    .map(line => `> ${line}`)
    .join("\n");
  return `📖 *${fullRef(v)}*\n${quote}`;
}

// "1 point", "2 points"
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const puzzleOf = (v: Scripture) => v.acronym || makeAcronym(v.clue);

// The first listed answer, capitalised: "noah" -> "Noah"
export const riddleAnswer = (r: RiddleGame) => (r.answers[0] ?? "").replace(/^./, c => c.toUpperCase());

export const pick = <T>(items: readonly T[]): T | undefined =>
  items[Math.floor(Math.random() * items.length)];

// ---------- Word Search board ----------
// Nothing can be bold or crossed out inside a monospace block, so found words show in lower case.
// `reveal` marks every word, for the closing post.
const isFound = (g: WordSearch, word: string) => g.found.some(f => f.word === word);

export function wordGrid(g: WordSearch, reveal = false): string {
  const marked = new Set(
    g.words.filter(w => reveal || isFound(g, w.word)).flatMap(w => w.cells.map(([r, c]) => `${r},${c}`))
  );
  const rows = g.grid.map((row, r) =>
    [...row].map((ch, c) => (marked.has(`${r},${c}`) ? ch.toLowerCase() : ch)).join(" ")
  );
  return "```" + rows.join("\n") + "```";
}

// One line per word, longest first, and within a length the found words first. Unfound words of
// one length look the same ("▫️ 5 letters"), so their place gives nothing away (sorting them A to Z
// around a found word would hint at their first letters):
//   ✅ ~SHEPHERD~ · Ama
//   ▫️ 5 letters
export function wordList(g: WordSearch, reveal = false): string {
  const found = (w: string) => (isFound(g, w) ? 0 : 1);
  return [...g.words]
    .sort(
      (a, b) => b.word.length - a.word.length || found(a.word) - found(b.word) || a.word.localeCompare(b.word)
    )
    .map(({ word }) => {
      const f = g.found.find(x => x.word === word);
      if (f) return `✅ ~${word}~ · ${f.name}`;
      return reveal ? `🔸 *${word}*` : `▫️ ${word.length} letters`;
    })
    .join("\n");
}

// "🔎 *Word Search* · 📖 Psalm 23" and the theme in italics
export const wordSearchTitle = (g: WordSearch) =>
  `🔎 *Word Search*${g.reference ? ` · 📖 ${g.reference}` : ""}\n_${g.theme}_`;
