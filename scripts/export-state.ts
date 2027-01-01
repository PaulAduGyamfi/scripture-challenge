import "dotenv/config";
import { backup } from "../src/state";

// Saves today's backups/state-YYYY-MM-DD.json from whichever storage backend is in use.
// Uses the bot's day (TZ_NAME, as in src/bot.ts), so it replaces the same day's 6:55 copy.
process.env.TZ = process.env.TZ_NAME?.trim() || "America/New_York";
try {
  const file = backup();
  if (!file) throw new Error("Nothing saved yet");
  console.log(`EXPORT_OK ${file}`);
} catch (error) {
  console.error("EXPORT_FAILED:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
}
