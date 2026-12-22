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
it("prices input and output tokens separately", () => {
  expect(estimatedCostUsd(100, 20)).toBe(0.0002);
});
