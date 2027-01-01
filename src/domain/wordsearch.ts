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
const GRID_ATTEMPTS = 20; // whole-grid retries when a word didn't fit
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

// Places the longest words first. Words may cross where their letters agree, but never sit entirely
// on letters already placed (KING inside KINGDOM would turn lower case when KINGDOM is found). If a
// word won't fit, the whole grid is tried again, keeping the try that placed the most words; a word
// that still won't fit is left out. `random` is passed in so tests get the same grid every time.
export function buildGrid(
  words: readonly string[],
  random: () => number = Math.random
): { grid: string[]; placed: Placed[] } {
  const roll = (max: number) => Math.floor(random() * max);
  const order = [...new Set(words.map(w => w.toUpperCase()))]
    .filter(w => w.length <= GRID_SIZE)
    .sort((a, b) => b.length - a.length);

  let best = placeWords(order, roll);
  for (let i = 1; i < GRID_ATTEMPTS && best.placed.length < order.length; i++) {
    const next = placeWords(order, roll);
    if (next.placed.length > best.placed.length) best = next;
  }
  const grid = best.board.map(row => row.map(ch => ch ?? LETTERS[roll(LETTERS.length)]).join(""));
  return { grid, placed: best.placed };
}

function placeWords(order: readonly string[], roll: (max: number) => number) {
  const n = GRID_SIZE;
  const board: (string | null)[][] = Array.from({ length: n }, () => Array<string | null>(n).fill(null));
  const placed: Placed[] = [];
  for (const word of order) {
    for (let i = 0; i < TRIES_PER_WORD; i++) {
      const [dr, dc] = DIRECTIONS[roll(DIRECTIONS.length)]!;
      const row = roll(n - dr * (word.length - 1));
      const col = roll(n - dc * (word.length - 1));
      const cells = [...word].map((_, k): Cell => [row + dr * k, col + dc * k]);
      const fits = cells.every(([r, c], k) => board[r]![c] === null || board[r]![c] === word[k]);
      if (fits && cells.some(([r, c]) => board[r]![c] === null)) {
        cells.forEach(([r, c], k) => (board[r]![c] = word[k]!));
        placed.push({ word, cells });
        break;
      }
    }
  }
  return { board, placed };
}

// Words that may sit around a find without making it chat: "Found LOVE!", "it's GRACE"
const FILLER = new Set(["I", "FOUND", "GOT", "IT", "ITS", "IS", "AND", "THE", "A"]);
export const MAX_GUESS_WORDS = 12;

export type WordGuess = { word: string; others: boolean } | "already" | null;

const MAX_JOIN = 3; // "Holy Spirit" finds HOLYSPIRIT: up to 3 words typed apart make one hidden word

// The word a message finds: the first hidden word in it nobody has found yet. A message counts only
// when every word in it is a hidden word or filler, so "I love this verse" doesn't find LOVE. Words
// typed with spaces count as one hidden word ("Holy Spirit" for HOLYSPIRIT), the longest join first.
// A hidden word that is also filler (FOUND) counts only when the message holds no other hidden word,
// so "Found sheep" finds SHEEP. `others` says it held more unfound words, which don't count: one word
// per message.
export function guessedWord(text: string, words: readonly string[], found: readonly string[]): WordGuess {
  const tokens = text
    .toUpperCase()
    .replace(/['’]/g, "")
    .split(/[^A-Z]+/)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_GUESS_WORDS) return null;
  const hidden = new Set(words);
  const matches: string[] = [];
  for (let i = 0; i < tokens.length;) {
    const len = [MAX_JOIN, 2, 1].find(
      k => i + k <= tokens.length && hidden.has(tokens.slice(i, i + k).join(""))
    );
    if (len) {
      matches.push(tokens.slice(i, i + len).join(""));
      i += len;
    } else if (FILLER.has(tokens[i]!)) i++;
    else return null;
  }
  const real = matches.filter(m => !FILLER.has(m));
  const guesses = [...new Set(real.length > 0 ? real : matches)];
  if (guesses.length === 0) return null;
  const fresh = guesses.filter(g => !found.includes(g));
  if (fresh.length === 0) return "already";
  return { word: fresh[0]!, others: fresh.length > 1 };
}
