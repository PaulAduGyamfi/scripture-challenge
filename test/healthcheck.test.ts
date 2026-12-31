import { it, expect, vi, afterEach, beforeAll } from "vitest";
import { pingHealthcheck } from "../src/healthcheck";
import { logger } from "../src/logger";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("skips unset URLs", async () => {
  vi.stubEnv("HEALTHCHECK_MORNING_URL", undefined);
  const get = vi.fn();
  vi.stubGlobal("fetch", get);
  await expect(pingHealthcheck("morning")).resolves.toBeUndefined();
  expect(get).not.toHaveBeenCalled();
});

it.each(["ok", "offline", "timeout", "http"])("uses a bounded GET and fails open for %s", async outcome => {
  const url = "https://example.invalid/private";
  vi.stubEnv("HEALTHCHECK_WORDSEARCH_URL", url);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  const get = vi.fn(async () => {
    if (outcome === "offline") throw new Error(url);
    if (outcome === "timeout") throw new DOMException(url, "TimeoutError");
    return new Response(null, { status: outcome === "http" ? 503 : 200 });
  });
  vi.stubGlobal("fetch", get);
  await expect(pingHealthcheck("wordsearch")).resolves.toBeUndefined();
  expect(timeout).toHaveBeenCalledWith(3000);
  expect(get).toHaveBeenCalledWith(url, { method: "GET", signal: expect.any(AbortSignal) });
  expect(warn).toHaveBeenCalledTimes(outcome === "ok" ? 0 : 1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(url);
});

type Send = import("../src/scheduler").Options["send"];
let scheduledSend: Send;
const start = vi.fn();
const listeners = new Map<string, () => void>();
const send = vi.fn();
const startup: string[] = [];
beforeAll(async () => {
  vi.doMock("../src/scheduler", () => ({
    createScheduler: (options: { send: Send }) => {
      scheduledSend = options.send;
      return { start };
    },
  }));
  vi.doMock("../src/jobs", () => ({ JOBS: {} }));
  vi.doMock("../src/config", () => ({
    optionalEnv: (key: string) => (key === "GROUP_ID" ? "123@g.us" : undefined),
  }));
  vi.doMock("../src/core", () => ({}));
  vi.doMock("../src/state", () => ({ load: () => startup.push("load state") })); // never the real saved game
  vi.doMock("whatsapp-web.js", () => ({
    LocalAuth: vi.fn(),
    Client: class {
      on = (event: string, listener: () => void) => listeners.set(event, listener);
      initialize = async () => startup.push("connect");
      sendMessage = send;
    },
  }));
  const on = vi.spyOn(process, "on").mockReturnValue(process);
  vi.stubEnv("TZ", process.env.TZ);
  await import("../src/bot");
  on.mockRestore();
});

it("checks the saved game before connecting to WhatsApp", () => {
  expect(startup).toEqual(["load state", "connect"]);
});

it("starts the schedule once WhatsApp is ready, and only once", () => {
  vi.spyOn(globalThis, "setInterval").mockReturnValue(1 as never); // the health check
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(start).not.toHaveBeenCalled();
  listeners.get("ready")!();
  listeners.get("ready")!(); // a reconnect
  expect(start).toHaveBeenCalledOnce();
});

it.each(["riddle", "emoji"] as const)("pings only after the scheduled %s send succeeds", async slot => {
  const url = "https://example.invalid/" + slot;
  vi.stubEnv(`HEALTHCHECK_${slot.toUpperCase()}_URL`, url);
  const get = vi.fn().mockResolvedValue(new Response(null));
  vi.stubGlobal("fetch", get);
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(scheduledSend(slot, slot)).rejects.toThrow("offline");
  expect(get).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(undefined);
  await scheduledSend(slot, slot);
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1), { timeout: 300 });
  expect(get).toHaveBeenCalledWith(url, expect.anything());
});
