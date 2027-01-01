import { pingHealthcheck } from "./healthcheck";
import { errorKind } from "./logger";
import * as core from "./core";
import { JOBS } from "./jobs";
import { createScheduler, type Outgoing } from "./scheduler";
import * as state from "./state";
import { optionalEnv } from "./config";
import { createTransport } from "./transport";
import type { IncomingMessage, SendOptions, TransportAdapter } from "./transport/types";

const GROUP_ID = optionalEnv("GROUP_ID"); // empty on the very first run
if (GROUP_ID && !GROUP_ID.endsWith("@g.us")) throw new Error("GROUP_ID must be a WhatsApp group");
const ADMIN_ID = optionalEnv("ADMIN_ID"); // you, for test commands
const TZ = optionalEnv("TZ_NAME") ?? "America/New_York";

// Fail fast on a mistyped time zone instead of posting at the wrong hour
try {
  new Intl.DateTimeFormat("en-US", { timeZone: TZ });
} catch {
  throw new Error(`TZ_NAME "${TZ}" isn't a real time zone (try America/Chicago)`);
}
// Run the whole bot on church time, so the week and season reset at the same midnight the
// schedule uses. Otherwise a UTC server would reset before the Sunday 8:05 PM wrap-up.
process.env.TZ = TZ;

state.load(); // stop here if the saved game is missing or damaged, not on the first message

// Log unexpected errors instead of dying silently; pm2 keeps the logs
process.on("unhandledRejection", err => console.error("Unhandled error:", errorKind(err)));

// The only place that picks the library: TRANSPORT=puppeteer (default) or baileys
const transport: TransportAdapter = createTransport(optionalEnv("TRANSPORT"));

// Player IDs are for scoring and mentions only. All outbound messages go to the configured group.
async function sendToGroup(text: string, options: SendOptions): Promise<void> {
  if (!GROUP_ID) return;
  await transport.sendMessage(GROUP_ID, text, options);
}

// ---------- Human-like pacing ----------
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const humanPause = () => wait(3_000 + Math.random() * 7_000); // 3 to 10 seconds
let lastLateReply = 0; // for "already solved" replies
let heldReplies: core.Post[] = []; // late / on-track replies waiting their turn
let heldTimer: NodeJS.Timeout | null = null;

// Plain text becomes a post without @mentions
const asPost = (out: string | core.Post): core.Post =>
  typeof out === "string" ? { text: out, mentions: [] } : out;

// Replies go out in the order they were asked for, so a rush of Word Search finds can't arrive as
// "3 of 8" before "2 of 8". Each reply's pause starts at once and runs alongside the others', but it
// sends only after the reply before it, so a rush doesn't add the pauses up.
let lastReply: Promise<void> = Promise.resolve();

function replyLikeAPerson(msg: IncomingMessage, out: string | core.Post): Promise<void> {
  // shows "typing..." like a person; nice to have only, WhatsApp Web updates sometimes break it
  void Promise.resolve()
    .then(() => msg.showTyping())
    .catch(() => {});
  const pause = humanPause(); // started now, before anything is awaited, to keep this reply's place
  const before = lastReply;
  const mine = (async () => {
    await before;
    await pause;
    await sendReply(msg, out);
  })();
  lastReply = mine.catch(() => {}); // a failed reply mustn't hold up the ones after it
  return mine;
}

async function sendReply(msg: IncomingMessage, out: string | core.Post): Promise<void> {
  const { text, mentions } = core.replyTo(msg.senderId ?? msg.chatId, out); // always tags who asked
  const quoted = msg.ref; // quotes their message, when WhatsApp gives us its ID
  if (quoted) {
    try {
      await sendToGroup(text, { mentions, quote: quoted });
      return;
    } catch (err) {
      // the quote is nice to have; the reply is not
      console.error(`Couldn't quote message, sending without it:`, errorKind(err));
    }
  }
  await sendToGroup(text, { mentions });
}

async function post(out: Outgoing, heartbeat?: "morning" | "riddle" | "wordsearch" | "emoji"): Promise<void> {
  if (!out || !GROUP_ID) return;
  const { text, mentions } = asPost(out);
  await sendToGroup(text, { mentions });
  if (heartbeat) void pingHealthcheck(heartbeat);
}

