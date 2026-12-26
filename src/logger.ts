import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import pino from "pino";
import { monitor } from "./monitoring";

// Messages overlap while the AI is thinking, so every log line about one carries the same random
// reference. Without it an AI call can't be matched to its message.
const messageRef = new AsyncLocalStorage<string>();
export function withMessageRef<T>(work: () => T): T {
  return messageRef.run(randomUUID().slice(0, 8), work);
}
export function currentRef(): { messageRef?: string } {
  const ref = messageRef.getStore();
  return ref ? { messageRef: ref } : {};
}

export const logger = pino({
  base: null,
  mixin: currentRef,
  enabled: !process.env.VITEST,
  hooks: {
    logMethod(args, method) {
      method.apply(this, args);
      monitor(args[0]);
    },
  },
});

export function hashSender(senderId: string): string {
  return createHash("sha256").update(senderId).digest("hex").slice(0, 10);
}

export function snippet(text: string): string {
  // Mask every digit, including split phone numbers and numbers cut off at the limit.
  return text
    .slice(0, 120)
    .replace(/\S+@(?:c\.us|lid|g\.us|s\.whatsapp\.net)/gi, "[id]")
    .replace(/\p{N}/gu, "#")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ");
}

// Raw errors can include WhatsApp IDs, prompts or secret URLs.
export function errorKind(error: unknown): string {
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof DOMException && error.name === "TimeoutError") return "TimeoutError";
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status >= 100 &&
    error.status <= 599 &&
    Number.isInteger(error.status)
  )
    return "HTTP " + error.status;
  return "Error";
}

// Haiku 4.5 standard rates, https://platform.claude.com/docs/en/about-claude/pricing
export function estimatedCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens + 5 * outputTokens) / 1_000_000;
}
