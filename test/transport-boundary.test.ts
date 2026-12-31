import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// Changing WhatsApp libraries should mean changing one adapter, so nothing else may load this one.
const SRC = path.join(process.cwd(), "src");
const LIBRARY = /["'](?:whatsapp-web\.js|puppeteer(?:-core)?|qrcode-terminal)["']/;
const TYPE_ONLY = /^import type [^;]*;$/gm; // erased when compiled

it("only src/transport/puppeteer.ts loads the WhatsApp library", () => {
  const files = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts"));
  const read = (file: string) => fs.readFileSync(path.join(SRC, file), "utf8");
  expect(files.filter(f => LIBRARY.test(read(f).replace(TYPE_ONLY, "")))).toEqual([
    path.join("transport", "puppeteer.ts"),
  ]);
  expect(files.filter(f => LIBRARY.test(read(f)))).toEqual([path.join("transport", "puppeteer.ts")]);
});
