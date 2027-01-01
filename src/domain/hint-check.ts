import type { Scripture } from "../types";

function words(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const singular = (word: string) => word.replace(/s$/, "");

// Why a hint would give the verse away, or null if it's safe to post
export function hintProblem(hint: string, verse: Pick<Scripture, "book" | "text">): string | null {
  const used = words(hint);
  if (used.length === 0) return "it is empty";
  if (/\p{N}/u.test(hint)) return "it contains a number";
  // "Psalm" gives away Psalms too; "of" in Song of Solomon gives away nothing
  const book = words(verse.book)
    .filter(w => w.length > 2)
    .map(singular);
  if (used.some(w => book.includes(singular(w)))) return "it names the book";
  const inVerse = new Set(words(verse.text).filter(w => w.length > 3));
  const leaked = used.find(w => inVerse.has(w));
  return leaked ? `it uses "${leaked}", which is in the verse` : null;
}

// The hint to post when the AI can't write a safe one
export function firstWordHint(verse: Pick<Scripture, "clue">): string {
  return `the first word is "${verse.clue.split(/\s+/)[0] ?? ""}"`;
}
