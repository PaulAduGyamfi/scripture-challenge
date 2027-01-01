// What bot.ts does with WhatsApp, seen from the library's side: only whatsapp-web.js and the game are
// faked. So these tests hold whichever file talks to WhatsApp.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const GROUP = "123-456@g.us";
const ADMIN = "1@lid";
const AMA = "2@lid";

const wa = vi.hoisted(() => ({
  on: new Map<string, (arg?: unknown) => void>(),
  signals: new Map<string, (arg?: unknown) => void>(),
  env: {} as Record<string, string | undefined>,
  options: undefined as unknown,
  sendMessage: vi.fn(),
  sendReaction: vi.fn(),
  getState: vi.fn(),
  destroy: vi.fn(),
  initialize: vi.fn(),
  handleMessage: vi.fn(),
  newPuzzle: vi.fn(),
  ask: vi.fn(),
  qa: false,
  gameOpen: false,
  info: undefined as unknown,
  schedulerStart: vi.fn(),
  scheduler: undefined as import("../src/scheduler").Options | undefined,
}));

vi.mock("whatsapp-web.js", () => ({
  Client: class {
    constructor(options: unknown) {
      wa.options = options;
    }
    on(event: string, listener: () => void) {
      wa.on.set(event, listener);
    }
    get info() {
      return wa.info;
    }
    sendMessage = wa.sendMessage;
    sendReaction = wa.sendReaction;
    getState = wa.getState;
    destroy = wa.destroy;
    initialize = wa.initialize;
  },
  LocalAuth: vi.fn(),
}));
vi.mock("../src/config", () => ({ optionalEnv: (key: string) => wa.env[key] }));
vi.mock("../src/state", () => ({ load: vi.fn() }));
vi.mock("../src/jobs", () => ({ JOBS: {} }));
vi.mock("../src/scheduler", () => ({
  createScheduler: (options: import("../src/scheduler").Options) => {
    wa.scheduler = options;
    return { start: wa.schedulerStart };
  },
}));
vi.mock("../src/core", async () => ({
  replyTo: (await import("../src/format")).replyTo,
  help: () => "Help text",
  words: () => "Words grid",
  handleMessage: wa.handleMessage,
  newPuzzle: wa.newPuzzle,
  ask: wa.ask,
  qaEnabled: () => wa.qa,
  anyGameOpen: () => wa.gameOpen,
  ANSWER_MARK: "(BSB)*",
}));

const exit = vi.fn();
const errors = vi.fn();
const logs = vi.fn();
const typing = vi.fn();

async function startBot() {
  vi.resetModules();
  await import("../src/bot");
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  wa.on.clear();
  wa.signals.clear();
  wa.env = { GROUP_ID: GROUP, ADMIN_ID: ADMIN };
  wa.qa = false;
  wa.info = { wid: { _serialized: "999@c.us" } };
  wa.initialize.mockResolvedValue(undefined);
  wa.destroy.mockResolvedValue(undefined);
  wa.getState.mockResolvedValue("CONNECTED");
  vi.stubEnv("TZ", process.env.TZ);
  vi.spyOn(process, "exit").mockImplementation(exit as never);
  vi.spyOn(process, "on").mockImplementation(((event: string, listener: () => void) => {
    wa.signals.set(event, listener);
    return process;
  }) as never);
  vi.spyOn(console, "error").mockImplementation(errors);
  vi.spyOn(console, "log").mockImplementation(logs);
  await startBot();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const message = (body: string, more: Record<string, unknown> = {}) => ({
  body,
  from: GROUP,
  author: AMA,
  fromMe: false,
  timestamp: 1_000,
  id: { id: "ABC", _serialized: "false_group_ABC" },
  getChat: async () => ({ sendStateTyping: typing }),
  getContact: async () => ({ pushname: "Ama", name: "Ama K" }),
  ...more,
});
const receive = (body: string, more?: Record<string, unknown>) => wa.on.get("message")!(message(body, more));
const settle = () => vi.advanceTimersByTimeAsync(10_000); // longer than any human-like pause

describe("replies", () => {
  it("shows typing, pauses, then quotes and tags the sender", async () => {
    receive(" !HELP ");
    await vi.advanceTimersByTimeAsync(2_900);
    expect(typing).toHaveBeenCalledOnce();
    expect(wa.sendMessage).not.toHaveBeenCalled();
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 Help text", {
      mentions: [AMA],
      quotedMessageId: "false_group_ABC",
    });
  });

  it("still replies when typing fails", async () => {
    receive("!help", { getChat: async () => Promise.reject(new Error("no chat")) });
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledOnce();
  });

  it.each([
    [{ id: "ABC", remote: GROUP, participant: AMA }, `false_${GROUP}_ABC_${AMA}`],
    [{ id: "ABC", fromMe: true, remote: { _serialized: GROUP } }, `true_${GROUP}_ABC`],
  ])("builds a missing message ID from %j", async (id, quotedMessageId) => {
    receive("!help", { id });
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 Help text", {
      mentions: [AMA],
      quotedMessageId,
    });
  });

  it("sends !words the Word Search grid", async () => {
    receive("!words");
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 Words grid", expect.anything());
  });

  it("replies without a quote when there is no message ID", async () => {
    receive("!help", { id: {} });
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 Help text", { mentions: [AMA] });
  });
});

