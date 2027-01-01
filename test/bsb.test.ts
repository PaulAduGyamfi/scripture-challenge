import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { loadBsb } from "../src/bsb";
import {
  citationsIn,
  overlaps,
  parseCitation,
  verseText,
  type Bible,
  type VerseRef,
} from "../src/domain/bible";
import { parseBsb } from "../scripts/build-bsb";
import { BOOKS } from "../src/types";

const ref = (
  book: VerseRef["book"],
  chapter: number,
  verseStart: number,
  verseEnd = verseStart
): VerseRef => ({
  book,
  chapter,
  verseStart,
  verseEnd,
});

describe("parseCitation", () => {
  it.each([
    ["John 11:35", ref("John", 11, 35)],
    ["1 Corinthians 13:4-7", ref("1 Corinthians", 13, 4, 7)],
    ["Psalm 23:1–3", ref("Psalms", 23, 1, 3)],
    ["  rom 8:28 ", ref("Romans", 8, 28)],
  ])("reads %j", (raw, expected) => {
    expect(parseCitation(raw)).toEqual(expected);
  });

  it.each(["John", "John 3", "Hezekiah 1:1", "John 3:16-10", "John 1:1-200", "John 0:1", "see John 3:16"])(
    "refuses %j",
    raw => {
      expect(parseCitation(raw)).toBeNull();
    }
  );
});

describe("verseText", () => {
  const bible: Bible = {
    John: [[], [], [], [null, "a", "b", "c", "d", "e"]],
    Matthew: [[], [null, "x", null]],
  };

  it("quotes one verse or a short range", () => {
    expect(verseText(bible, ref("John", 3, 2))).toBe("b");
    expect(verseText(bible, ref("John", 3, 1, 3))).toBe("a b c");
  });

  it("cuts a long range after 3 verses", () => {
    expect(verseText(bible, ref("John", 3, 1, 5))).toBe("a b c …");
  });

  it("refuses verses that don't exist or have no text", () => {
    expect(verseText(bible, ref("John", 3, 37))).toBeNull(); // past the chapter's end
    expect(verseText(bible, ref("John", 3, 4, 6))).toBeNull(); // the range runs past it
    expect(verseText(bible, ref("John", 9, 1))).toBeNull(); // no such chapter
    expect(verseText(bible, ref("Matthew", 1, 2))).toBeNull(); // left out of the BSB
    expect(verseText(bible, ref("Jude", 1, 1))).toBeNull(); // no such book here
  });
});

describe("references in text", () => {
  it("knows when two references share a verse", () => {
    expect(overlaps(ref("John", 3, 14, 17), ref("John", 3, 16))).toBe(true);
    expect(overlaps(ref("John", 3, 14, 15), ref("John", 3, 16))).toBe(false);
    expect(overlaps(ref("John", 3, 16), ref("John", 4, 16))).toBe(false);
  });

  it("finds every reference an answer names", () => {
    expect(citationsIn("As John 11:35 and 1 Corinthians 13:4-7 show, and Song of Solomon 2:1.")).toEqual([
      ref("John", 11, 35),
      ref("1 Corinthians", 13, 4, 7),
      ref("Song of Solomon", 2, 1),
    ]);
    expect(citationsIn("Meet at 5:30 on Sunday")).toEqual([]);
  });
});

describe("the bundled BSB", () => {
  it("loads, with the verses !ask quotes", () => {
    const bible = loadBsb()!;
    expect(verseText(bible, ref("John", 11, 35))).toBe("Jesus wept.");
    expect(verseText(bible, ref("Genesis", 1, 1))).toBe(
      "In the beginning God created the heavens and the earth."
    );
    expect(verseText(bible, ref("Matthew", 17, 21))).toBeNull(); // a verse the BSB leaves out
    expect(verseText(bible, ref("John", 3, 37))).toBeNull();
  });

  it("is null when the file is missing or isn't a whole Bible, so !ask stays off", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bsb-"));
    const partial = path.join(dir, "partial.json.gz");
    fs.writeFileSync(partial, zlib.gzipSync(JSON.stringify({ John: [] })));
    expect(loadBsb(path.join(dir, "missing.json.gz"))).toBeNull();
    expect(loadBsb(partial)).toBeNull();
  });
});

describe("scripts/build-bsb", () => {
  it("reads the published text file, with left-out verses as null", () => {
    const lines = BOOKS.map(b => `${b === "Psalms" ? "Psalm" : b} 1:1\tFirst verse of ${b}.`);
    const text = `\uFEFFThe Holy Bible…\t\r\nVerse\tBerean Standard Bible\r\n${lines.join("\r\n")}\r\nMatthew 17:21\t\r\n`;
    const bible = parseBsb(text);
    expect(verseText(bible, ref("Psalms", 1, 1))).toBe("First verse of Psalms.");
    expect(bible.Matthew?.[17]?.[21]).toBeNull();
  });

  it("refuses a file with books missing", () => {
    expect(() => parseBsb("Verse\tBerean Standard Bible\nJohn 11:35\tJesus wept.\n")).toThrow(/missing/);
  });
});
