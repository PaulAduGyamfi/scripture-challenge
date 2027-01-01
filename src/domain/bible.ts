// Bible references the AI cites, checked against the bundled BSB, and the verse text the bot quotes.
// The AI never writes scripture itself: code looks every verse up (ADR 0002).
import type { Book } from "../types";
import { findBook, formatRef } from "./matching";

// bible[book][chapter][verse] is the verse text. Index 0 is unused; a verse the BSB leaves out is null.
export type Bible = Partial<Record<Book, (string | null)[][]>>;

export interface VerseRef {
  book: Book;
  chapter: number;
  verseStart: number;
  verseEnd: number;
}

export const MAX_QUOTED_VERSES = 3; // a longer range is quoted up to here, then "…"
const MAX_RANGE = 30; // "John 1:1-200" is not a citation

// "John 11:35", "1 Corinthians 13:4-7", "Psalm 23:1–3". Null for anything else.
export function parseCitation(raw: string): VerseRef | null {
  const m = raw.trim().match(/^(.+?)\.?\s+(\d{1,3})\s*:\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/);
  if (!m) return null;
  const book = findBook(m[1]!);
  const [chapter, verseStart] = [Number(m[2]), Number(m[3])];
  const verseEnd = m[4] ? Number(m[4]) : verseStart;
  if (!book || chapter < 1 || verseStart < 1 || verseEnd < verseStart) return null;
  if (verseEnd - verseStart >= MAX_RANGE) return null;
  return { book, chapter, verseStart, verseEnd };
}

// The text to quote, or null when any verse in the range doesn't exist or has no text in the BSB
export function verseText(bible: Bible, ref: VerseRef): string | null {
  const chapter = bible[ref.book]?.[ref.chapter];
  if (!chapter) return null;
  const verses: string[] = [];
  for (let v = ref.verseStart; v <= ref.verseEnd; v++) {
    const text = chapter[v];
    if (!text) return null;
    verses.push(text);
  }
  const quoted = verses.slice(0, MAX_QUOTED_VERSES).join(" ");
  return verses.length > MAX_QUOTED_VERSES ? `${quoted} …` : quoted;
}

export const citation = (ref: VerseRef) => formatRef(ref);

// True if two references share a verse
export function overlaps(a: VerseRef, b: VerseRef): boolean {
  return (
    a.book === b.book && a.chapter === b.chapter && a.verseStart <= b.verseEnd && b.verseStart <= a.verseEnd
  );
}

// Every "Book chapter:verse" in a piece of text, such as an answer that names its verses. Up to 3 words
// before the numbers are tried, longest first, so "Song of Solomon 2:1" and "As John 11:35" both work.
export function citationsIn(text: string): VerseRef[] {
  const pattern =
    /((?:[1-3]\s)?[A-Za-z]+(?:\s[A-Za-z]+){0,2})\.?\s(\d{1,3}):(\d{1,3})(?:\s?[-–—]\s?(\d{1,3}))?/g;
  const found: VerseRef[] = [];
  for (const m of text.matchAll(pattern)) {
    const words = m[1]!.split(/\s/);
    const verses = `${m[2]}:${m[3]}${m[4] ? `-${m[4]}` : ""}`;
    for (let n = Math.min(4, words.length); n >= 1; n--) {
      const name = words.slice(-n).join(" ");
      if (/^[1-3]$/.test(name)) continue;
      const ref = parseCitation(`${name} ${verses}`);
      if (ref) {
        found.push(ref);
        break;
      }
    }
  }
  return found;
}

// Every chapter a piece of text names, with or without a verse: "Psalm 23", "John chapter 3",
// "Genesis 6:1". The book must start with a capital letter, so "is 3" isn't read as Isaiah 3.
export function chaptersIn(text: string): { book: Book; chapter: number }[] {
  // A lookahead from every word start, so "See 1 Samuel 17" tries "1 Samuel 17" as well as "See 1"
  const pattern = /(?<![A-Za-z0-9])(?=((?:[1-3]\s)?[A-Za-z]+(?:\s[A-Za-z]+){0,3})\.?\s(\d{1,3})\b)/g;
  const found: { book: Book; chapter: number }[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(pattern)) {
    const words = m[1]!.split(/\s/);
    if (words.at(-1)!.toLowerCase() === "chapter") words.pop();
    for (let n = Math.min(4, words.length); n >= 1; n--) {
      const name = words.slice(-n).join(" ");
      if (/^[1-3]$/.test(name) || !/^[A-Z]/.test(name.replace(/^[1-3]\s/, ""))) continue;
      const book = findBook(name);
      if (book) {
        const key = `${book} ${m[2]}`;
        if (!seen.has(key)) found.push({ book, chapter: Number(m[2]) });
        seen.add(key);
        break;
      }
    }
  }
  return found;
}
