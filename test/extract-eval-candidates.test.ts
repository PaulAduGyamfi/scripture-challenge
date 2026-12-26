import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extract, main, parseBackup, parseLog, scrub } from "../scripts/extract-eval-candidates";
import { snippet } from "../src/logger";

// Made-up log lines and backups only: never real players' data
const NOW = new Date(2026, 2, 4, 11, 0).getTime();
const ai = (fn: string, outcome: string, time = NOW - 10) =>
  JSON.stringify({ level: 30, time, event: "ai_function", fn, outcome });
const msg = (route: string, text: string, extra: object = {}, time = NOW) =>
  JSON.stringify({
    time,
    event: "message",
    hashedSenderId: "ba7816bf8f",
    path: route,
    latencyMs: 500,
    verdict: "ignored",
    ...(route.startsWith("ai_") ? { snippet: snippet(text) } : {}),
    ...extra,
  });
const run = (lines: string[], options = {}) => extract(parseLog(lines.join("\n")), options);

const backupText = JSON.stringify({
  today: {
    book: "John",
    chapter: 3,
    verseStart: 16,
    verseEnd: 17,
    clue: "for God so loved",
    text: "For God so loved the world",
    postedAt: NOW - 4 * 3_600_000,
  },
  riddle: {
    riddle: "Who built a boat?",
    answers: ["noah"],
    reference: "Genesis 6-9",
    postedAt: NOW - 3_600_000,
    winner: { id: "15551234567@c.us", name: "Secret Player", points: 3, minutes: 4 },
    closed: true,
  },
  scores: { "15551234567@c.us": { name: "Secret Player", points: 9 } },
});
const backups = [parseBackup(backupText)!];

describe("scrub", () => {
  it.each([
    ["mail ama.b@example.com now", "mail [contact] now"],
    ["mail ama@exam", "mail [contact]"],
    ["hey @15551234567 look", "hey [contact] look"],
    ["15551234567@c.us", "[contact]"],
    ["call +1 (555) 123-4567 ok", "call [phone] ok"],
    ["call +# (###) ###-#### ok", "call [phone] ok"],
    ["call 0244–123–456", "call [phone]"],
    ["see https://x.test/a?b and wa.me/1555", "see [link] and [link]"],
  ])("cleans %j", (text, clean) => expect(scrub(text)).toBe(clean));

  it.each(["john # ##", "1 Corinthians 13:4-7", "Psalm 119:105-112", "the whale 🐋"])("keeps %j", text =>
    expect(scrub(text)).toBe(text)
  );
});

describe("extract", () => {
  it("reads PM2-prefixed lines and skips the rest", () => {
    const { candidates } = run([
      "2026-03-04T11:00:00: Bot is ready",
      "{not json",
      "2026-03-04T11:00:00: " + ai("judgeRiddleGuess", "answer"),
      "2026-03-04T11:00:00: " + msg("ai_riddle", "Moses", { verdict: "wrong", verification: "wrong" }),
    ]);
    expect(candidates).toEqual([
      {
        id: expect.stringMatching(/^riddle-[0-9a-f]{12}$/),
        game: "riddle",
        context: {
          day: "2026-03-04",
          function: "judgeRiddleGuess",
          final_verdict: "wrong",
          digits_masked: false,
          maybe_truncated: false,
          puzzle: null,
        },
        message: "Moses",
        prod_verdict: "wrong",
        expected: "TODO",
      },
    ]);
  });

  it.each([
    ["success", "read_as_reference"],
    ["not_a_guess", "not_a_guess"],
    ["error", "error"],
  ])("maps aiReadGuess %s to %s", (outcome, verdict) => {
    const { candidates } = run([ai("aiReadGuess", outcome), msg("ai_ref", "john 3 16")]);
    expect(candidates[0]).toMatchObject({
      game: "verse",
      message: "john # ##",
      prod_verdict: verdict,
      context: { digits_masked: true },
    });
  });

  it("keeps every function that ran for one message", () => {
    const { candidates } = run([
      ai("aiReadGuess", "not_a_guess", NOW - 30),
      ai("judgeRiddleGuess", "answer", NOW - 20),
      ai("judgeStoryGuess", "answer", NOW - 10),
      msg("ai_emoji", "the 3 friends", { verification: "unverified" }),
    ]);
    expect(candidates.map(c => [c.game, c.prod_verdict])).toEqual([
      ["verse", "not_a_guess"],
      ["riddle", "wrong"],
      ["emoji", "unverified"],
    ]);
  });

  it("pairs overlapping messages by their reference, not by order", () => {
    const ref = (messageRef: string, line: string) => JSON.stringify({ ...JSON.parse(line), messageRef });
    const { candidates, unpaired } = run([
      ref("a", ai("judgeRiddleGuess", "answer", NOW - 30)),
      ref("b", ai("judgeRiddleGuess", "not_a_guess", NOW - 20)),
      ref("b", msg("ai_riddle", "running late", {}, NOW - 10)),
      ref("a", msg("ai_riddle", "Moses", { verdict: "wrong", verification: "wrong" })),
    ]);
    expect(unpaired).toBe(0);
    expect(candidates.map(c => [c.message, c.prod_verdict])).toEqual([
      ["running late", "not_a_guess"],
      ["Moses", "wrong"],
    ]);
  });

  it("skips and counts messages whose AI call is missing, stale or doubled", () => {
    const call = ai("judgeRiddleGuess", "answer");
    const text = msg("ai_riddle", "Moses");
    expect(run([text])).toMatchObject({ candidates: [], unpaired: 1 });
    expect(run([ai("judgeRiddleGuess", "answer", NOW - 9000), text])).toMatchObject({ unpaired: 1 });
    expect(run([call, call, text])).toMatchObject({ candidates: [], unpaired: 1 });
    expect(run([call, msg("deterministic", "x"), text])).toMatchObject({ candidates: [], unpaired: 1 });
  });

  it.each(["disabled", "capped"])("leaves out calls the AI never saw: %s", outcome => {
    expect(run([ai("judgeRiddleGuess", outcome), msg("ai_riddle", "Moses")]).candidates).toEqual([]);
  });

  it("removes duplicates, old messages and marks full snippets", () => {
    const old = NOW - 9 * 86_400_000;
    const { candidates } = run(
      [
        ai("judgeRiddleGuess", "answer", old - 10),
        msg("ai_riddle", "old one", {}, old),
        ai("judgeRiddleGuess", "answer"),
        msg("ai_riddle", "Moses"),
        ai("judgeRiddleGuess", "answer", NOW + 990),
        msg("ai_riddle", "moses ", {}, NOW + 1000),
        ai("judgeRiddleGuess", "answer", NOW + 1990),
        msg("ai_riddle", "a".repeat(200), {}, NOW + 2000),
      ],
      { since: NOW - 5 * 86_400_000 }
    );
    expect(candidates.map(c => c.context.maybe_truncated)).toEqual([false, true]);
  });

  it("samples ignored chat, repeatably, but keeps every guess", () => {
    const lines = Array.from({ length: 10 }, (_, i) => {
      const time = NOW + i * 1000;
      const text = "chat " + String.fromCharCode(97 + i);
      return [ai("judgeRiddleGuess", "not_a_guess", time - 10), msg("ai_riddle", text, {}, time)];
    }).flat();
    lines.push(ai("judgeRiddleGuess", "answer", NOW + 19_990), msg("ai_riddle", "Moses", {}, NOW + 20_000));
    const first = run(lines, { ignored: 3 });
    expect(first.candidates).toHaveLength(4);
    expect(first.ignoredLeftOut).toBe(7);
    expect(first.candidates.at(-1)?.message).toBe("Moses");
    expect(run(lines, { ignored: 3 })).toEqual(first);
  });
});

