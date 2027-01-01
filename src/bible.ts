// Looks up what the King James Version says in the verses a sheet Reference points to.
// Only code reads this: the AI is never shown the passage, because it would give the answer away.
import fs from "node:fs";
import path from "node:path";
import { findBook } from "./domain/matching";
import { allWords, keyWords, withVerses, type Passage, type Verses } from "./domain/words";
import { errorKind, logger } from "./logger";
import type { Book } from "./types";

// Every chapter as a list of its verses, with names capitalised (scripts/build-bible.ts)
type Text = Record<Book, string[][]>;
let bible: { text: Text; allNames: Set<string>; weight: Passage["weight"] } | null = null;

const namesIn = (line: string): string[] => keyWords((line.match(/\b[A-Z][a-z]+/g) ?? []).join(" "));

function load() {
  if (bible) return bible;
  // The same path from src/ and from dist/
  const file = path.join(__dirname, "../assets/kjv.json");
  const text = JSON.parse(fs.readFileSync(file, "utf8")) as Text;
  const chapters = Object.values(text)
    .flat()
    .map(verses => verses.join(" "));
  const seenIn = new Map<string, number>(); // in how many chapters
  for (const chapter of chapters)
    for (const w of new Set(keyWords(chapter))) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  const weight = (word: string) => Math.log(chapters.length / (seenIn.get(word) ?? chapters.length));
  return (bible = { text, allNames: new Set(chapters.flatMap(namesIn)), weight });
}

// "Genesis 40", "Jonah 1-2", "Judges 13:1-16:31", "Matthew 14:13-21; Mark 6:30-44", "John 3:16, 18"
export function versesOf(reference: string): Verses[] {
  const { text } = load();
  const found: Verses[] = [];
  let book: Book | null = null;
  let chapter = 0; // of the last verse, for the "18" in "John 3:16, 18"
  for (const part of reference.split(/[;,&]|\band\b/i)) {
    const m =
      /^\s*((?:[1-3]\s*)?[a-z][a-z .]*?)?[\s.]*(?:(\d+)(?::(\d+))?[a-z]?(?:\s*[-–—]\s*(\d+)(?::(\d+))?)?.*)?$/i.exec(
        part
      );
    if (!m) continue;
    const [, name, a, b, c, d] = m;
    if (name) {
      book = findBook(name.replace(/\./g, ""));
      chapter = 0;
    }
    if (!book || (!name && !a)) continue;
    const chapters = text[book];
    const num = (n: string | undefined) => (n ? Number(n) : undefined);
    const add = (n: number, from?: number, to?: number) => {
      const length = chapters[n - 1]?.length;
      if (!book || !length || (from && from > length)) return;
      found.push(
        from ? { book, chapter: n, from, to: Math.min(to ?? length, length) } : { book, chapter: n }
      );
    };
    if (!a) for (let n = 1; n <= chapters.length; n++) add(n);
    else if (!b && chapter && !name) add(chapter, Number(a), num(c) ?? Number(a));
    else if (!b) for (let n = Number(a); n <= Math.min(num(c) ?? Number(a), chapters.length); n++) add(n);
    else {
      const last = d ? Number(c) : Number(a); // after a verse, a plain number is another verse
      for (let n = Number(a); n <= Math.min(last, chapters.length); n++)
        add(n, n === Number(a) ? Number(b) : 1, n < last ? undefined : (num(d) ?? num(c) ?? Number(b)));
      chapter = last;
    }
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
    const { text, allNames, weight } = load();
    const found = versesOf(reference);
    const chapterOf = (r: Pick<Verses, "book" | "chapter">) => text[r.book as Book][r.chapter - 1] ?? [];
    const verses = found.flatMap(({ book, chapter, from = 1, to }) =>
      chapterOf({ book, chapter })
        .slice(from - 1, to)
        .map((line, i) => ({
          ...{ book, chapter, verse: from + i },
          ...{ all: allWords(line), key: keyWords(line), names: namesIn(line) },
        }))
    );
    if (found.length)
      passage = withVerses(verses, {
        ranges: found.map(r => ({ ...r, length: chapterOf(r).length })),
        broad: found.some(r => !r.from),
        chapterWords: new Set(found.flatMap(r => chapterOf(r).flatMap(keyWords))),
        allNames,
        weight,
      });
  } catch (error) {
    logger.error({ event: "bible_words_failed", error: errorKind(error) });
  }
  cache.set(reference, passage);
  return passage;
}
