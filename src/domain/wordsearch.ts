// ---------- Word Search ----------
// The 2 PM letter grid: placing the hidden words, and which one a message finds.

export const GRID_SIZE = 10; // 10 letters with spaces between them fit a phone screen in monospace
export type Cell = [row: number, col: number];
export interface Placed {
  word: string; // upper case: "SHEPHERD"
  cells: Cell[];
}

// Forwards only (across, down, diagonal), so it's readable on a phone
const DIRECTIONS: readonly Cell[] = [
  [0, 1],
  [1, 0],
  [1, 1],
];
const TRIES_PER_WORD = 200;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

// Places the longest words first, letting words cross where their letters agree. A word that won't
// fit is left out. `random` is passed in so tests get the same grid every time.
export function buildGrid(
  words: readonly string[],
  random: () => number = Math.random
): { grid: string[]; placed: Placed[] } {
  const n = GRID_SIZE;
  const board: (string | null)[][] = Array.from({ length: n }, () => Array<string | null>(n).fill(null));
  const roll = (max: number) => Math.floor(random() * max);
  const placed: Placed[] = [];
  const order = [...new Set(words.map(w => w.toUpperCase()))].sort((a, b) => b.length - a.length);

  for (const word of order) {
    if (word.length > n) continue;
    for (let i = 0; i < TRIES_PER_WORD; i++) {
      const [dr, dc] = DIRECTIONS[roll(DIRECTIONS.length)]!;
      const row = roll(n - dr * (word.length - 1));
      const col = roll(n - dc * (word.length - 1));
      const cells = [...word].map((_, k): Cell => [row + dr * k, col + dc * k]);
      if (cells.every(([r, c], k) => board[r]![c] === null || board[r]![c] === word[k])) {
        cells.forEach(([r, c], k) => (board[r]![c] = word[k]!));
        placed.push({ word, cells });
        break;
      }
    }
  }
  const grid = board.map(row => row.map(ch => ch ?? LETTERS[roll(LETTERS.length)]).join(""));
  return { grid, placed };
}

// Words that may sit around a find without making it chat: "Found LOVE!", "it's GRACE"
const FILLER = new Set(["I", "FOUND", "GOT", "IT", "ITS", "IS", "AND", "THE", "A"]);
export const MAX_GUESS_WORDS = 12;

export type WordGuess = { word: string; others: boolean } | "already" | null;

// The word a message finds: the first hidden word in it nobody has found yet. A message counts only
// when every word in it is a hidden word or filler, so "I love this verse" doesn't find LOVE.
// `others` says it held more unfound words, which don't count: one word per message.
export function guessedWord(text: string, words: readonly string[], found: readonly string[]): WordGuess {
  const tokens = text
    .toUpperCase()
    .replace(/['’]/g, "")
    .split(/[^A-Z]+/)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_GUESS_WORDS) return null;
  const hidden = new Set(words);
  if (!tokens.every(t => hidden.has(t) || FILLER.has(t))) return null;
  const guesses = [...new Set(tokens.filter(t => hidden.has(t)))];
  if (guesses.length === 0) return null;
  const fresh = guesses.filter(g => !found.includes(g));
  if (fresh.length === 0) return "already";
  return { word: fresh[0]!, others: fresh.length > 1 };
}
