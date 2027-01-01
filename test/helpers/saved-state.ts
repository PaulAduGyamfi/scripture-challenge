import fs from "node:fs";
import { writeSnapshot } from "../../src/db";
import type { State } from "../../src/state";

// Puts a raw saved game (which may be old or damaged) in the current folder, for either backend
export function seedState(raw: unknown): void {
  fs.writeFileSync("state.json", JSON.stringify(raw));
  writeSnapshot(() => raw as State);
}

export function wipeState(): void {
  fs.rmSync("state.json", { force: true });
  fs.rmSync("data", { recursive: true, force: true });
}
