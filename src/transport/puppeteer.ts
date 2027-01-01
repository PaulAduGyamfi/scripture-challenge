// WhatsApp through whatsapp-web.js, which drives WhatsApp Web in Chrome. The only file that runs it.
import qrcode from "qrcode-terminal";
import { Client, LocalAuth, type Message } from "whatsapp-web.js";
import type { IncomingMessage, TransportAdapter } from "./types";

// WhatsApp Web sometimes reloads its page under the bot, and then every send fails ("detached Frame")
const BROWSER_GONE = /detached Frame|Target closed|Session closed|Execution context was destroyed/i;

// whatsapp-web.js 1.34.7 sometimes leaves msg.id._serialized empty, and then quietly skips
// reactions and quotes. WhatsApp's ID is "fromMe_chat_id", plus "_sender" in groups, so build it.
const idPart = (x: unknown) =>
  typeof x === "string" ? x : (x as { _serialized?: string } | undefined)?._serialized;
function messageId(msg: Message): string | undefined {
  const id = msg.id as Partial<Message["id"]> & { participant?: unknown };
  if (id._serialized) return id._serialized;
  const chat = idPart(id.remote);
  if (!id.id || !chat) return undefined;
  const sender = idPart(id.participant);
  return [String(Boolean(id.fromMe)), chat, id.id, ...(sender ? [sender] : [])].join("_");
}

export function createPuppeteerTransport(): TransportAdapter {
  const client = new Client({
    authStrategy: new LocalAuth(), // remembers the login
    puppeteer: { args: ["--no-sandbox"] },
  });
  client.on("qr", qr => qrcode.generate(qr, { small: true }));

  const incoming = (msg: Message): IncomingMessage => ({
    chatId: msg.from,
    senderId: msg.author,
    fromMe: msg.fromMe,
    body: msg.body,
    sentAt: msg.timestamp * 1000,
    // Read only when needed, so an odd message in another chat can't throw here
    get id() {
      return msg.id.id;
    },
    get ref() {
      return messageId(msg);
    },
    get mentionsMe() {
      const me = idPart(client.info?.wid);
      return Boolean(me) && (msg.mentionedIds ?? []).some(id => idPart(id) === me);
    },
    quotedFromMe: async () => {
      if (!msg.hasQuotedMsg) return undefined;
      const quoted = await msg.getQuotedMessage();
      return quoted?.fromMe ? quoted.body : undefined;
    },
    showTyping: async () => {
      await (await msg.getChat()).sendStateTyping();
    },
    senderName: async () => {
      const contact = await msg.getContact();
      return contact.pushname || contact.name;
    },
  });

  return {
    start: () => client.initialize(),
    stop: () => client.destroy(),
    sendMessage: async (chatId, text, { mentions, quote } = {}) => {
      await client.sendMessage(chatId, text, {
        ...(mentions && { mentions }),
        ...(quote && { quotedMessageId: quote }),
      });
    },
    react: async (messageRef, emoji) => {
      await client.sendReaction(messageRef, emoji);
    },
    onMessage: handler => {
      client.on("message", msg => handler(incoming(msg)));
    },
    onReady: handler => {
      client.on("ready", handler);
    },
    onDisconnected: handler => {
      client.on("disconnected", handler);
    },
    getState: () => client.getState(),
    isGone: err => err instanceof Error && BROWSER_GONE.test(err.message),
  };
}
