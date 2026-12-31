// What bot.ts needs from WhatsApp. Another library means another adapter file, and changing the import
// and the one call to it in bot.ts.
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
  mentionsMe: boolean; // the message @mentions the bot
  // The text of the bot's own message that this one replies to, as the sender's app quoted it.
  // Untrusted: a modified app can quote anything.
  quotedFromMe(): Promise<string | undefined>;
  showTyping(): Promise<void>;
  senderName(): Promise<string | undefined>;
}

export interface TransportAdapter {
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(chatId: string, text: string, options?: SendOptions): Promise<void>;
  react(messageRef: string, emoji: string): Promise<void>;
  onMessage(handler: (msg: IncomingMessage) => void): void;
  onReady(handler: () => void): void; // can fire again on reconnect
  onDisconnected(handler: (reason: unknown) => void): void;
  getState(): Promise<string | null>; // "CONNECTED" when it can send
  isGone(err: unknown): boolean; // the connection is broken for good: only a restart fixes it
}
