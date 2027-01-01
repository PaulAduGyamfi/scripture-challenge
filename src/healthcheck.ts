import { errorKind, logger } from "./logger";

export async function pingHealthcheck(slot: string): Promise<void> {
  const url = process.env[`HEALTHCHECK_${slot.toUpperCase()}_URL`]?.trim();
  if (!url) return;
  try {
    const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(3000) });
    await response.body?.cancel();
    if (!response.ok) logger.warn({ event: "healthcheck", slot, status: response.status });
  } catch (err) {
    logger.warn({ event: "healthcheck", slot, error: errorKind(err) });
  }
}
