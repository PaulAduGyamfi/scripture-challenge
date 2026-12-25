import { it, expect, vi } from "vitest";
import { cardHtml, renderCard } from "../src/wrapped-card";
const card = {
  name: "<img src=x>",
  title: "The Scribe",
  period: "2026",
  points: 87,
  wins: 12,
  extraWins: 7,
  speed: "42s",
  rank: "#1",
  reference: "John 3:16",
  note: "Season totals",
};
function fixture() {
  const page = {
    setViewport: vi.fn(),
    setContent: vi.fn(),
    evaluate: vi.fn(),
    screenshot: vi.fn().mockResolvedValue("png"),
    close: vi.fn(),
  };
  const browser = { newPage: async () => page } as unknown as Parameters<typeof renderCard>[0];
  const source = { getChat: vi.fn(async () => ({ isGroup: true, name: "Grace Fellowship" })) };
  return { browser, page, source };
}

it("reads each request's current group name and escapes both names", async () => {
  const { browser, page, source } = fixture();
  expect(await renderCard(browser, card, source)).toBe("png");
  expect(page.setContent).toHaveBeenCalledWith(expect.stringContaining("Grace Fellowship"));
  source.getChat.mockResolvedValue({
    isGroup: true,
    name: " Grace &   Hope\n</strong><script>hello</script>",
  });
  await renderCard(browser, card, source);
  const html = page.setContent.mock.calls[1]![0];
  expect(html).toContain("Grace &amp; Hope &lt;/strong&gt;&lt;script&gt;");
  expect(html).toContain("default-src 'none'");
  expect(html).not.toMatch(/<script|<img|Scripture Challenge/);
  expect(html).toContain("John 3:16");
  expect(page.setViewport).toHaveBeenCalledWith({ width: 1080, height: 1920 });
  expect(page.close).toHaveBeenCalledTimes(2);
});

it("reserves space for the period beside long group names", () => {
  const name = "Grace Fellowship ".repeat(6);
  const html = cardHtml({ ...card, period: "September 2026" }, name);
  expect(html).toContain(name);
  expect(html).toContain("text-overflow:ellipsis");
  expect(html).toContain("September 2026");
});

it("keeps the Bible Wrapped heading without leaking an ID or a private chat name", async () => {
  const { browser, page, source } = fixture();
  source.getChat
    .mockRejectedValueOnce(new Error("123@g.us"))
    .mockResolvedValueOnce({ isGroup: false, name: "Someone" })
    .mockResolvedValueOnce({ isGroup: true, name: "123@g.us" })
    .mockResolvedValueOnce({ isGroup: true, name: "  " });
  for (let i = 0; i < 4; i++) await renderCard(browser, card, source);
  for (const [html] of page.setContent.mock.calls) {
    expect(html).toContain("Bible<br>Wrapped");
    expect(html).not.toMatch(/Someone|123@g.us|Scripture Challenge/);
  }
});

it.each([
  ["2026", false, "trails"],
  ["November 2026", false, "thermal"],
  ["December 2026", true, "prism"],
] as const)("draws the player's score with the %s artwork", async (period, current, theme) => {
  const { browser, page, source } = fixture();
  await renderCard(browser, { ...card, period, points: 321 }, source, current);
  expect(page.evaluate).toHaveBeenCalledWith(expect.any(Function), 321, theme);
  expect(page.screenshot).toHaveBeenCalledWith({ type: "png", encoding: "base64" });
});

it("closes the page when artwork fails to render", async () => {
  const { browser, page, source } = fixture();
  page.evaluate.mockRejectedValue(new Error("drawing failed"));
  await expect(renderCard(browser, card, source)).rejects.toThrow("drawing failed");
  expect(page.close).toHaveBeenCalledOnce();
  expect(page.screenshot).not.toHaveBeenCalled();
});

it.each([undefined, "   ", "123@g.us"])("uses the group subject when the display title is %s", async name => {
  const { browser, page } = fixture();
  const source = {
    getChat: async () => ({
      isGroup: true,
      name,
      groupMetadata: { subject: "  Faith &   Hope\n<Family>  " },
    }),
  };
  await renderCard(browser, card, source, false, { fallback: "Old name" });
  const html = page.setContent.mock.calls[0]![0];
  expect(html).toContain("Faith &amp; Hope &lt;Family&gt;");
  expect(html).not.toMatch(/123@g.us|Old name/);
});

it("uses the current name before the subject or fallback", async () => {
  const { browser, page } = fixture();
  const source = {
    getChat: async () => ({ isGroup: true, name: "Current name", groupMetadata: { subject: "Stale name" } }),
  };
  await renderCard(browser, card, source, false, { fallback: "Old name" });
  expect(page.setContent.mock.calls[0]![0]).toContain("Current name");
});

it("reads just the requesting group's title fields if WhatsApp cannot serialize the chat", async () => {
  const { browser, page, source } = fixture();
  source.getChat.mockRejectedValue(new Error("unavailable"));
  const getChat = vi.fn().mockResolvedValue({ groupMetadata: { subject: "Our Fellowship" } });
  const evaluate = vi.fn((fn: (id: string) => Promise<unknown>, id: string) => fn(id));
  vi.stubGlobal("window", { WWebJS: { getChat } });
  try {
    await renderCard(browser, card, { ...source, from: "123@g.us" }, false, {
      page: { evaluate } as unknown as import("whatsapp-web.js").Client["pupPage"],
      fallback: "Old name",
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(getChat).toHaveBeenCalledExactlyOnceWith("123@g.us", { getAsModel: false });
  expect(page.setContent.mock.calls[0]![0]).toContain("Our Fellowship");
});

it("escapes the configured fallback after a failed lookup and never substitutes a WhatsApp ID", async () => {
  const { browser, page, source } = fixture();
  source.getChat.mockRejectedValue(new Error("unavailable"));
  await renderCard(browser, card, source, false, { fallback: "Hope <Group>" });
  await renderCard(browser, card, source, false, { fallback: "123@lid" });
  expect(page.setContent.mock.calls[0]![0]).toContain("Hope &lt;Group&gt;");
  expect(page.setContent.mock.calls[1]![0]).not.toContain("123@lid");
});
