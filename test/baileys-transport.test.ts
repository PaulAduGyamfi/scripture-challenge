import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBaileysTransport, toStoredId, toWhatsAppId } from "../src/transport/baileys";
import type { IncomingMessage } from "../src/transport/types";

type Listener = (arg: unknown) => void;
const bl = vi.hoisted(() => ({
  sockets: [] as {
    on: Map<string, Listener>;
    sendMessage: ReturnType<typeof vi.fn>;
    sendPresenceUpdate: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
    config: Record<string, unknown>;
  }[],
  qr: vi.fn(),
  saveCreds: vi.fn(),
}));
vi.mock("qrcode-terminal", () => ({ default: { generate: bl.qr } }));
vi.mock("@whiskeysockets/baileys", () => ({
  DisconnectReason: {
    connectionClosed: 428,
    connectionLost: 408,
    connectionReplaced: 440,
    loggedOut: 401,
    restartRequired: 515,
    multideviceMismatch: 411,
    forbidden: 403,
  },
  jidNormalizedUser: (jid: string) => jid.replace(/:\d+@/, "@"),
  useMultiFileAuthState: async () => ({ state: { creds: {} }, saveCreds: bl.saveCreds }),
  makeWASocket: (config: Record<string, unknown>) => {
    const on = new Map<string, Listener>();
    const sock = {
      on,
      config,
      sendMessage: vi.fn(),
      sendPresenceUpdate: vi.fn(),
      end: vi.fn(),
      ev: { on: (event: string, listener: Listener) => on.set(event, listener) },
    };
    bl.sockets.push(sock);
    return sock;
  },
}));

const last = () => bl.sockets.at(-1)!;
const closed = (statusCode?: number) => ({
  connection: "close",
  lastDisconnect: { error: statusCode ? { output: { statusCode } } : new Error("dropped") },
});

