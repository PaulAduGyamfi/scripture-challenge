import "dotenv/config";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { readSnapshot } from "../src/db";
import { hashSender } from "../src/logger";
import { StateSchema } from "../src/state";

function display(value: unknown) {
  if (typeof value === "string") return `hash(${hashSender(value)})`;
  if (value === undefined) return "<missing>";
  if (value !== null && typeof value === "object") return Array.isArray(value) ? "<array>" : "<object>";
  return String(value);
}

function differences(a: unknown, b: unknown, path = ""): string[] {
  if (a === b) return [];
  if (a && b && typeof a === "object" && typeof b === "object") {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap(key => {
      const field = path === "scores" ? hashSender(key) : key;
      const next = Array.isArray(a) ? `${path}[${field}]` : path ? `${path}.${field}` : field;
      return differences(
        Object.hasOwn(left, key) ? left[key] : undefined,
        Object.hasOwn(right, key) ? right[key] : undefined,
        next
      );
    });
  }
  return [`${path}: JSON=${display(a)} SQLite=${display(b)}`];
}

async function check() {
  // A save publishes JSON just before SQLite. Retry a mismatch across that gap.
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = fs.readFileSync("state.json", "utf8");
    const json = StateSchema.parse(JSON.parse(raw));
    const sqlite = StateSchema.parse(readSnapshot());
    if (raw === fs.readFileSync("state.json", "utf8")) {
      const diff = differences(json, sqlite);
      if (!diff.length) {
        console.log("PARITY_OK");
        return;
      }
      if (attempt === 2) {
        console.error(diff.join("\n"));
        process.exitCode = 1;
        return;
      }
    }
    await delay(100);
  }
  throw new Error("Unstable snapshot");
}

check().catch(() => {
  console.error("PARITY_FAILED: could not read stable, valid JSON and SQLite snapshots");
  process.exitCode = 1;
});