describe("puzzle context from backups", () => {
  const lines = [ai("judgeRiddleGuess", "answer"), msg("ai_riddle", "Moses")];

  it("adds the puzzle but no scores, winners, names or IDs", () => {
    const { candidates } = run(lines, { backups });
    expect(candidates[0]?.context.puzzle).toEqual({
      riddle: "Who built a boat?",
      answers: ["noah"],
      evidence: [],
      reference: "Genesis 6-9",
    });
    expect(JSON.stringify(candidates)).not.toMatch(/Secret|1555|c\.us|ba7816bf8f/);
  });

  it("gives verse guesses the day's verses", () => {
    const { candidates } = run([ai("aiReadGuess", "success"), msg("ai_ref", "john 3")], { backups });
    expect(candidates[0]?.context.puzzle).toEqual({
      today: { reference: "John 3:16-17", clue: "for God so loved", text: "For God so loved the world" },
      review: null,
    });
  });

  it("uses no puzzle from another day or posted after the message", () => {
    for (const time of [NOW + 86_400_000, NOW - 2 * 3_600_000]) {
      const { candidates } = run(
        [ai("judgeRiddleGuess", "answer", time - 10), msg("ai_riddle", "Moses", {}, time)],
        { backups }
      );
      expect(candidates[0]?.context.puzzle).toBeNull();
    }
  });

  it("removes contact details from puzzle text too", () => {
    const riddle = { ...backups[0]!.riddle!, riddle: "Who? Ask ama@example.com" };
    const { candidates } = run(lines, { backups: [{ riddle }] });
    expect(candidates[0]?.context.puzzle).toMatchObject({ riddle: "Who? Ask [contact]" });
  });

  it("reports a damaged backup as unreadable", () => expect(parseBackup("{oops")).toBeNull());
});

describe("command line", () => {
  const home = process.cwd();
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-candidates-"));
    process.chdir(dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    process.chdir(home);
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("reads plain and gzipped logs, and protects an existing file", () => {
    const now = Date.now();
    const lines = (text: string, time: number) =>
      [ai("judgeRiddleGuess", "answer", time - 10), msg("ai_riddle", text, {}, time)].join("\n");
    fs.writeFileSync("a.log", lines("Moses", now - 5000));
    fs.writeFileSync("b.log.gz", gzipSync(lines("Abel", now - 1000)));
    fs.mkdirSync("saved");
    fs.writeFileSync("saved/state-2026-03-05.json", backupText);
    const args = ["--backups", "saved", "a.log", "b.log.gz"];

    main(args);
    const out = "evals/candidates.jsonl";
    const rows = fs.readFileSync(out, "utf8").trim().split("\n");
    expect(rows.map(r => JSON.parse(r).message)).toEqual(["Moses", "Abel"]);

    fs.writeFileSync(out, "my labels");
    expect(() => main(args)).toThrow("already exists");
    expect(fs.readFileSync(out, "utf8")).toBe("my labels");
    main([...args, "--force"]);
    expect(fs.readFileSync(out, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("rejects bad options and writes nothing when nothing matches", () => {
    fs.writeFileSync("a.log", "Bot is ready\n");
    expect(() => main(["--days", "x", "a.log"])).toThrow("--days");
    expect(() => main(["--ignored", "-1", "a.log"])).toThrow();
    expect(() => main(["a.log"])).toThrow("nothing was written");
    expect(fs.existsSync("evals")).toBe(false);
  });
});