describe("guesses", () => {
  it("passes the sender, name, trimmed text, send time and ID to the game", async () => {
    receive(" John 3:16 ");
    await settle();
    expect(wa.handleMessage).toHaveBeenCalledExactlyOnceWith(AMA, "Ama", "John 3:16", 1_000_000, "ABC");
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    [{ name: "Saved" }, "Saved"],
    [{}, "Someone"],
  ])("names %j %s", async (contact, name) => {
    receive("John 3:16", { getContact: async () => contact });
    await settle();
    expect(wa.handleMessage.mock.calls[0]![1]).toBe(name);
  });

  it.each([{ from: "9@g.us" }, { from: AMA }, { fromMe: true }, { body: "  " }])("ignores %j", async more => {
    receive("John 3:16", more);
    await settle();
    expect(wa.handleMessage).not.toHaveBeenCalled();
  });

  it("only reacts to a wrong answer", async () => {
    wa.handleMessage.mockResolvedValue({ kind: "react", emoji: "🤔" });
    receive("John 3:17");
    await settle();
    expect(wa.sendReaction).toHaveBeenCalledExactlyOnceWith("false_group_ABC", "🤔");
    expect(wa.sendMessage).not.toHaveBeenCalled();
    expect(logs).toHaveBeenCalledWith("Reacted 🤔");
  });

  it("skips the reaction when there is no message ID", async () => {
    wa.handleMessage.mockResolvedValue({ kind: "react", emoji: "🤔" });
    receive("John 3:17", { id: {} });
    await settle();
    expect(wa.sendReaction).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith("Couldn't react 🤔: no message ID");
  });

  it("reacts to a win, and replies even if the reaction fails", async () => {
    wa.handleMessage.mockResolvedValue({ kind: "win", text: "@2 wins", mentions: [AMA] });
    wa.sendReaction.mockRejectedValue(new Error("no reaction"));
    receive("John 3:16");
    await settle();
    expect(wa.sendReaction).toHaveBeenCalledExactlyOnceWith("false_group_ABC", "🔥");
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 wins", expect.anything());
  });

  it("sends replies in the order the game decided them, even when an earlier pause is longer", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0.99).mockReturnValueOnce(0); // 9.9 s, then 3 s
    wa.handleMessage
      .mockResolvedValueOnce({ kind: "win", text: "@2 found LORD, 1 of 8", mentions: [AMA] })
      .mockResolvedValueOnce({ kind: "win", text: "@3 found CUP, 2 of 8", mentions: ["3@lid"] });
    receive("lord");
    receive("cup", { author: "3@lid" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(wa.sendMessage).not.toHaveBeenCalled(); // the 2nd reply's pause is over, but it waits its turn
    await settle();
    expect(wa.sendMessage.mock.calls.map(([, text]) => text)).toEqual([
      "@2 found LORD, 1 of 8",
      "@3 found CUP, 2 of 8",
    ]);
  });

  it("keeps replying after a reply fails to send", async () => {
    wa.sendMessage
      .mockRejectedValueOnce(new Error("quote failed"))
      .mockRejectedValueOnce(new Error("send failed"));
    receive("!help");
    await settle();
    receive("!help");
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledTimes(3);
  });

  it("holds late and on-track replies for a minute, then posts them together", async () => {
    const reply = (kind: string, id: string) => ({ kind, text: `@${id} ${kind}`, mentions: [`${id}@lid`] });
    wa.handleMessage
      .mockResolvedValueOnce(reply("late", "2"))
      .mockResolvedValueOnce(reply("late", "3"))
      .mockResolvedValueOnce(reply("onTrack", "4"))
      .mockResolvedValueOnce(reply("onTrack", "3"));
    for (const author of ["2", "3", "4", "3"]) {
      receive("John 3:16", { author: `${author}@lid` });
      await vi.advanceTimersByTimeAsync(0);
    }
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledOnce();
    expect(wa.sendReaction.mock.calls.map(([, emoji]) => emoji)).toEqual(["👏", "👍", "👍"]);
    await vi.advanceTimersByTimeAsync(49_000);
    expect(wa.sendMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wa.sendMessage).toHaveBeenCalledTimes(2);
    expect(wa.sendMessage).toHaveBeenLastCalledWith(GROUP, "@3 late\n\n@4 onTrack\n\n@3 onTrack", {
      mentions: ["3@lid", "4@lid"],
    });
  });
});

