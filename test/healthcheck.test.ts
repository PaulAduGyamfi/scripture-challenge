import { it, expect, vi, afterEach } from "vitest";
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
  vi.stubEnv("HEALTHCHECK_REVIEW_URL", url);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  const get = vi.fn(async () => {
    if (outcome === "offline") throw new Error(url);
    if (outcome === "timeout") throw new DOMException(url, "TimeoutError");
    return new Response(null, { status: outcome === "http" ? 503 : 200 });
  });
  vi.stubGlobal("fetch", get);
  await expect(pingHealthcheck("review")).resolves.toBeUndefined();
  expect(timeout).toHaveBeenCalledWith(3000);
  expect(get).toHaveBeenCalledWith(url, { method: "GET", signal: expect.any(AbortSignal) });
  expect(warn).toHaveBeenCalledTimes(outcome === "ok" ? 0 : 1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(url);
});