// An emoji reaction instead of a message, so guesses never spam the group
async function react(msg: IncomingMessage, emoji: string): Promise<void> {
  const { ref } = msg;
  if (!ref) {
    console.error(`Couldn't react ${emoji}: no message ID`);
    return;
  }
  try {
    await transport.react(ref, emoji);
    console.log(`Reacted ${emoji}`);
  } catch (err) {
    console.error(`Couldn't react ${emoji}:`, errorKind(err)); // nice to have only, but say why
  }
}

transport.onReady(() => {
  console.log("Bot is ready");
  if (!GROUP_ID) console.log("No GROUP_ID yet. Send any message in your test group to see its ID.");
  healthTimer ??= setInterval(() => {
    void checkHealth();
  }, 2 * 60_000); // "ready" can fire again on reconnect
  if (GROUP_ID && !schedulerStarted) {
    schedulerStarted = true;
    scheduler.start(); // catches up on anything missed while the bot was down
  }
});

// WhatsApp Web sometimes reloads its page under the bot. The bot stays "online" in pm2 but every
// send fails ("detached Frame"), so it's restarted instead: pm2 brings it back in about 30 seconds.
function restartIfBrowserGone(err: unknown): void {
  if (transport.isGone(err)) {
    console.error("WhatsApp Web is gone, restarting:", errorKind(err));
    void quit(1);
  }
}

const whatsappState = () => Promise.race([transport.getState(), wait(30_000).then(() => "NO ANSWER")]);

let schedulerStarted = false;
const scheduler = createScheduler({
  jobs: JOBS,
  send: post,
  onError: restartIfBrowserGone,
  isConnected: async () => {
    if (quitting) return false;
    try {
      return (await whatsappState()) === "CONNECTED";
    } catch (err) {
      restartIfBrowserGone(err);
      return false;
    }
  },
});

// Every 2 minutes, so a broken bot is caught before the next scheduled post
let unhealthyChecks = 0;
let healthTimer: NodeJS.Timeout | null = null;
async function checkHealth(): Promise<void> {
  try {
    const waState = await whatsappState();
    if (waState === "CONNECTED") {
      unhealthyChecks = 0;
      return;
    }
    unhealthyChecks += 1;
    console.error(`WhatsApp state is ${waState} (${unhealthyChecks} check(s) in a row)`);
    if (unhealthyChecks >= 3) void quit(1); // 3 in a row: not just a brief reconnect
  } catch (err) {
    restartIfBrowserGone(err);
  }
}

// Closes Chrome before exiting. Otherwise it can outlive the bot, still holding the
// WhatsApp session, and the next start fails with "Target closed" until it finally lets go.
let quitting = false;
async function quit(code: number): Promise<void> {
  if (quitting) return;
  quitting = true;
  const giveUp = wait(5_000).then(() => console.error("Chrome didn't close in time"));
  await Promise.race([
    transport.stop().catch(err => console.error("Couldn't close Chrome:", errorKind(err))),
    giveUp,
  ]);
  process.exit(code);
}

// pm2 sends SIGINT to stop or restart the bot
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`${signal}: shutting down`);
    void quit(0);
  });
}

// If WhatsApp logs the bot out, exit so pm2 restarts it and shows a fresh QR code
transport.onDisconnected(reason => {
  console.error("Disconnected from WhatsApp:", reason);
  void quit(1);
});

