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

it("sends text with WhatsApp's own option names", async () => {
  const transport = createPuppeteerTransport();
  await transport.sendMessage("1@g.us", "hi", { mentions: ["2@lid"], quote: "ref" });
  await transport.sendMessage("1@g.us", "hi", { mentions: [] });
  expect(wa.sendMessage.mock.calls).toEqual([
    ["1@g.us", "hi", { mentions: ["2@lid"], quotedMessageId: "ref" }],
    ["1@g.us", "hi", { mentions: [] }],
  ]);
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

it("knows when the bot is @mentioned", () => {
  const mention = (mentionedIds: unknown[] | undefined) => {
    const msg = receive({ mentionedIds });
    wa.client.info = { wid: { _serialized: "9@c.us" } };
    return msg.mentionsMe;
  };
  expect(mention(["2@lid", "9@c.us"])).toBe(true);
  expect(mention([{ _serialized: "9@c.us" }])).toBe(true);
  expect(mention(["2@lid"])).toBe(false);
  expect(mention(undefined)).toBe(false);
  expect(receive({ mentionedIds: ["9@c.us"] }).mentionsMe).toBe(false); // not logged in yet
});

it("gives the text of the bot's own message being replied to, and nothing else", async () => {
  const quoting = (quoted: unknown) => receive({ hasQuotedMsg: true, getQuotedMessage: async () => quoted });
  await expect(quoting({ fromMe: true, body: "an answer" }).quotedFromMe()).resolves.toBe("an answer");
  await expect(quoting({ fromMe: false, body: "Ama's message" }).quotedFromMe()).resolves.toBeUndefined();
  await expect(receive({ hasQuotedMsg: false }).quotedFromMe()).resolves.toBeUndefined();
});
