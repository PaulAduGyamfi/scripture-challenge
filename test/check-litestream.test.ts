import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

// Runs the real script in a temporary folder, with small stand-ins for the tools it calls
const URL = "https://example.invalid/private";
let dir: string;

function tool(name: string, body: string): void {
  fs.writeFileSync(path.join(dir, "bin", name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}
// $restores counts the attempts; $out is where the copy goes
const litestream = (body: string) =>
  tool("litestream", `echo x >> restores; restores=$(wc -l < restores); out="$7"; ${body}`);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-litestream-"));
  for (const d of ["bin", "scripts", "data", "tmp"]) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync("scripts/check-litestream.sh", path.join(dir, "scripts/check-litestream.sh"));
  fs.writeFileSync(path.join(dir, "data/scripture.db"), "secret-score-new");
  fs.writeFileSync(path.join(dir, "env"), `HEALTHCHECK_LITESTREAM_URL=${URL}\n`);
  tool("sqlite3", 'cat "$4"');
  tool("curl", 'echo "${@: -1}" >> pings');
  tool("systemctl", "exit 0");
  tool("sleep", "exit 0");
  litestream('cp data/scripture.db "$out"');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function check() {
  const run = spawnSync("bash", [path.join(dir, "scripts/check-litestream.sh")], {
    encoding: "utf8",
    env: {
      PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
      TMPDIR: path.join(dir, "tmp"),
      LITESTREAM_ENV_FILE: path.join(dir, "env"),
    },
  });
  const lines = (file: string) => {
    const full = path.join(dir, file);
    return fs.existsSync(full) ? fs.readFileSync(full, "utf8").trim().split("\n") : [];
  };
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/secret|private/); // no scores, no ping URL
  expect(fs.readdirSync(path.join(dir, "tmp"))).toEqual([]); // the copy is always removed
  return { status: run.status, output, pings: lines("pings"), restores: lines("restores").length };
}

it("pings when the restored backup matches the live database", () => {
  expect(check()).toMatchObject({ status: 0, pings: [URL], restores: 1 });
});

it("reports a backup that stays behind, after 3 tries", () => {
  litestream('echo secret-score-old > "$out"');
  const result = check();
  expect(result).toMatchObject({ status: 1, pings: [`${URL}/fail`], restores: 3 });
  expect(result.output).toContain("behind the live database");
});

it("accepts a backup that catches up on a later try", () => {
  litestream('if [ "$restores" = 1 ]; then echo old > "$out"; else cp data/scripture.db "$out"; fi');
  expect(check()).toMatchObject({ status: 0, pings: [URL], restores: 2 });
});

it("accepts a save that lands during the check", () => {
  litestream('echo newer > data/scripture.db; cp data/scripture.db "$out"');
  expect(check()).toMatchObject({ status: 0, pings: [URL], restores: 1 });
});

it("reports a failed restore", () => {
  litestream("exit 1");
  expect(check()).toMatchObject({ status: 1, pings: [`${URL}/fail`] });
});

it("reports a stopped Litestream even when the copies match", () => {
  tool("systemctl", "exit 3");
  expect(check()).toMatchObject({ status: 1, pings: [`${URL}/fail`], restores: 0 });
});

it("reports a live database it can't read", () => {
  tool("sqlite3", "exit 1");
  expect(check()).toMatchObject({ status: 1, pings: [`${URL}/fail`] });
});

it("fails when Healthchecks.io can't be reached", () => {
  tool("curl", "exit 7");
  expect(check()).toMatchObject({ status: 1 });
});

it("stops with a clear message when the ping URL isn't set", () => {
  fs.writeFileSync(path.join(dir, "env"), "");
  const result = check();
  expect(result).toMatchObject({ status: 1, pings: [], restores: 0 });
  expect(result.output).toContain("HEALTHCHECK_LITESTREAM_URL is not set");
});
