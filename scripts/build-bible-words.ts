// Builds assets/kjv-words.json: the different words in each chapter of the King James Version (public domain).
// Only needed to recreate that file. Source: the 66 book files of https://github.com/aruljohn/Bible-kjv (MIT).
// Usage: npx tsx scripts/build-bible-words.ts <folder with Genesis.json, Exodus.json, ...>
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { BOOKS } from "../src/types";

const Source = z.object({
  chapters: z.array(z.object({ verses: z.array(z.object({ text: z.string() })) })),
});
const folder = process.argv[2];
if (!folder) throw new Error("Give the folder with the book files");

const books = BOOKS.map(book => {
  const file = path.join(folder, `${book.replaceAll(" ", "")}.json`);
  const { chapters } = Source.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  return { book, chapters: chapters.map(c => c.verses.map(v => v.text.replace(/['’]s\b/g, ""))) };
});

// A name is always capitalised, and at least once not just because it starts a sentence
const lower = new Set<string>();
const midSentence = new Set<string>();
for (const text of books.flatMap(b => b.chapters.flat())) {
  for (const m of text.matchAll(/[A-Za-z]+/g)) {
    if (/^[a-z]/.test(m[0])) lower.add(m[0]);
    else if (/[a-z,] ?$/.test(text.slice(0, m.index))) midSentence.add(m[0].toLowerCase());
  }
}
const isName = (word: string) => word.length > 1 && midSentence.has(word) && !lower.has(word);

const out = Object.fromEntries(
  books.map(({ book, chapters }) => [
    book,
    chapters.map(verses => {
      const words = new Set((verses.join(" ").match(/[A-Za-z]+/g) ?? []).map(w => w.toLowerCase()));
      return [...words]
        .sort()
        .map(w => (isName(w) ? w[0]!.toUpperCase() + w.slice(1) : w)) // names keep their capital
        .join(" ");
    }),
  ])
);
fs.writeFileSync(path.join(__dirname, "../assets/kjv-words.json"), JSON.stringify(out, null, 1) + "\n");
