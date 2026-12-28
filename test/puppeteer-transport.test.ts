import { beforeEach, expect, it, vi } from "vitest";
import { createPuppeteerTransport } from "../src/transport/puppeteer";
import type { IncomingMessage } from "../src/transport/types";

const wa = vi.hoisted(() => ({
  on: new Map<string, (arg?: unknown) => void>(),
  client: {} as Record<string, unknown>,
  sendMessage: vi.fn(),
  sendReaction: vi.fn(),
  qr: vi.fn(),
}));
vi.mock("qrcode-terminal", () => ({ default: { generate: wa.qr } }));
vi.mock("whatsapp-web.js", () => ({
  Client: class {
    constructor() {
      wa.client = this as unknown as Record<string, unknown>;
    }
    on(event: string, listener: () => void) {
      wa.on.set(event, listener);
    }
    sendMessage = wa.sendMessage;
    sendReaction = wa.sendReaction;
  },
  MessageMedia: class {
    constructor(
      public mimetype: string,
      public data: string,
      public filename: string
    ) {}
  },
  LocalAuth: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  wa.on.clear();
});

function receive(raw: Record<string, unknown>): IncomingMessage {
  const handler = vi.fn<(msg: IncomingMessage) => void>();
  createPuppeteerTransport().onMessage(handler);
  wa.on.get("message")!(raw);
  return handler.mock.calls[0]![0];
}

it("turns a WhatsApp message into the bot's own shape", async () => {
  const msg = receive({
    from: "1@g.us",
    author: "2@lid",
    fromMe: false,
    body: " hi ",
    timestamp: 5,
    id: { id: "ABC", _serialized: "false_1@g.us_ABC" },
    getContact: async () => ({ pushname: "", name: "Ama" }),
  });
  expect(msg).toMatchObject({
    chatId: "1@g.us",
    senderId: "2@lid",
    fromMe: false,
    body: " hi ",
    sentAt: 5_000,
    id: "ABC",
    ref: "false_1@g.us_ABC",
  });
  await expect(msg.senderName()).resolves.toBe("Ama");
});

it("builds the message ID when WhatsApp leaves it out, and admits when it can't", () => {
  expect(receive({ id: { id: "ABC", remote: "1@g.us", participant: "2@lid" } }).ref).toBe(
    "false_1@g.us_ABC_2@lid"
  );
  expect(receive({ id: { id: "ABC" } }).ref).toBeUndefined();
});

it("sends text and images with WhatsApp's own option names", async () => {
  const transport = createPuppeteerTransport();
  await transport.sendMessage("1@g.us", "hi", { mentions: ["2@lid"], quote: "ref" });
  await transport.sendMessage("1@g.us", "hi", { mentions: [] });
  await transport.sendMessage("1@g.us", { mimetype: "image/png", data: "png", filename: "a.png" });
  expect(wa.sendMessage.mock.calls).toEqual([
    ["1@g.us", "hi", { mentions: ["2@lid"], quotedMessageId: "ref" }],
    ["1@g.us", "hi", { mentions: [] }],
    ["1@g.us", expect.objectContaining({ mimetype: "image/png", data: "png", filename: "a.png" }), {}],
  ]);
});

it("offers Chrome for cards only while it's running", () => {
  const raw = { from: "1@g.us" };
  const msg = receive(raw);
  expect(msg.cardTools!()).toBeUndefined();
  Object.assign(wa.client, { pupBrowser: "browser", pupPage: "page" });
  expect(msg.cardTools!()).toEqual({ browser: "browser", source: raw, page: "page" });
});

it("shows the login QR code", () => {
  createPuppeteerTransport();
  wa.on.get("qr")!("code");
  expect(wa.qr).toHaveBeenCalledExactlyOnceWith("code", { small: true });
});

it.each([
  ["Attempted to use detached Frame 'X'", true],
  ["Protocol error: Target closed", true],
  ["Session closed.", true],
  ["Execution context was destroyed", true],
  ["Evaluation failed", false],
])("knows whether %j means Chrome is gone", (text, gone) => {
  const { isGone } = createPuppeteerTransport();
  expect(isGone(new Error(text))).toBe(gone);
  expect(isGone(text)).toBe(false); // not an Error
});
