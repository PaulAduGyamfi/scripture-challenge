import "dotenv/config";
import fs from "node:fs";
import { writeSnapshot } from "../src/db";
import { StateSchema } from "../src/state";

try {
  writeSnapshot(() => StateSchema.parse(JSON.parse(fs.readFileSync("state.json", "utf8"))));
  console.log("IMPORT_OK");
} catch {
  console.error("IMPORT_FAILED: check state.json and SQLite access");
  process.exitCode = 1;
}
