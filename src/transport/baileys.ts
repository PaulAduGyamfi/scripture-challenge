// WhatsApp through Baileys, which speaks WhatsApp's multi-device protocol over a WebSocket, with no
// browser. The only file that loads it. bot.ts loads this file only when TRANSPORT=baileys.
import qrcode from "qrcode-terminal";
import {
  DisconnectReason,
  jidNormalizedUser,
  makeWASocket,
  useMultiFileAuthState,
  type WAMessage,
  type WAMessageKey,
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

const isLid = (jid: string | null | undefined): jid is string => Boolean(jid?.endsWith("@lid"));

// Who sent a group message, written the way whatsapp-web.js wrote it, so the right record gets the
// points. A group that addresses members by LID ("…@lid") reported them by LID; WhatsApp sometimes
// hands Baileys the phone number instead, so look the LID up. Any other group: as given.
export async function senderOf(sock: Pick<Socket, "signalRepository">, key: WAMessageKey) {
  const { participant, participantAlt, addressingMode } = key;
  if (!participant) return undefined;
  if (isLid(participant)) return jidNormalizedUser(participant);
  if (addressingMode !== "lid") return toStoredId(participant);
  if (isLid(participantAlt)) return jidNormalizedUser(participantAlt);
  try {
    const lid = await sock.signalRepository.lidMapping.getLIDForPN(jidNormalizedUser(participant), {
      useUSync: true, // ask WhatsApp when the local map doesn't know
    });
    if (isLid(lid)) return jidNormalizedUser(lid);
  } catch {
    // fall back below
  }
  // No ID in the log (C5). Points would go to a separate phone-number record until this is fixed.
  console.warn("WhatsApp gave a sender without their LID, so they're scored under their number");
  return toStoredId(participant);
}

const statusOf = (err: unknown) =>
  (err as { output?: { statusCode?: unknown } } | undefined)?.output?.statusCode;

// @mentions and the quoted message ride along in contextInfo, on whichever kind of message this is
function contextOf(msg: WAMessage) {
  const m = msg.message;
  return m?.extendedTextMessage?.contextInfo ?? m?.imageMessage?.contextInfo ?? m?.videoMessage?.contextInfo;
}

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
  let inbox = Promise.resolve();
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

  // The bot's own IDs: its phone number and, in LID-addressed groups, its LID
  const isMe = (jid: string | null | undefined) =>
    Boolean(jid) &&
    [sock?.user?.id, sock?.user?.lid].some(
      own => own && jidNormalizedUser(own) === jidNormalizedUser(jid ?? undefined)
    );

  const incoming = (msg: WAMessage, senderId: string | undefined): IncomingMessage => {
    const chatId = toStoredId(msg.key.remoteJid ?? "");
    const context = contextOf(msg);
    return {
      chatId,
      senderId,
      fromMe: Boolean(msg.key.fromMe),
      body: textOf(msg),
      sentAt: Number(msg.messageTimestamp ?? 0) * 1000,
      id: msg.key.id ?? "",
      ref: msg.key.id ?? undefined,
      mentionsMe: (context?.mentionedJid ?? []).some(isMe),
      quotedFromMe: async () => {
        const quoted = context?.quotedMessage;
        if (!quoted || !isMe(context?.participant)) return undefined;
        return quoted.conversation ?? quoted.extendedTextMessage?.text ?? undefined;
      },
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
      // One batch at a time, so a LID lookup can't let a later answer overtake an earlier one
      inbox = inbox
        .then(async () => {
          for (const msg of messages) {
            const m = msg.message;
            if (!m || m.reactionMessage || m.protocolMessage) continue;
            remember(msg);
            const event = incoming(msg, await senderOf(s, msg.key));
            for (const h of messageHandlers) h(event);
          }
        })
        .catch(err =>
          console.error("Couldn't read a WhatsApp message:", err instanceof Error ? err.name : "unknown")
        );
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
