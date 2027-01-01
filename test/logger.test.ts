import { it, expect } from "vitest";
import { hashSender, snippet, estimatedCostUsd } from "../src/logger";
it("uses ten hex characters of SHA-256", () => {
  expect(hashSender("abc")).toBe("ba7816bf8f");
});
it("masks phone digits, WhatsApp IDs and control characters", () => {
  const safe = snippet("hello 123@c.us 45@lid +1 (555) 123-4567 １２３\n" + "a".repeat(150));
  expect(safe.length).toBeLessThanOrEqual(120);
  expect(snippet("a".repeat(121))).toHaveLength(120);
  expect(safe).toContain("hello");
  expect(safe).not.toMatch(/[\p{N}@\n]/u);
});
it("prices input and output tokens separately, by model", () => {
  expect(estimatedCostUsd("claude-haiku-4-5-20251001", 100, 20)).toBe(0.0002);
  expect(estimatedCostUsd("claude-sonnet-5-6", 100, 20)).toBe(0.0004);
  expect(estimatedCostUsd("claude-sonnet-5-6", 1_000_000, 0)).toBe(2);
  expect(estimatedCostUsd("claude-sonnet-5-6", 0, 1_000_000)).toBe(10);
  expect(estimatedCostUsd("claude-haiku-5-5", 1_000_000, 1_000_000)).toBeCloseTo(0.6);
});
it("gives no estimate for a model it has no price for", () => {
  expect(estimatedCostUsd("claude-opus-9", 100, 20)).toBeUndefined();
});