describe("admin commands", () => {
  it("runs them for the admin only", async () => {
    wa.newPuzzle.mockResolvedValue("New puzzle");
    receive("!new");
    await settle();
    expect(wa.newPuzzle).not.toHaveBeenCalled();
    receive("!new", { author: ADMIN });
    await settle();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "New puzzle", { mentions: [] });
  });
});

describe("first run, without a GROUP_ID", () => {
  beforeEach(async () => {
    wa.env = {};
    await startBot();
  });

  it("shows group IDs and never posts", async () => {
    receive("!help");
    receive("!help", { from: AMA });
    await wa.scheduler!.send("post");
    await settle();
    const shown = logs.mock.calls.flat().filter(line => String(line).startsWith("Group ID"));
    expect(shown).toEqual([`Group ID: ${GROUP}  <- put this in .env as GROUP_ID`]);
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it("doesn't start the schedule", () => {
    wa.on.get("ready")!();
    expect(wa.schedulerStart).not.toHaveBeenCalled();
  });
});

describe("connection", () => {
  const detached = new Error("Attempted to use detached Frame 'X'");

  it("starts Chrome with the saved login", () => {
    expect(wa.options).toEqual({ authStrategy: expect.anything(), puppeteer: { args: ["--no-sandbox"] } });
  });

  it("restarts after three bad health checks in a row, not before", async () => {
    wa.on.get("ready")!();
    wa.getState.mockResolvedValueOnce("OPENING").mockResolvedValueOnce("OPENING");
    await vi.advanceTimersByTimeAsync(3 * 120_000); // the third is fine, so the count starts again
    wa.getState.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(2 * 120_000);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(errors).toHaveBeenCalledWith("WhatsApp state is null (3 check(s) in a row)");
    expect(wa.destroy).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("counts a health check that never answers", async () => {
    wa.on.get("ready")!();
    wa.getState.mockReturnValue(new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(150_000);
    expect(errors).toHaveBeenCalledWith("WhatsApp state is NO ANSWER (1 check(s) in a row)");
  });

  it("restarts at once when WhatsApp's page is gone", async () => {
    wa.on.get("ready")!();
    wa.getState.mockRejectedValue(detached);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("restarts when a message fails because the page is gone, but not for other errors", async () => {
    wa.handleMessage.mockRejectedValueOnce(new Error("bad message"));
    receive("John 3:16");
    await settle();
    expect(exit).not.toHaveBeenCalled();
    wa.handleMessage.mockRejectedValueOnce(detached);
    receive("John 3:16");
    await settle();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("tells the scheduler whether WhatsApp is connected", async () => {
    await expect(wa.scheduler!.isConnected()).resolves.toBe(true);
    wa.getState.mockResolvedValueOnce("OPENING");
    await expect(wa.scheduler!.isConnected()).resolves.toBe(false);
    wa.getState.mockRejectedValueOnce(new Error("offline"));
    await expect(wa.scheduler!.isConnected()).resolves.toBe(false);
    expect(exit).not.toHaveBeenCalled();
    wa.scheduler!.onError!(detached);
    await expect(wa.scheduler!.isConnected()).resolves.toBe(false); // quitting
    await settle();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("restarts when WhatsApp logs the bot out", async () => {
    wa.on.get("disconnected")!("LOGOUT");
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveBeenCalledWith("Disconnected from WhatsApp:", "LOGOUT");
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("restarts when WhatsApp can't start", async () => {
    wa.initialize.mockRejectedValue(new Error("no Chrome"));
    await startBot();
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveBeenCalledWith("Couldn't start WhatsApp:", expect.anything());
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it.each(["SIGINT", "SIGTERM"])("closes Chrome once, then exits cleanly on %s", async signal => {
    wa.signals.get(signal)!();
    wa.signals.get(signal)!();
    await vi.advanceTimersByTimeAsync(0);
    expect(wa.destroy).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("exits after 5 seconds if Chrome won't close", async () => {
    wa.destroy.mockReturnValue(new Promise(() => {}));
    wa.signals.get("SIGINT")!();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });
});

describe("Bible questions", () => {
  const answerText = "Jesus wept.\n\n📖 *John 11:35 (BSB)* Jesus wept.";
  const quoting = (body: string, fromMe = true) => ({
    hasQuotedMsg: true,
    getQuotedMessage: async () => ({ fromMe, body }),
  });

  beforeEach(() => {
    wa.qa = true;
    wa.gameOpen = false;
    wa.ask.mockResolvedValue("an answer");
  });

  it.each([
    ["!ask why did Jesus weep?", {}, "why did Jesus weep?"],
    ["!ASK", {}, ""],
    ["@999 why did Jesus weep?", { mentionedIds: ["999@c.us"] }, "why did Jesus weep?"],
  ])("answers %j", async (body, more, question) => {
    receive(body, more);
    await settle();
    expect(wa.ask).toHaveBeenCalledExactlyOnceWith(AMA, question, undefined);
    expect(wa.handleMessage).not.toHaveBeenCalled();
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(GROUP, "@2 an answer", expect.anything());
  });

  it("carries a reply to an answer on, with the answer as context", async () => {
    receive("what about Mark 16?", quoting(answerText));
    await settle();
    expect(wa.ask).toHaveBeenCalledExactlyOnceWith(AMA, "what about Mark 16?", answerText);
  });

  it.each([
    ["a reply to the puzzle post", quoting("☀️ Today's verse: *TLIMS*")],
    ["a reply to someone else's message", quoting(answerText, false)],
    ["a mention of someone else", { mentionedIds: ["5@c.us"] }],
    ["an !asking lookalike", {}],
  ])("treats %s as a guess", async (_, more) => {
    receive(_ === "an !asking lookalike" ? "!asking" : "John 3:16", more);
    await settle();
    expect(wa.ask).not.toHaveBeenCalled();
    expect(wa.handleMessage).toHaveBeenCalledOnce();
  });

  it.each([
    ["an @mention", "@999 John 3:16", { mentionedIds: ["999@c.us"] }],
    ["a reply to an answer", "Psalm 23:1", quoting(answerText)],
  ])("scores %s as a guess while a game is open", async (_, body, more) => {
    wa.gameOpen = true;
    receive(body, more);
    await settle();
    expect(wa.ask).not.toHaveBeenCalled();
    expect(wa.handleMessage).toHaveBeenCalledOnce();
  });

  it("still answers !ask while a game is open", async () => {
    wa.gameOpen = true;
    receive("!ask why did Jesus weep?");
    await settle();
    expect(wa.ask).toHaveBeenCalledExactlyOnceWith(AMA, "why did Jesus weep?", undefined);
    expect(wa.handleMessage).not.toHaveBeenCalled();
  });

  it("stays silent when the limit has already been explained", async () => {
    wa.ask.mockResolvedValue(null);
    receive("!ask again?");
    await settle();
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it("is off unless QA_ENABLED: !ask goes to the game like any message", async () => {
    wa.qa = false;
    receive("!ask why did Jesus weep?");
    await settle();
    expect(wa.ask).not.toHaveBeenCalled();
    expect(wa.handleMessage).toHaveBeenCalledOnce();
  });
});
