// WhatsApp through Baileys, which speaks WhatsApp's multi-device protocol over a WebSocket, with no
// browser. The only file that loads it. bot.ts loads this file only when TRANSPORT=baileys.
import qrcode from "qrcode-terminal";
import {
  DisconnectReason,
  jidNormalizedUser,
  makeWASocket,
  useMultiFileAuthState,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { IncomingMessage, TransportAdapter } from "./types";

type Socket = ReturnType<typeof makeWASocket>;
type Logger = NonNullable<Parameters<typeof makeWASocket>[0]["logger"]>;

export const AUTH_DIR = ".baileys_auth"; // the login, like .wwebjs_auth/ (AGENTS.md Never 1)
const CACHE_SIZE = 500; // recent messages kept so the bot can react to and quote them
// Closes that only a new login fixes. Anything else is a dropped connection: reconnect.
const FATAL = new Set<number>([
  DisconnectReason.loggedOut,
  DisconnectReason.connectionReplaced,
  DisconnectReason.forbidden,
  DisconnectReason.multideviceMismatch,
]);

// Baileys logs JIDs and message details. Nothing from it is logged (C5).
const quiet: Logger = {
  level: "silent",
  child: () => quiet,
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
};

// Scores are keyed by whatsapp-web.js's IDs, which write phone numbers as "123@c.us".
// Baileys writes them as "123@s.whatsapp.net". "…@lid" and "…@g.us" are the same in both.
export const toStoredId = (jid: string) => jidNormalizedUser(jid).replace(/@s\.whatsapp\.net$/, "@c.us");
export const toWhatsAppId = (id: string) => id.replace(/@c\.us$/, "@s.whatsapp.net");

const statusOf = (err: unknown) =>
  (err as { output?: { statusCode?: unknown } } | undefined)?.output?.statusCode;

function textOf(msg: WAMessage): string {
  const m = msg.message;
  return (
    m?.conversation ??
    m?.extendedTextMessage?.text ??
    m?.imageMessage?.caption ??
    m?.videoMessage?.caption ??
    ""
  );
}

export function createBaileysTransport(): TransportAdapter {
  let sock: Socket | null = null;
  let open = false;
  let stopped = false;
  let retries = 0;
  const recent = new Map<string, WAMessage>(); // key.id -> message, oldest first
  const messageHandlers: ((msg: IncomingMessage) => void)[] = [];
  const readyHandlers: (() => void)[] = [];
  const disconnectedHandlers: ((reason: unknown) => void)[] = [];

  function remember(msg: WAMessage) {
    const id = msg.key.id;
    if (!id) return;
    recent.delete(id);
    recent.set(id, msg);
    if (recent.size > CACHE_SIZE) recent.delete(recent.keys().next().value!);
  }

  const incoming = (msg: WAMessage): IncomingMessage => {
    const chatId = toStoredId(msg.key.remoteJid ?? "");
    const participant = msg.key.participant;
    return {
      chatId,
      senderId: participant ? toStoredId(participant) : undefined,
      fromMe: Boolean(msg.key.fromMe),
      body: textOf(msg),
      sentAt: Number(msg.messageTimestamp ?? 0) * 1000,
      id: msg.key.id ?? "",
      ref: msg.key.id ?? undefined,
      showTyping: async () => {
        await sock?.sendPresenceUpdate("composing", msg.key.remoteJid ?? undefined);
      },
      senderName: async () => msg.pushName ?? undefined,
    };
  };

  async function connect() {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    if (stopped) return;
    const s = makeWASocket({
      auth: state,
      logger: quiet,
      markOnlineOnConnect: false, // so the bot's phone still gets notifications
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false, // old messages are never answered
      getMessage: async key => (key.id ? recent.get(key.id)?.message : undefined) ?? undefined,
    });
    sock = s;
    s.ev.on("creds.update", saveCreds);
    s.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) qrcode.generate(qr, { small: true });
      if (connection === "open") {
        open = true;
        retries = 0;
        for (const h of readyHandlers) h();
      }
      if (connection !== "close") return;
      open = false;
      if (stopped || sock !== s) return;
      const code = statusOf(lastDisconnect?.error);
      if (typeof code === "number" && FATAL.has(code)) {
        for (const h of disconnectedHandlers) h(`WhatsApp closed the session (${code})`);
        return;
      }
      // Includes the routine restart right after the QR code is scanned
      const delay = Math.min(30_000, 1_000 * 2 ** retries++);
      setTimeout(() => void connect().catch(err => disconnectedHandlers.forEach(h => h(err))), delay);
    });
    s.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return; // "append" is history arriving after a reconnect
      for (const msg of messages) {
        const m = msg.message;
        if (!m || m.reactionMessage || m.protocolMessage) continue;
        remember(msg);
        const event = incoming(msg);
        for (const h of messageHandlers) h(event);
      }
    });
  }

  return {
    start: () => connect(),
    stop: async () => {
      stopped = true;
      open = false;
      sock?.end(undefined);
    },
    sendMessage: async (chatId, text, { mentions, quote } = {}) => {
      if (!sock) throw new Error("WhatsApp isn't connected");
      const quoted = quote ? recent.get(quote) : undefined;
      await sock.sendMessage(
        toWhatsAppId(chatId),
        { text, ...(mentions && { mentions: mentions.map(toWhatsAppId) }) },
        quoted ? { quoted } : undefined
      );
    },
    react: async (messageRef, emoji) => {
      const msg = recent.get(messageRef);
      if (!sock || !msg?.key.remoteJid) return; // too old to react to: nice to have only
      await sock.sendMessage(msg.key.remoteJid, { react: { text: emoji, key: msg.key } });
    },
    onMessage: handler => {
      messageHandlers.push(handler);
    },
    onReady: handler => {
      readyHandlers.push(handler);
    },
    onDisconnected: handler => {
      disconnectedHandlers.push(handler);
    },
    getState: async () => (open ? "CONNECTED" : stopped ? "CLOSED" : "CONNECTING"),
    isGone: err => {
      const code = statusOf(err);
      return typeof code === "number" && FATAL.has(code);
    },
  };
}
