// Turns the Berean Standard Bible's published text file into assets/bible/bsb.json.gz, which the bot
// loads for !ask. Run once, by hand, when the BSB text changes:
//   curl -sSL -o /some/dir/bsb.txt https://bereanbible.com/bsb.txt
//   npx tsx scripts/build-bsb.ts /some/dir/bsb.txt
// The BSB is dedicated to the public domain (see the first lines of bsb.txt).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { findBook } from "../src/domain/matching";
import type { Bible } from "../src/domain/bible";
import { BOOKS } from "../src/types";

export const OUT = path.join("assets", "bible", "bsb.json.gz");

// "Genesis 1:1<TAB>In the beginning…" per line, after a few header lines. Verses the BSB leaves out
// (Matthew 17:21 and others) have no text and are stored as null.
export function parseBsb(text: string): Bible {
  const bible: Bible = {};
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = line.match(/^([1-3]?\s?[A-Za-z ]+?) (\d+):(\d+)\t(.*)$/);
    if (!m) continue;
    const book = findBook(m[1]!);
    if (!book) throw new Error(`Unknown book in line: ${line.slice(0, 40)}`);
    const chapters = (bible[book] ??= []);
    const verses = (chapters[Number(m[2])] ??= []);
    verses[Number(m[3])] = m[4]!.trim() || null;
  }
  const missing = BOOKS.filter(b => !bible[b]);
  if (missing.length) throw new Error(`Books missing from the BSB file: ${missing.join(", ")}`);
  return bible;
}

if (process.argv[1] && path.basename(process.argv[1]) === "build-bsb.ts") {
  const source = process.argv[2];
  if (!source) throw new Error("Usage: npx tsx scripts/build-bsb.ts path/to/bsb.txt");
  const bible = parseBsb(fs.readFileSync(source, "utf8"));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(bible), { level: 9 }));
  const verses = Object.values(bible).flat().flat().filter(Boolean).length;
  console.log(`Wrote ${OUT}: ${verses} verses, ${fs.statSync(OUT).size} bytes`);
}
