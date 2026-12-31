// Looks up which words the King James Version uses in the chapters a sheet Reference points to.
// Only code reads this: the AI is never shown the passage, because it would give the answer away.
import fs from "node:fs";
import path from "node:path";
import { findBook } from "./domain/matching";
import { keyWords, type Chapter, type Passage } from "./domain/words";
import { errorKind, logger } from "./logger";
import type { Book } from "./types";

// Every chapter as one line of its different words, with names capitalised (scripts/build-bible-words.ts)
type Words = Record<Book, string[]>;
let bible: { words: Words; allNames: Set<string>; weight: Passage["weight"] } | null = null;

const namesIn = (line: string): string[] => keyWords((line.match(/\b[A-Z][a-z]+/g) ?? []).join(" "));

function load() {
  if (bible) return bible;
  // The same path from src/ and from dist/
  const file = path.join(__dirname, "../assets/kjv-words.json");
  const words = JSON.parse(fs.readFileSync(file, "utf8")) as Words;
  const chapters = Object.values(words).flat();
  const seenIn = new Map<string, number>(); // in how many chapters
  for (const line of chapters)
    for (const w of new Set(keyWords(line))) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  const weight = (word: string) => Math.log(chapters.length / (seenIn.get(word) ?? chapters.length));
  return (bible = { words, allNames: new Set(chapters.flatMap(namesIn)), weight });
}

// "Genesis 40", "Jonah 1-2", "Judges 13:1-16:31", "Matthew 14:13-21; Mark 6:30-44" -> the chapters
export function chaptersOf(reference: string): Chapter[] {
  const { words } = load();
  const found: Chapter[] = [];
  let book: Book | null = null;
  for (const part of reference.split(/[;,&]|\band\b/i)) {
    const m =
      /^\s*((?:[1-3]\s*)?[a-z][a-z .]*?)?[\s.]*(?:(\d+)(:\d+)?(?:\s*[-–—]\s*(\d+)(:\d+)?)?.*)?$/i.exec(part);
    if (!m) continue;
    const [, name, from, verse, to, toVerse] = m;
    if (name) book = findBook(name.replace(/\./g, ""));
    if (!book || (!name && !verse && found.length > 0 && /:/.test(reference))) continue; // "John 3:16, 18"
    const last = words[book].length;
    const first = from ? Number(from) : 1;
    // After a verse, a plain number is another verse: "6:30-44" is all in chapter 6
    const end = !from ? last : to && (!verse || toVerse) ? Number(to) : first;
    for (let chapter = first; chapter <= Math.min(end, last); chapter++) found.push({ book, chapter });
  }
  return found;
}

const cache = new Map<string, Passage | null>();

// null when there's no usable reference; the game then runs without the passage checks
export function passageOf(reference: string | undefined): Passage | null {
  if (!reference) return null;
  const known = cache.get(reference);
  if (known !== undefined) return known;
  let passage: Passage | null = null;
  try {
    const { words, allNames, weight } = load();
    const chapters = chaptersOf(reference);
    const lines = chapters.map(c => words[c.book as Book][c.chapter - 1] ?? "");
    if (chapters.length)
      passage = {
        chapters,
        words: new Set(lines.flatMap(keyWords)),
        names: new Set(lines.flatMap(namesIn)),
        allNames,
        weight,
      };
  } catch (error) {
    logger.error({ event: "bible_words_failed", error: errorKind(error) });
  }
  cache.set(reference, passage);
  return passage;
}
