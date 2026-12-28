// What bot.ts needs from WhatsApp. Another library means another adapter file, and changing the import
// and the one call to it in bot.ts.
import type { renderCard } from "../wrapped-card";

type RenderArgs = Parameters<typeof renderCard>;

export interface Image {
  mimetype: string;
  data: string; // base64
  filename: string;
}

export interface SendOptions {
  mentions?: string[]; // WhatsApp IDs of everyone tagged in the text
  quote?: string; // the messageRef of the message this answers
}

export interface IncomingMessage {
  chatId: string;
  senderId?: string; // who wrote it, in a group
  fromMe: boolean;
  body: string;
  sentAt: number; // WhatsApp's send time, in ms
  id: string;
  ref: string | undefined; // the messageRef for reactions and quotes, when WhatsApp gives us one
  showTyping(): Promise<void>;
  senderName(): Promise<string | undefined>;
  // Chrome, for drawing the Wrapped card. Without it, players get the text recap.
  cardTools?(): { browser: RenderArgs[0]; source: RenderArgs[2]; page: CardPage } | undefined;
}
type CardPage = NonNullable<RenderArgs[4]>["page"];

export interface TransportAdapter {
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(chatId: string, content: string | Image, options?: SendOptions): Promise<void>;
  react(messageRef: string, emoji: string): Promise<void>;
  onMessage(handler: (msg: IncomingMessage) => void): void;
  onReady(handler: () => void): void; // can fire again on reconnect
  onDisconnected(handler: (reason: unknown) => void): void;
  getState(): Promise<string | null>; // "CONNECTED" when it can send
  isGone(err: unknown): boolean; // the connection is broken for good: only a restart fixes it
}
