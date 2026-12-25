import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const group = "123-456@g.us";
const author = "123@lid";
const wa = vi.hoisted(() => ({
  handle: undefined as ((msg: unknown) => void) | undefined,
  sendMessage: vi.fn(),
  render: vi.fn(),
  recap: vi.fn(),
  groupId: "123-456@g.us",
}));

vi.mock("../src/config", () => ({
  optionalEnv: (key: string) =>
    key === "GROUP_ID" ? wa.groupId : key === "GROUP_NAME" ? "Our Fellowship" : undefined,
}));
vi.mock("../src/state", () => ({ load: vi.fn() }));
vi.mock("../src/logger", () => ({ errorKind: () => "Error" }));
vi.mock("../src/core", async () => ({
  SCHEDULE: {},
  replyTo: (await import("../src/format")).replyTo,
  personalRecap: wa.recap,
  renderCard: wa.render,
  groupRecap: () => "Group recap",
}));
vi.mock("node-cron", () => ({ default: { schedule: vi.fn() } }));
vi.mock("whatsapp-web.js", () => ({
  Client: class {
    on(event: string, callback: (msg: unknown) => void) {
      if (event === "message") wa.handle = callback;
    }
    sendMessage = wa.sendMessage;
    pupBrowser = {};
    pupPage = { evaluate: vi.fn() };
    async initialize() {}
  },
  MessageMedia: class {
    constructor(
      public mimetype: string,
      public data: string
    ) {}
  },
  LocalAuth: vi.fn(),
}));

beforeAll(async () => {
  // Import the real router without registering shutdown handlers on the test worker.
  const listeners = vi.spyOn(process, "on").mockReturnValue(process);
  const tz = process.env.TZ;
  try {
    await import("../src/bot");
  } finally {
    listeners.mockRestore();
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

beforeEach(() => {
  vi.useFakeTimers();
  wa.sendMessage.mockReset();
  wa.render.mockReset().mockResolvedValue("png");
  wa.recap.mockReset().mockReturnValue({ text: "Personal recap", card: { name: "Ama" } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function request(body: string, from = group) {
  wa.handle!({
    body,
    from,
    author,
    id: { id: "request", remote: from },
    getChat: async () => ({ sendStateTyping: vi.fn() }),
  });
  await vi.runAllTimersAsync();
}

it.each(["!wrapped", "!wrapped now", "!wrapped 2026", "!wrapped group"])(
  "posts %s only in the configured group",
  async command => {
    await request(command);
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(
      group,
      expect.stringContaining("recap"),
      expect.anything()
    );
    if (command !== "!wrapped group") expect(wa.recap).toHaveBeenCalledWith(author, expect.any(String));
  }
);

it.each(["!wrapped card", "!wrapped card now", "!wrapped card 2026"])(
  "posts %s as one group image",
  async command => {
    await request(command);
    expect(wa.render).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ from: group }),
      command === "!wrapped card now",
      { page: expect.anything(), fallback: "Our Fellowship" }
    );
    expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(
      group,
      expect.objectContaining({ mimetype: "image/png" }),
      expect.anything()
    );
  }
);

it("keeps the text fallback in the group when rendering fails", async () => {
  wa.render.mockRejectedValueOnce(new Error("browser unavailable"));
  await request("!wrapped card");
  expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(
    group,
    expect.stringContaining("Personal recap"),
    expect.anything()
  );
});

it("does not send another message when image delivery fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  wa.sendMessage.mockRejectedValueOnce(new Error("send failed"));
  await request("!wrapped card");
  expect(wa.sendMessage).toHaveBeenCalledTimes(1);
  expect(wa.sendMessage.mock.calls[0]![0]).toBe(group);
});

it("ignores requests outside the configured group", async () => {
  for (const from of ["123@lid", "123@c.us", "999@g.us"]) await request("!wrapped card", from);
  expect(wa.recap).not.toHaveBeenCalled();
  expect(wa.sendMessage).not.toHaveBeenCalled();
});

it.each(["123@lid", "123@c.us"])("rejects a private GROUP_ID (%s) at startup", async id => {
  wa.groupId = id;
  vi.resetModules();
  const listeners = vi.spyOn(process, "on").mockReturnValue(process);
  try {
    await expect(import("../src/bot")).rejects.toThrow("GROUP_ID");
  } finally {
    listeners.mockRestore();
    wa.groupId = group;
  }
});

it("retries a failed quoted text reply only in the same group", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  wa.sendMessage.mockRejectedValueOnce(new Error("quote failed"));
  await request("!wrapped");
  expect(wa.sendMessage.mock.calls.map(([to]) => to)).toEqual([group, group]);
  expect(wa.sendMessage.mock.calls[1]![2]).not.toHaveProperty("quotedMessageId");
});
