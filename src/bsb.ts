// Loads the bundled Berean Standard Bible (public domain) for !ask, once. Built by scripts/build-bsb.ts.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Bible } from "./domain/bible";
import { logger, errorKind } from "./logger";
import { BOOKS } from "./types";

// The same path from src/ (tsx) and from dist/ (the built bot)
export const BSB_FILE = path.join(__dirname, "..", "assets", "bible", "bsb.json.gz");

let cached: Bible | null | undefined;

// Null when the file is missing or damaged: !ask then stays off and the games carry on
export function loadBsb(file = BSB_FILE): Bible | null {
  if (file === BSB_FILE && cached !== undefined) return cached;
  let bible: Bible | null = null;
  try {
    const data: unknown = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8"));
    const books = data as Record<string, unknown>;
    if (!data || typeof data !== "object" || !BOOKS.every(b => Array.isArray(books[b])))
      throw new Error("not a whole Bible");
    bible = data as Bible;
  } catch (err) {
    logger.warn({ event: "bsb_unavailable", error: errorKind(err) }, "Couldn't load the Bible for !ask");
  }
  if (file === BSB_FILE) cached = bible;
  return bible;
}
