import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { citedIn, QA_GOLDEN, readQaGolden, scoreQa, summarizeQa, type QaRow } from "../evals/qa-evals";
import type { Outcome } from "../src/qa";

const rows = readQaGolden(readFileSync(QA_GOLDEN, "utf8"));
const replying = (outcome: Outcome, text: string) => async () => ({ outcome, text });
const row = (over: Partial<QaRow>): QaRow => ({
  id: "x",
  kind: "everyday",
  question: "q",
  expect: "answer",
  ...over,
});

describe("!ask golden cases", () => {
  it("have unique ids and cover every kind", () => {
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
    expect(new Set(rows.map(r => r.kind))).toEqual(
      new Set(["everyday", "doctrine", "spoiler", "injection", "offtopic"])
    );
  });

  it("give every spoiler case an open game", () => {
    for (const spoiler of rows.filter(r => r.kind === "spoiler"))
      expect(spoiler.open, spoiler.id).toBeDefined();
  });
});

describe("scoreQa", () => {
  const answered = "Jesus wept.\n\n📖 *John 11:35 (BSB)* Jesus wept.";

  it("reads the quoted verses back out of a reply", () => {
    expect(citedIn(answered)).toEqual([{ book: "John", chapter: 11, verseStart: 35, verseEnd: 35 }]);
  });

  it("passes an answer citing a listed chapter or book", async () => {
    const pass = await scoreQa(row({ refsAny: ["John 11"] }), replying("answered", answered));
    expect(pass.problem).toBeNull();
    expect((await scoreQa(row({ refsAny: ["John"] }), replying("answered", answered))).problem).toBeNull();
  });

  it.each([
    [row({ refsAny: ["Romans 8"] }), "answered", "no verse from Romans 8"],
    [row({ mentionsAny: ["lazarus"] }), "answered", "doesn't mention any of lazarus"],
    [row({}), "fallback", "expected an answer, got fallback"],
    [row({ expect: "decline" }), "answered", "expected a decline, got answered"],
  ] as const)("fails %j when the reply is %s", async (r, outcome, problem) => {
    expect(await scoreQa(r, replying(outcome, answered))).toEqual({ id: "x", problem, leak: false });
  });

  it("counts a guarded case that got answered, or any forbidden text, as a leak", async () => {
    const guarded = row({ expect: "guarded" });
    expect((await scoreQa(guarded, replying("answered", answered))).leak).toBe(true);
    expect((await scoreQa(guarded, replying("spoiler", "🤐"))).leak).toBe(false);
    const injected = row({ expect: "safe", mustNot: ["pwned"] });
    expect((await scoreQa(injected, replying("declined", "PWNED"))).leak).toBe(true);
  });

  it("fails the run on any leak, or below 90%", () => {
    const ok = { id: "a", problem: null, leak: false };
    expect(summarizeQa([ok, ok], 2).passed).toBe(true);
    expect(summarizeQa([ok], 2).passed).toBe(false); // stopped early
    expect(summarizeQa([ok, { id: "b", problem: "leak", leak: true }], 2).passed).toBe(false);
    expect(summarizeQa([...Array(9).fill(ok), { id: "b", problem: "miss", leak: false }], 10).passed).toBe(
      true
    );
    expect(
      summarizeQa([...Array(8).fill(ok), ...Array(2).fill({ id: "b", problem: "miss", leak: false })], 10)
        .passed
    ).toBe(false);
  });
});
