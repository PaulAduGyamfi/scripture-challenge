import { describe, it, expect, vi, beforeEach } from "vitest";

const CSV = [
  "Book,Chapter,VerseStart,VerseEnd,Clue,Text,Acronym,Hint,Translation",
  "Jn,3,16,,For God so loved the world,,,,KJV",
  "Romans,8,38,39,neither death nor life,For I am persuaded...,NDNL,angels,",
  "Hezekiah,1,1,,not a real book,,,,", // skipped: unknown book
  "John,abc,1,,bad chapter,,,,", // skipped: chapter not a number
  "John,1,5,3,ends before it starts,,,,", // skipped: VerseEnd < VerseStart
].join("\n");

const respond = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));

// sheet.ts remembers the last good copy, so each test loads a fresh module
async function freshSheet() {
  vi.resetModules();
  return import("../src/sheet");
}

beforeEach(() => {
  vi.stubEnv("SHEET_CSV_URL", "https://example.test/sheet.csv");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("loadScriptures", () => {
  it("turns good rows into scriptures and skips bad ones", async () => {
    vi.stubGlobal("fetch", respond(CSV));
    const { loadScriptures } = await freshSheet();
    const verses = await loadScriptures();

    expect(verses).toEqual([
      {
        book: "John",
        chapter: 3,
        verseStart: 16,
        verseEnd: 16,
        clue: "For God so loved the world",
        text: "For God so loved the world",
        acronym: undefined,
        hint: undefined,
        translation: "KJV",
      },
      {
        book: "Romans",
        chapter: 8,
        verseStart: 38,
        verseEnd: 39,
        clue: "neither death nor life",
        text: "For I am persuaded...",
        acronym: "NDNL",
        hint: "angels",
        translation: undefined,
      },
    ]);
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it("throws when the sheet has no usable rows", async () => {
    vi.stubGlobal("fetch", respond("Book,Chapter,VerseStart,Clue\nNope,1,1,x"));
    const { loadScriptures } = await freshSheet();
    await expect(loadScriptures()).rejects.toThrow(/no usable rows/);
  });

  it("falls back to the last good copy when Google Sheets is down", async () => {
    const { loadScriptures } = await freshSheet();
    vi.stubGlobal("fetch", respond(CSV));
    const first = await loadScriptures();

    vi.stubGlobal("fetch", respond("", 503));
    expect(await loadScriptures()).toEqual(first);
  });

  it("throws on a download error when there is no earlier copy", async () => {
    vi.stubGlobal("fetch", respond("", 503));
    const { loadScriptures } = await freshSheet();
    await expect(loadScriptures()).rejects.toThrow(/HTTP 503/);
  });
});

describe("loadStories", () => {
  const STORIES = [
    "Story,Answers,Reference,Emoji",
    "Jonah and the big fish,jonah,Jonah 1-2,",
    'David and Goliath,"goliath, david and goliath",,🧒🪨',
    ",missing story,,", // skipped
  ].join("\n");

  it("reads the Stories tab and splits the answers", async () => {
    vi.stubEnv("STORIES_CSV_URL", "https://example.test/stories.csv");
    vi.stubGlobal("fetch", respond(STORIES));
    const { loadStories } = await freshSheet();
    expect(await loadStories()).toEqual([
      { story: "Jonah and the big fish", answers: ["jonah"], reference: "Jonah 1-2", emoji: undefined },
      {
        story: "David and Goliath",
        answers: ["goliath", "david and goliath"],
        reference: undefined,
        emoji: "🧒🪨",
      },
    ]);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("returns nothing when there's no Stories tab", async () => {
    vi.stubEnv("STORIES_CSV_URL", "");
    const { loadStories } = await freshSheet();
    expect(await loadStories()).toEqual([]);
  });

  it("explains when the link is the /edit link instead of the published CSV", async () => {
    vi.stubEnv("STORIES_CSV_URL", "https://docs.google.com/spreadsheets/d/x/edit");
    vi.stubGlobal("fetch", respond("<!DOCTYPE html><html>sign in</html>"));
    const { loadStories } = await freshSheet();
    await expect(loadStories()).rejects.toThrow(/Publish to web/);
  });
});

describe("loadRiddles", () => {
  const RIDDLES = [
    "Riddle,Answers,Reference",
    "I built a boat on dry land. Who am I?,noah,Genesis 6-9",
    'My strength was in my hair. Who am I?,"samson, the strong man",',
    "A riddle with no answer,,", // skipped
  ].join("\n");

  it("reads the Riddles tab and splits the answers", async () => {
    vi.stubEnv("RIDDLES_CSV_URL", "https://example.test/riddles.csv");
    vi.stubGlobal("fetch", respond(RIDDLES));
    const { loadRiddles } = await freshSheet();
    expect(await loadRiddles()).toEqual([
      { riddle: "I built a boat on dry land. Who am I?", answers: ["noah"], reference: "Genesis 6-9" },
      {
        riddle: "My strength was in my hair. Who am I?",
        answers: ["samson", "the strong man"],
        reference: undefined,
      },
    ]);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("keeps an answer that is a list of names whole", async () => {
    vi.stubEnv("RIDDLES_CSV_URL", "https://example.test/riddles.csv");
    const rows = [
      '"Shadrach, Meshach and Abednego"',
      '"Simon, a tanner"',
      '"James and John, the sons of Zebedee"',
      '"Shadrach, Meshach, and Abednego"',
      // Alternatives, not a list
      '"Aaron, Moses and Aaron"',
      '"The two spies, Joshua and Caleb"',
      '"The sons of thunder, James and John"',
    ];
    vi.stubGlobal("fetch", respond(["Riddle,Answers", ...rows.map((r, i) => `Riddle ${i},${r}`)].join("\n")));
    const { loadRiddles } = await freshSheet();
    expect((await loadRiddles()).map(r => r.answers)).toEqual([
      ["Shadrach, Meshach and Abednego"],
      ["Simon", "a tanner"],
      ["James and John", "the sons of Zebedee"],
      ["Shadrach, Meshach, and Abednego"],
      ["Aaron", "Moses and Aaron"],
      ["The two spies", "Joshua and Caleb"],
      ["The sons of thunder", "James and John"],
    ]);
  });

  it("returns nothing when there's no Riddles tab", async () => {
    vi.stubEnv("RIDDLES_CSV_URL", "");
    const { loadRiddles } = await freshSheet();
    expect(await loadRiddles()).toEqual([]);
  });

  it("uses the last good copy when Google Sheets is down", async () => {
    vi.stubEnv("RIDDLES_CSV_URL", "https://example.test/riddles.csv");
    vi.stubGlobal("fetch", respond(RIDDLES));
    const { loadRiddles } = await freshSheet();
    await loadRiddles();
    vi.stubGlobal("fetch", respond("", 503));
    expect(await loadRiddles()).toHaveLength(2);
  });
});

it("reads optional semicolon-separated evidence from either game", async () => {
  vi.stubEnv("RIDDLES_CSV_URL", "https://example.test/r");
  vi.stubEnv("STORIES_CSV_URL", "https://example.test/s");
  const sheet = await freshSheet();
  for (const [column, load] of [
    ["Riddle", sheet.loadRiddles],
    ["Story", sheet.loadStories],
  ] as const) {
    vi.stubGlobal(
      "fetch",
      respond(column + ",Answers,Evidence\nFlood,Noah, built the ark ; gathered animals ;;")
    );
    expect(await load()).toMatchObject([
      { answers: ["Noah"], evidence: ["built the ark", "gathered animals"] },
    ]);
  }
});

describe("loadWordSearches", () => {
  const TAB = [
    "Theme,Reference,Words",
    '"The Lord is my shepherd",Psalm 23,"Shepherd, green pastures, waters, cup, oil"',
    'David and Goliath,,"David, Goliath, sling, stones, Holy Spirit, giant, I"', // "I" is too short
    'Too few,,"one, two, three"', // skipped: under 4 words
    ',Psalm 1,"tree, river, fruit, leaf"', // skipped: no theme
  ].join("\n");

  it("reads the WordSearch tab, turning each word into grid letters", async () => {
    vi.stubEnv("WORDSEARCH_CSV_URL", "https://example.test/wordsearch.csv");
    vi.stubGlobal("fetch", respond(TAB));
    const { loadWordSearches } = await freshSheet();
    expect(await loadWordSearches()).toEqual([
      {
        theme: "The Lord is my shepherd",
        reference: "Psalm 23",
        words: ["SHEPHERD", "WATERS", "CUP", "OIL"], // GREENPASTURES is too long for the grid
      },
      {
        theme: "David and Goliath",
        reference: undefined,
        words: ["DAVID", "GOLIATH", "SLING", "STONES", "HOLYSPIRIT", "GIANT"],
      },
    ]);
  });

  it("returns nothing when there's no WordSearch tab", async () => {
    vi.stubEnv("WORDSEARCH_CSV_URL", "");
    const { loadWordSearches } = await freshSheet();
    expect(await loadWordSearches()).toEqual([]);
  });

  it("keeps the last good copy when the tab can't be downloaded", async () => {
    vi.stubEnv("WORDSEARCH_CSV_URL", "https://example.test/wordsearch.csv");
    vi.stubGlobal("fetch", respond(TAB));
    const { loadWordSearches } = await freshSheet();
    const first = await loadWordSearches();
    vi.stubGlobal("fetch", respond("", 500));
    expect(await loadWordSearches()).toEqual(first);
  });
});
