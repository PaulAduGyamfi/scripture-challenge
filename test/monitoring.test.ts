import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { monitor } from "../src/monitoring";

const host = "s123.eu-nbg-2.betterstackdata.com";
const post = vi.fn<typeof fetch>();
const message = {
  event: "message",
  path: "ai_riddle",
  verdict: "ignored",
  latencyMs: 42,
  rejectedAiWin: true,
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("BETTER_STACK_SOURCE_TOKEN", "test-secret");
  vi.stubEnv("BETTER_STACK_INGESTING_HOST", host);
  vi.stubGlobal("fetch", post.mockResolvedValue(new Response(null, { status: 202 })));
});
afterEach(() => {
  post.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function batch(index = 0) {
  return JSON.parse(String(post.mock.calls[index]?.[1]?.body));
}

it.each([
  undefined,
  "",
  "https://example.org",
  "in.logs.betterstack.com.evil.test",
  "in.logs.betterstack.com@evil.test",
])("skips missing or unsafe hosts (%s)", async value => {
  vi.stubEnv("BETTER_STACK_INGESTING_HOST", value);
  monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(post).not.toHaveBeenCalled();
});
it("requires a source token", async () => {
  vi.stubEnv("BETTER_STACK_SOURCE_TOKEN", " ");
  monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(post).not.toHaveBeenCalled();
});

it("batches only approved values from Pino without forwarding local fields", async () => {
  vi.stubEnv("VITEST", "");
  const local = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const { logger } = await import("../src/logger");
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const privateFields = {
    snippet: "private text",
    hashedSenderId: "private hash",
    senderId: "123@lid",
    name: "private name",
    key: "test-secret",
  };
  const usage = {
    fn: "askClaude",
    model: "claude-haiku-4-5-20251001",
    promptVersion: "v2.0",
    inputTokens: 203,
    outputTokens: 24,
    estimatedCostUsd: 0.000323,
    outcome: "success",
    latencyMs: 786,
  };
  const dt = Date.now();
  logger.info({ ...message, ...privateFields });
  logger.info({ event: "ai_request", ...usage, ...privateFields });
  logger.info({
    event: "ai_function",
    fn: "judgeStoryGuess",
    outcome: "error",
    error: "HTTP 401",
    ...privateFields,
  });
  logger.warn({ event: "healthcheck", slot: "morning", status: 503, url: "private URL" });
  logger.warn({ event: "healthcheck", slot: "riddle", status: 503 });
  logger.warn({ event: "healthcheck", slot: "wordsearch", status: 503 });
  logger.warn({ event: "healthcheck", slot: "emoji", status: 503 });
  expect(local.mock.calls.some(([line]) => String(line).includes("private hash"))).toBe(true);
  local.mockRestore();
  monitor({
    event: "ai_request",
    fn: "private",
    outcome: "secret",
    promptVersion: "private",
    error: "123@lid",
    latencyMs: "secret",
    inputTokens: { name: "private" },
  });
  monitor({ event: "ai_function", fn: "aiReadGuess", outcome: "capped" });
  monitor({ event: "unknown", ...privateFields });
  expect(post).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith(
    "https://" + host + "/",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer test-secret", "Content-Type": "application/json" },
      signal: expect.any(AbortSignal),
    })
  );
  expect(timeout).toHaveBeenCalledWith(3000);
  expect(batch()).toEqual([
    { ...message, dt },
    { event: "ai_request", dt, ...usage },
    { event: "ai_function", dt, fn: "judgeStoryGuess", outcome: "error", error: "HTTP 401" },
    { event: "healthcheck", dt, slot: "morning", status: 503 },
    { event: "healthcheck", dt, slot: "riddle", status: 503 },
    { event: "healthcheck", dt, slot: "wordsearch", status: 503 },
    { event: "healthcheck", dt, slot: "emoji", status: 503 },
    { event: "ai_request", dt },
    { event: "ai_function", dt, fn: "aiReadGuess", outcome: "capped" },
  ]);
});

it.each(["timeout", "offline", "http"])("survives %s and recovers on the next batch", async failure => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  if (failure === "http") post.mockResolvedValueOnce(new Response(null, { status: 403 }));
  else
    post.mockRejectedValueOnce(
      failure === "timeout" ? new DOMException("test-secret", "TimeoutError") : new Error("test-secret")
    );
  monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(warn).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain("test-secret");
  monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(post).toHaveBeenCalledTimes(2);
  expect(batch(1)).toHaveLength(1);
});

it("bounds both the waiting batch and concurrent requests", async () => {
  let finish!: (value: Response) => void;
  post.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  for (let i = 0; i < 100; i++) monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(batch()).toHaveLength(50);
  for (let i = 0; i < 100; i++) monitor(message);
  await vi.advanceTimersByTimeAsync(1000);
  expect(post).toHaveBeenCalledOnce();
  finish(new Response(null, { status: 202 }));
  await vi.advanceTimersByTimeAsync(1);
  expect(batch(1)).toHaveLength(50);
});

it("exports verification categories without candidate or evidence text", async () => {
  for (const verification of ["verified", "unverified", "ambiguous", "sensitive"])
    monitor({ ...message, verification, candidate: "sensitive", evidence: ["sensitive"] });
  await vi.advanceTimersByTimeAsync(1000);
  expect(batch().map((r: { verification?: string }) => r.verification)).toEqual([
    "verified",
    "unverified",
    "ambiguous",
    undefined,
  ]);
  expect(JSON.stringify(batch())).not.toContain("sensitive");
});

it("forwards the chatter path", async () => {
  monitor({ ...message, path: "chatter", rejectedAiWin: false });
  await vi.advanceTimersByTimeAsync(1000);
  expect(batch()[0]).toMatchObject({ event: "message", path: "chatter" });
});
