import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// Changing WhatsApp libraries should mean changing one adapter, so nothing else may load one.
const SRC = path.join(process.cwd(), "src");
const files = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts"));
const read = (file: string) => fs.readFileSync(path.join(SRC, file), "utf8");
// An import, export or require of the module, not a mention in a string or comment
const loads = (module: string) => new RegExp(`(?:from|import|require\\()\\s*["'](?:${module})["']`);
const loading = (module: string) => files.filter(f => loads(module).test(read(f))).sort();

it.each([
  ["whatsapp-web.js", "whatsapp-web\\.js|puppeteer(?:-core)?", ["puppeteer.ts"]],
  ["Baileys", "@whiskeysockets/baileys", ["baileys.ts"]],
  ["the QR code printer", "qrcode-terminal", ["baileys.ts", "puppeteer.ts"]],
])("only its adapter loads %s", (_name, module, adapters) => {
  expect(loading(module)).toEqual(adapters.map(f => path.join("transport", f)));
});