async function onMessage(msg: IncomingMessage): Promise<void> {
  if (!GROUP_ID) {
    // first run: show group IDs as messages arrive
    if (msg.chatId.endsWith("@g.us")) console.log(`Group ID: ${msg.chatId}  <- put this in .env as GROUP_ID`);
    return;
  }
  if (msg.fromMe || msg.chatId !== GROUP_ID) return; // ignore every other chat
  const senderId = msg.senderId ?? msg.chatId;
  const body = msg.body.trim();
  if (!body) return;

  // Anyone can use these
  const command = body.toLowerCase();
  if (command === "!leaderboard") return replyLikeAPerson(msg, core.leaderboard("season", senderId));
  if (command === "!week") return replyLikeAPerson(msg, core.leaderboard("week", senderId));
  if (command === "!me") return replyLikeAPerson(msg, core.myStats(senderId));
  if (command === "!streak") return replyLikeAPerson(msg, core.streak(senderId));
  if (command === "!schedule") return replyLikeAPerson(msg, core.schedule());
  if (command === "!today" || command === "!puzzle") return replyLikeAPerson(msg, core.todayPuzzle());
  if (command === "!words") return replyLikeAPerson(msg, core.words());
  if (command === "!commands") return replyLikeAPerson(msg, core.commands());
  if (command === "!help") return replyLikeAPerson(msg, core.help());

  if (ADMIN_ID && senderId === ADMIN_ID) {
    // test commands, only for you
    if (body === "!new") return post(await core.newPuzzle());
    if (body === "!grouphint") return post(await core.hint({ evenIfSolved: true }));
    if (body === "!reveal") return post(await core.reveal());
    if (body === "!review") return post(await core.newReview());
    if (body === "!closereview") return post(await core.closeReview());
    if (body === "!wordsearch") return post(await core.newWordSearch());
    if (body === "!closewordsearch") return post(await core.closeWordSearch());
    if (body === "!riddle") return post(await core.newRiddle());
    if (body === "!closeriddle") return post(await core.closeRiddle());
    if (body === "!emoji") return post(await core.newEmojiGame());
    if (body === "!closeemoji") return post(await core.closeEmojiGame());
  }

  // A Bible question: !ask, an @mention of the bot, or a reply to one of its answers (QA_ENABLED)
  const question = core.qaEnabled() ? await questionIn(msg, body) : null;
  if (question) {
    const answer = await core.ask(senderId, question.text, question.quoted);
    return answer ? replyLikeAPerson(msg, answer) : undefined; // null: already told about a limit
  }

  const name = (await msg.senderName()) || "Someone";
  const reply = await core.handleMessage(senderId, name, body, msg.sentAt, msg.id); // winner decided here
  if (!reply) return;
  if (reply.kind === "react") return react(msg, reply.emoji);

  // At most one late or "on the right track" message per minute, so a rush of answers isn't spammy.
  // Anyone inside that minute gets a 👏 (late) or 👍 (on track) now, and their reply is held and
  // posted with the others when the minute is up, so nobody goes unanswered if the reaction fails.
  if (reply.kind === "late" || reply.kind === "onTrack") {
    const waitMs = 60_000 - (Date.now() - lastLateReply);
    if (waitMs > 0) {
      heldReplies.push({ text: reply.text, mentions: reply.mentions });
      heldTimer ??= setTimeout(postHeldReplies, waitMs);
      return react(msg, reply.kind === "late" ? "👏" : "👍");
    }
    lastLateReply = Date.now();
  }
  const replying = replyLikeAPerson(msg, reply); // quotes the winning message; takes its place in line now
  if (reply.kind === "win") await react(msg, "🔥");
  await replying;
}

// The question in a message, or null when it isn't one. A reply to a puzzle or any other bot post is
// still a guess: only a reply to an answer (it carries ANSWER_MARK) continues the conversation.
// While a game is open, only !ask asks: an @mention or a reply is treated as a guess, so it's scored.
async function questionIn(msg: IncomingMessage, body: string) {
  const command = body.match(/^!ask(?:\s+|$)([\s\S]*)$/i);
  const quotedText = await msg.quotedFromMe().catch(() => undefined);
  const quoted = quotedText?.includes(core.ANSWER_MARK) ? quotedText : undefined;
  if (!command && ((!msg.mentionsMe && !quoted) || core.anyGameOpen())) return null;
  // "@233…" tags aren't part of the question
  const text = (command ? command[1]! : body).replace(/@\d+/g, " ").trim();
  return { text, quoted };
}

// Everyone held back by the one-a-minute rule, in one message
function postHeldReplies(): void {
  heldTimer = null;
  const replies = heldReplies;
  heldReplies = [];
  if (replies.length === 0) return;
  lastLateReply = Date.now();
  post({
    text: replies.map(r => r.text).join("\n\n"),
    mentions: [...new Set(replies.flatMap(r => r.mentions))],
  }).catch(err => console.error("Couldn't post held replies:", errorKind(err)));
}

// One bad message must never take the bot down
transport.onMessage(msg => {
  onMessage(msg).catch(err => {
    console.error("Error handling message:", errorKind(err));
    restartIfBrowserGone(err);
  });
});

transport.start().catch(err => {
  console.error("Couldn't start WhatsApp:", errorKind(err));
  void quit(1);
});
