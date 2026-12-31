import { expect, it, vi } from "vitest";
import { createTransport } from "../src/transport";
import type { TransportAdapter } from "../src/transport/types";

vi.mock("../src/transport/puppeteer", () => ({ createPuppeteerTransport: () => ({ kind: "puppeteer" }) }));

const fake = (kind: string) => () => ({ kind }) as unknown as TransportAdapter;
const loaders = { puppeteer: fake("puppeteer"), baileys: fake("baileys") };

it("uses puppeteer when TRANSPORT isn't set", () => {
  expect(createTransport()).toEqual({ kind: "puppeteer" });
  expect(createTransport(undefined, loaders)).toEqual({ kind: "puppeteer" });
});

it("loads only the library that was chosen", () => {
  const baileys = vi.fn(fake("baileys"));
  const puppeteer = vi.fn(fake("puppeteer"));
  expect(createTransport("baileys", { puppeteer, baileys })).toEqual({ kind: "baileys" });
  expect(puppeteer).not.toHaveBeenCalled();
});

it.each(["chrome", "Baileys", "", "constructor", "toString"])("refuses TRANSPORT=%j", name => {
  expect(() => createTransport(name, loaders)).toThrow("TRANSPORT must be one of: puppeteer, baileys");
});
