// Build new records from known categories and numbers. Never forward the Pino record itself.
function category(value: unknown, allowed: string[]) {
  return typeof value === "string" && allowed.includes(value) ? value : undefined;
}

function metric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function externalEvent(record: Record<string, unknown>) {
  const event = record.event;
  const dt = Date.now();
  const latencyMs = metric(record.latencyMs);
  const error =
    typeof record.error === "string" && /^HTTP [1-5]\d\d$/.test(record.error)
      ? record.error
      : category(record.error, ["Error", "SyntaxError", "TypeError", "TimeoutError"]);

  switch (event) {
    case "message":
      return {
        dt,
        event,
        latencyMs,
        path: category(record.path, [
          "ai_ref",
          "ai_emoji",
          "ai_riddle",
          "chatter",
          "deterministic",
          "ignored",
        ]),
        verdict: category(record.verdict, ["win", "late", "onTrack", "close", "wrong", "ignored", "error"]),
        verification: category(record.verification, [
          "verified",
          "unverified",
          "close",
          "ambiguous",
          "wrong",
          "not_a_guess",
        ]),
        rejectedAiWin: record.rejectedAiWin === true,
      };
    case "ai_request":
    case "ai_function":
      return {
        dt,
        event,
        latencyMs,
        error,
        fn: category(record.fn, [
          "askClaude",
          "aiReadGuess",
          "judgeStoryGuess",
          "judgeRiddleGuess",
          "celebrate",
          "makeHint",
          "makeEmoji",
        ]),
        model: category(record.model, ["claude-haiku-4-5-20251001"]),
        promptVersion:
          typeof record.promptVersion === "string" && /^v\d+\.\d+$/.test(record.promptVersion)
            ? record.promptVersion
            : undefined,
        outcome: category(record.outcome, [
          "answer",
          "ambiguous",
          "correct",
          "wrong",
          "not_a_guess",
          "disabled",
          "capped",
          "success",
          "error",
        ]),
        inputTokens: metric(record.inputTokens),
        outputTokens: metric(record.outputTokens),
        estimatedCostUsd: metric(record.estimatedCostUsd),
      };
    case "healthcheck":
      return {
        dt,
        event,
        error,
        slot: category(record.slot, ["morning", "riddle", "wordsearch", "emoji"]),
        status: metric(record.status),
      };
    default:
      return undefined;
  }
}

const pending: NonNullable<ReturnType<typeof externalEvent>>[] = [];
let busy = false;
let warned = false;

// One batch in flight and one waiting. Drop excess events instead of slowing the game.
export function monitor(value: unknown): void {
  const token = process.env.BETTER_STACK_SOURCE_TOKEN?.trim();
  const host = process.env.BETTER_STACK_INGESTING_HOST?.trim();
  if (!host || !token || pending.length >= 50 || !value || typeof value !== "object") return;
  if (!/^(?:s\d+\.[a-z0-9-]+\.betterstackdata\.com|in\.logs\.betterstack\.com)$/i.test(host)) return;
  const event = externalEvent(value as Record<string, unknown>);
  if (!event) return;
  pending.push(event);
  if (busy) return;
  busy = true;
  setTimeout(async () => {
    try {
      while (pending.length) {
        const response = await fetch(`https://${host}/`, {
          method: "POST",
          redirect: "error",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(pending.splice(0)),
          signal: AbortSignal.timeout(3000),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error();
        warned = false;
      }
    } catch {
      pending.length = 0;
      if (!warned) console.warn("Better Stack delivery failed. Check the source settings and connectivity.");
      warned = true;
    } finally {
      busy = false;
    }
  }, 1000).unref();
}
