// Picks the WhatsApp library from TRANSPORT (bot.ts reads it). puppeteer is the default.
import { createPuppeteerTransport } from "./puppeteer";
import type { TransportAdapter } from "./types";

export type Loaders = Record<string, () => TransportAdapter>;

const LOADERS: Loaders = {
  puppeteer: createPuppeteerTransport,
  // Loaded only when chosen: Baileys is an ES module, and on a Node version that can't require one,
  // the default transport must still start.
  baileys: () => (require("./baileys") as typeof import("./baileys")).createBaileysTransport(),
};

export function createTransport(name = "puppeteer", loaders: Loaders = LOADERS): TransportAdapter {
  const load = Object.hasOwn(loaders, name) ? loaders[name] : undefined;
  if (!load) throw new Error(`TRANSPORT must be one of: ${Object.keys(loaders).join(", ")}`);
  return load();
}