beforeEach(() => {
  bl.sockets.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function started() {
  const transport = createBaileysTransport();
  const messages = vi.fn<(msg: IncomingMessage) => void>();
  transport.onMessage(messages);
  await transport.start();
  return { transport, messages };
}

const groupMessage = (over: Record<string, unknown> = {}) => ({
  key: { remoteJid: "1-2@g.us", participant: "233:5@s.whatsapp.net", id: "ABC", fromMe: false },
  message: { conversation: " hi " },
  messageTimestamp: 5,
  pushName: "Ama",
  ...over,
});

it("keeps the ID formats scores are already stored under", () => {
  expect(toStoredId("233:5@s.whatsapp.net")).toBe("233@c.us");
  expect(toStoredId("99@lid")).toBe("99@lid");
  expect(toStoredId("1-2@g.us")).toBe("1-2@g.us");
  expect(toWhatsAppId("233@c.us")).toBe("233@s.whatsapp.net");
  expect(toWhatsAppId("99@lid")).toBe("99@lid");
});

it("turns a live message into the bot's own shape", async () => {
  const { messages } = await started();
  last().on.get("messages.upsert")!({ type: "notify", messages: [groupMessage()] });
  const msg = messages.mock.calls[0]![0];
  expect(msg).toMatchObject({
    chatId: "1-2@g.us",
    senderId: "233@c.us",
    fromMe: false,
    body: " hi ",
    sentAt: 5_000,
    id: "ABC",
    ref: "ABC",
  });
  await expect(msg.senderName()).resolves.toBe("Ama");
  await msg.showTyping();
  expect(last().sendPresenceUpdate).toHaveBeenCalledWith("composing", "1-2@g.us");
});

it("reads captions and replies, and flags the bot's own messages", async () => {
  const { messages } = await started();
  last().on.get("messages.upsert")!({
    type: "notify",
    messages: [
      groupMessage({ message: { extendedTextMessage: { text: "John 3:16" } } }),
      groupMessage({
        key: { remoteJid: "1-2@g.us", id: "ME", fromMe: true },
        message: { conversation: "!today" },
      }),
    ],
  });
  expect(messages.mock.calls.map(([m]) => [m.body, m.fromMe, m.senderId])).toEqual([
    ["John 3:16", false, "233@c.us"],
    ["!today", true, undefined],
  ]);
});

it("skips history, reactions and protocol messages, so a reconnect can't replay answers", async () => {
  const { messages } = await started();
  const upsert = last().on.get("messages.upsert")!;
  upsert({ type: "append", messages: [groupMessage()] });
  upsert({ type: "notify", messages: [groupMessage({ message: { reactionMessage: { text: "👏" } } })] });
  upsert({ type: "notify", messages: [groupMessage({ message: { protocolMessage: {} } })] });
  upsert({ type: "notify", messages: [groupMessage({ message: undefined })] });
  expect(messages).not.toHaveBeenCalled();
  expect(last().config).toMatchObject({ syncFullHistory: false, markOnlineOnConnect: false });
  expect((last().config.shouldSyncHistoryMessage as () => boolean)()).toBe(false);
});

it("sends text with mentions and quotes in Baileys' own formats", async () => {
  const { transport } = await started();
  const raw = groupMessage();
  last().on.get("messages.upsert")!({ type: "notify", messages: [raw] });
  await transport.sendMessage("1-2@g.us", "hi", { mentions: ["233@c.us", "99@lid"], quote: "ABC" });
  await transport.sendMessage("1-2@g.us", "bye", { quote: "GONE" });
  expect(last().sendMessage.mock.calls).toEqual([
    ["1-2@g.us", { text: "hi", mentions: ["233@s.whatsapp.net", "99@lid"] }, { quoted: raw }],
    ["1-2@g.us", { text: "bye" }, undefined],
  ]);
});

it("reacts to a recent message and quietly skips one it no longer has", async () => {
  const { transport } = await started();
  const raw = groupMessage();
  last().on.get("messages.upsert")!({ type: "notify", messages: [raw] });
  await transport.react("ABC", "👏");
  await transport.react("GONE", "👏");
  expect(last().sendMessage.mock.calls).toEqual([["1-2@g.us", { react: { text: "👏", key: raw.key } }]]);
});

it("keeps only the most recent 500 messages", async () => {
  const { transport } = await started();
  const many = Array.from({ length: 501 }, (_, i) =>
    groupMessage({ key: { remoteJid: "1-2@g.us", id: `M${i}`, fromMe: false } })
  );
  last().on.get("messages.upsert")!({ type: "notify", messages: many });
  await transport.react("M0", "👏");
  await transport.react("M500", "👏");
  expect(last().sendMessage).toHaveBeenCalledOnce();
});

it("shows the login QR code and saves the login", async () => {
  await started();
  last().on.get("connection.update")!({ qr: "QR-DATA" });
  expect(bl.qr).toHaveBeenCalledWith("QR-DATA", { small: true });
  expect(last().on.get("creds.update")).toBe(bl.saveCreds);
});

it("reports CONNECTED only while the socket is open, and fires ready again after a reconnect", async () => {
  const { transport } = await started();
  const ready = vi.fn();
  transport.onReady(ready);
  const disconnected = vi.fn();
  transport.onDisconnected(disconnected);
  await expect(transport.getState()).resolves.toBe("CONNECTING");
  last().on.get("connection.update")!({ connection: "open" });
  await expect(transport.getState()).resolves.toBe("CONNECTED");

  last().on.get("connection.update")!(closed(515)); // the routine restart after scanning the QR code
  await expect(transport.getState()).resolves.toBe("CONNECTING");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(bl.sockets).toHaveLength(2);
  last().on.get("connection.update")!({ connection: "open" });
  expect(ready).toHaveBeenCalledTimes(2);
  expect(disconnected).not.toHaveBeenCalled();
});

it("backs off between reconnects and ignores events from a replaced socket", async () => {
  await started();
  const first = last();
  first.on.get("connection.update")!(closed());
  await vi.advanceTimersByTimeAsync(1_000);
  last().on.get("connection.update")!(closed(408));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(bl.sockets).toHaveLength(2); // the second wait is 2 seconds
  await vi.advanceTimersByTimeAsync(1_000);
  expect(bl.sockets).toHaveLength(3);
  first.on.get("connection.update")!(closed(408)); // stale: must not start another reconnect
  await vi.advanceTimersByTimeAsync(60_000);
  expect(bl.sockets).toHaveLength(3);
});

it.each([401, 440, 403, 411])("hands a fatal close (%i) to the bot instead of reconnecting", async code => {
  const { transport } = await started();
  const disconnected = vi.fn();
  transport.onDisconnected(disconnected);
  last().on.get("connection.update")!(closed(code));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(bl.sockets).toHaveLength(1);
  expect(disconnected).toHaveBeenCalledWith(`WhatsApp closed the session (${code})`);
  expect(transport.isGone({ output: { statusCode: code } })).toBe(true);
});

it("treats other errors as passing, and stops for good on stop()", async () => {
  const { transport } = await started();
  expect(transport.isGone({ output: { statusCode: 408 } })).toBe(false);
  expect(transport.isGone(new Error("detached Frame"))).toBe(false);
  await transport.stop();
  expect(last().end).toHaveBeenCalled();
  last().on.get("connection.update")!(closed());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(bl.sockets).toHaveLength(1);
  await expect(transport.getState()).resolves.toBe("CLOSED");
});

it("refuses to send before it has connected", async () => {
  await expect(createBaileysTransport().sendMessage("1-2@g.us", "hi")).rejects.toThrow(/isn't connected/);
});
