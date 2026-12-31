# Scripture Challenge 📖

A WhatsApp Bible game for one church group. Each morning, the bot posts the first
letter of every word in a verse. Players race to give the reference, decode the
words, or do both for the most points.

<p align="center">
  <img src="docs/images/scripture-challenge-preview.jpg" width="480"
       alt="Three phone screens of the Scripture Challenge bot in a WhatsApp group: the morning letter puzzle, a winning reply with its points and badge, and the weekly leaderboard.">
</p>

> 📜 **TLIMS; ISNW**
>
> **Winning reply** · Psalm 23:1 — The LORD is my shepherd; I shall not want.

[Why it exists](#why-it-exists) · [Architecture](#architecture) · [How to play](#how-to-play) ·
[Commands](#commands) · [Setup](#setup) · [Monitoring](#monitoring) ·
[Updating](#updating) · [Backups](#backups) · [Development](#development) ·
[Troubleshooting](#troubleshooting)

## Why it exists

Each Sunday the church chooses a verse for the congregation to memorize, about
52 a year. A church leader turned them into a game in the group chat. He posted
that week's verse as a letter puzzle, gave hints until someone decoded it and
congratulated the winner. Every round needed him to post, hint and check by
hand, and after a while the game stopped.

Scripture Challenge does that daily work. It builds each puzzle from the
church's verse list, posts it on schedule, reads the replies, gives hints and
keeps score. It also adds streaks, badges, a leaderboard and three more daily
games.

The bot has run in a church group since October 2026. An early snapshot of the
group showed 44 people had posted, with 6–18 participants on a typical day and
about 40 player messages per game day (112 on the busiest day).

## Architecture

One Node.js process on one server, managed by PM2. Real people's scores are at stake, so the
design follows one rule: **Claude can suggest, but only deterministic code decides**
([ADR 0002](docs/adr/0002-ai-proposes-deterministic-code-decides.md)).

### Message pipeline

```mermaid
flowchart LR
  M["Player message"] --> C{"Command?"}
  C -->|yes| R["Read-only reply"]
  C -->|no| D{"Direct match?<br/>reference, decoded words,<br/>sheet answers"}
  D -->|yes| Q["inOrder queue<br/>score and save"]
  D -->|no| F{"Everyday chat?"}
  F -->|yes| X["Ignored, no AI call"]
  F -->|no| A["Claude, outside the queue<br/>player text fenced"]
  A --> V{"Deterministic check<br/>against the verse, sheet<br/>evidence or Bible passage"}
  V -->|verified| Q
  V -->|not verified| X
```

- **Deterministic first.** Book names, references, acronyms and listed answers are matched in
  pure code ([src/domain/](src/domain/)). Exact answers never reach the AI.
- **Chatter filter.** During a riddle or emoji game, three kinds of message skip the AI
  judges ([chatter.ts](src/domain/chatter.ts)): one made entirely of everyday chat ("good
  morning", "amen", "lol"), one with no letters (emoji only) and one over 140 characters.
  A short message with any word outside the chat list still reaches the judges, so
  "amen! the man who built the ark" is judged. Exact answers are matched before the filter
  runs, so it never blocks those. From December 22 to 30, the
  judges made 132 calls for $0.069 in total. Up to 114 more messages in the game windows
  stopped before the AI, saving up to about $0.06. That's an upper bound: the logs count
  chatter together with other ignored messages. From December 31, chatter is logged
  separately, so later periods can be measured exactly.
- **Fenced prompts.** Player messages and display names go to Claude in the user turn,
  wrapped in `<player_message>` tags, with any such tags the player typed removed. The
  system prompt tells Claude to treat that text as data. Sheet text in hints and emoji clues
  isn't fenced yet ([AGENTS.md](AGENTS.md), known I4 violation).
- **Verified output.** An AI verdict alone can't award points. A riddle or emoji win needs the
  AI's proposed answer and the player's own words to match approved sheet evidence. AI hints
  are checked for the book name, digits and verse words before posting, with one retry and
  then a safe fallback ([hint-check.ts](src/domain/hint-check.ts)).
- **Non-blocking queue.** Every read-modify-write of the game runs through one `inOrder` queue
  in [core.ts](src/core.ts). AI calls and sheet downloads happen outside it, so a slow API
  call doesn't hold up other players' scoring or scheduled posts.
- **Spend ceiling.** `MAX_DAILY_AI_CALLS` caps AI calls per day. Past the cap, exact answers
  still win.

### State and scheduling

- **SQLite in WAL mode** (`data/scripture.db`) is the source of truth. The database won't
  open without WAL ([db.ts](src/db.ts), [ADR 0006](docs/adr/0006-keep-state-in-sqlite.md)).
- **Litestream** streams the database to off-site storage, with an hourly heartbeat check
  ([deploy/](deploy/)). Dated JSON backups and an encrypted off-site copy are also kept.
- **JSON rollback.** Each save also writes `state.json`. `STORAGE_BACKEND=json` switches back
  after `npm run db:parity` confirms both copies match.
- **DB-backed scheduler.** A `scheduled_jobs` table records each post. Every slot goes out at
  most once, and a post missed during a restart is sent late when the bot comes back
  ([ADR 0007](docs/adr/0007-post-each-slot-at-most-once.md)).

The move from JSON to SQLite was done in stages. SQLite first ran as a mirror of every JSON
save, with a parity check (PR #68). Then it became the source of truth, with JSON kept as
the rollback (PR #70). Before cutover, `db:parity` printed `PARITY_OK` against the
live data, so every score, streak and badge carried over.

### Evals

| Command | What it checks | Cost | When |
| --- | --- | --- | --- |
| `npm test` | 3,000+ tests, including the I1 safety evals (no AI output awards points unchecked) | Free | Every CI run |
| `npm run eval` | The answer verifier on 579 labeled riddle and emoji guesses, with a simulated model that claims every guess is right | Free | Locally, any time |
| `npm run eval:golden` | The live prompts on 119 made-up cases: 99 guesses and 20 hint leak checks. Fails below 98% | About $0.05 | Required for every prompt change; results go in the PR |

### Before vs. after production hardening

"Before" is the [Phase 0 baseline audit](docs/migration/00-baseline-audit.md).

| Area | Before | After |
| --- | --- | --- |
| Golden eval (live Claude) | 93.6% with 1 hint leak, old prompts, first 98 cases | 100%, 0 hint leaks, 0 false wins, in two runs at prompt v2.1 (PR #81) |
| Wide live eval, 579 guesses | Not measured | 100%, 0 false wins, $0.19 (PR #81) |
| AI awarding points | A `correct` verdict paid out directly, so prompt injection could win | 0 false wins in 342 non-winning cases, even when the simulated model says every guess is right |
| AI judge calls in game windows | Every message with 3+ letters called a judge | Up to 114 skipped by deterministic filters vs 132 made, Dec 22–30: up to ~$0.06 saved |
| AI hints | Posted unchecked | Checked for book, digits and verse words, with a fallback |
| Slow AI calls | Inside the state queue; one slow message could stall scoring and scheduled jobs for about 45 s | Outside the queue |
| Storage | One JSON file | SQLite WAL with Litestream replication and a JSON rollback |
| JSON → SQLite migration | — | Staged mirror then cutover; `PARITY_OK` on live data, no scores or streaks lost |
| Scheduled posts | In-memory cron; a restart during a post's minute skipped it silently | Each post recorded in SQLite and sent at most once, late if a restart delayed it |
| Tests | 214 in 5 files | 3,040 in 84 files, 87% line coverage (December 31, 2026) |

More detail: [architecture](docs/architecture.md), [ADRs](docs/adr/),
[security](docs/security.md).

## How to play

Reply in the group. For example, `John 3:16`, `jn 3 16` and the decoded words
can all count. The bot allows some typos and can ask Claude to interpret a
reference written in words. The game checks the result against the verse.

### Schedule

All times use the church's time zone (`TZ_NAME`). The bot sends a reminder
ten minutes before each scheduled game when applicable.

| Local time | What happens |
| --- | --- |
| 7:00 AM | Morning Scripture opens. The first correct reply wins. |
| 10:00 AM–noon | Bible Riddle asks players to identify a person, place or answer from a clue. |
| Noon | If the morning puzzle is unsolved, the first extra hint ends the speed bonus. |
| 2:00–5:00 PM | Word Search hides words about a passage or story in a letter grid. |
| 6:00 PM | If the morning puzzle is still unsolved, the bot names the book. |
| 7:00–8:00 PM | Emoji Bible asks players to name the story behind the emoji. |
| 9:00 PM | The bot reveals the morning answer if nobody solved it. |
| Sunday, 8:05 PM | Weekly standings |
| December 31, 8:00 PM | Season finale |

Bible Riddle, Word Search and Emoji Bible each need an optional sheet tab.
The Word Search tab has the columns `Theme`, `Reference` (optional) and `Words`
(4–10 comma-separated words of 3–10 letters; spaces are removed, so "Holy Spirit"
becomes HOLYSPIRIT). The Midday Review is no longer scheduled; an admin can still
run one with `!review`.

### Scoring

| First correct answer | Morning Scripture | Midday Review (admin only) |
| --- | ---: | ---: |
| Reference and decoded words | 10 | 7 |
| Reference only | 6 | 4 |
| Decoded words only | 3 | 2 |

- **Speed bonus** — The morning winner earns an extra 5 points within 30 minutes,
  3 within 2 hours or 1 within 4 hours. Only the best applicable bonus counts.
  An extra hint ends eligibility. A hint included in the original post doesn't.
- **Partial credit** — Before anyone wins, earn 1 point once per morning puzzle
  by giving at least half the clue from the start (minimum four words) or quoting
  five consecutive words from the verse. The puzzle stays open.
- **Late solves** — The next three different morning solvers earn 1 point each.
  Later correct solves still count toward streaks.
- **Word Search** — Each hidden word earns 2 points for the first person to send
  it, and whoever finds the last word gets 2 more. Only one new word counts per
  message: if a message lists several, the first unfound one counts and the
  player is told the rest didn't. A message counts only if every word in it is a
  hidden word or filler like "found" or "it's", so chat that mentions a word
  doesn't. No AI is involved.
- **Bible Riddle and Emoji Bible** — The first correct answer earns 5 and 4 points,
  respectively. Direct matches win immediately. For descriptions, the bot checks
  the proposed identity and the original guess against [approved sheet evidence](docs/runbooks/monitoring.md#descriptive-answers).
  An AI judgment alone cannot award points or close either game.
- **Streaks and badges** — Solve the morning puzzle on consecutive days to build
  a streak. Check `!me` for badges. Weeks start on Monday and seasons follow the calendar year.

## Commands

| Send in the group | What you get |
| --- | --- |
| `!today` or `!puzzle` | Today's puzzle, hints and result |
| `!words` | Today's Word Search grid and the words found so far |
| `!schedule` | Game times |
| `!leaderboard` or `!week` | Season or weekly standings |
| `!me` or `!streak` | Your stats and badges or your current streak |
| `!help` or `!commands` | Rules and commands or just the command list |

**Admin commands change the live game.** Only the configured `ADMIN_ID` can
run them. Use the [simulator](#trying-it-without-whatsapp) for practice.

| Game | Admin commands |
| --- | --- |
| Morning Scripture | `!new`, `!grouphint`, `!reveal` |
| Bible Riddle | `!riddle`, `!closeriddle` |
| Word Search | `!wordsearch`, `!closewordsearch` |
| Midday Review | `!review`, `!closereview` |
| Emoji Bible | `!emoji`, `!closeemoji` |

## Setup

You'll need Node.js 22 or newer, an always-on computer that can run Chrome,
a Google Sheet, a [Claude API key](https://console.anthropic.com/) and a
dedicated WhatsApp number in the group.

> [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) is an
> unofficial client. The account could be restricted. Use a spare number for
> the bot and play from a different account.

### 1. Prepare the Google Sheet

Use the headers below exactly. Publish each game tab separately through
**File → Share → Publish to web**. Select the tab, choose CSV and copy its
published URL. Keep private information out of published tabs.

#### Morning verses

| Book | Chapter | VerseStart | VerseEnd | Clue | Text | Acronym | Hint | Translation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Psalms | 23 | 1 | | The LORD is my shepherd; I shall not want. | | | | KJV |
| John | 3 | 16 | | For God so loved the world | For God so loved the world, that he gave his only begotten Son... | | | KJV |

- **Required** — `Book` accepts common abbreviations. Use positive integers for
  `Chapter` and `VerseStart`. Put the words players should decode in `Clue`.
- **Ranges and text** — Fill in `VerseEnd` for a range. Put the full passage in
  `Text` if the clue is an excerpt. Otherwise the bot uses the clue as the text.
- **Presentation** — A clue ending in a period, exclamation mark or question mark
  produces a complete acronym. Other clues get a trailing ellipsis. Use `Acronym`
  to override it, `Hint` for an opening hint and `Translation` for the version.

#### Stories and Riddles (optional)

**Stories** supplies Emoji Bible. Provide `Story` and `Answers`. If `Emoji`
is blank, Claude generates the clue.

| Story | Answers | Reference | Emoji |
| --- | --- | --- | --- |
| Jonah and the big fish | jonah | Jonah 1–2 | |
| David and Goliath | goliath, david and goliath | 1 Samuel 17 | 🧒🪨🗡️🗿 |

**Riddles** supplies Bible Riddle. Provide `Riddle` and `Answers`. The first
listed answer is the one the bot reveals.

| Riddle | Answers | Reference |
| --- | --- | --- |
| I built a boat on dry land and waited for rain. Who am I? | noah, the man who built the ark | Genesis 6–9 |
| My strength was in my hair. Who am I? | samson | Judges 16 |

For both tabs, separate accepted alternatives with commas in one `Answers` cell.
The matcher tolerates some spelling variations. Include descriptions you want
to accept, as in the Noah example. `Reference` is optional, but with it more descriptions
can win. Give the verses of the story if its chapter has others, such as `Luke 15:11-32`.

### 2. Install the bot

```bash
git clone https://github.com/PaulAduGyamfi/scripture-challenge.git
cd scripture-challenge
npm ci
npm run build
cp .env.example .env
```

Copy the example only on a fresh installation. Keep the configuration, session
files, logs and backups private. If Chrome lacks system libraries on Linux,
see [Troubleshooting](#troubleshooting).

### 3. Configure the game

Edit the new `.env` using [the settings example](.env.example) as a reference.

| Setting | Value |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API key |
| `SHEET_CSV_URL` | Published morning verses CSV |
| `STORIES_CSV_URL`, `RIDDLES_CSV_URL`, `WORDSEARCH_CSV_URL` | Separate published CSV links. Leave any blank to disable that game. |
| `TZ_NAME` | Church time zone, such as `America/New_York` (default) or `Africa/Accra` |
| `GROUP_ID` | Leave blank for the first login. Set it in step 4. |
| `ADMIN_ID` | Optional exact WhatsApp sender ID for the admin. Leave blank to disable admin commands. |
| `AI_JUDGING` | Defaults to `on`. Set to `off` to disable the two free-text judges. |
| `MAX_DAILY_AI_CALLS` | Most AI calls per day, default `1000`. Past it, exact answers still win, but messy references and descriptions are ignored until the next day. Hints and emoji clues still go out. A restart resets the count. |
| `TRANSPORT` | WhatsApp library: `puppeteer` (default, WhatsApp Web in Chrome) or `baileys` (no browser). See the [switching guide](docs/runbooks/switch-to-baileys.md) before changing it. |

Claude can receive guesses for interpretation, player display names for cheers
and sheet content for hints and emoji. Disabling the two judges leaves these
other features enabled. API usage can incur charges.

### 4. Link WhatsApp and select the group

1. Run `npm start`. On the bot's phone, open **Linked devices → Link a device**
   and scan the terminal QR code. The session is saved in `.wwebjs_auth/`
   (`.baileys_auth/` with `TRANSPORT=baileys`).
2. Wait for `Bot is ready`. With `GROUP_ID` blank, send a message to the intended
   group and identify its `Group ID` in the terminal.
3. Stop the foreground process with `Ctrl+C`. Set `GROUP_ID` to the complete ID,
   including `@g.us`. The bot does not print individual sender IDs.
4. Run `npm start` again. Send `!help` from a different account in that group.
   Once the bot replies, stop the foreground process before starting PM2.

### 5. Keep one instance running

Run these commands from the project directory. Starting two copies risks
duplicate posts and conflicting score updates.

```bash
npm install -g pm2
pm2 start dist/bot.js --name scripture-bot --kill-timeout 8000 --time
pm2 save
pm2 startup
```

Follow the startup command PM2 prints to enable restart after a reboot.
The eight-second shutdown window gives Chrome time to close. Restart the bot
between games after changing its runtime settings.

## Monitoring

**Hosted dashboard.** Open [Better Stack](https://telemetry.betterstack.com/),
choose the Scripture Challenge source in **Live tail** for recent events, or open
**Dashboards** for activity, AI usage, latency and rejected AI approvals.
The [monitoring guide](docs/runbooks/monitoring.md) includes chart queries,
alerts and a verification checklist.

| Optional setting | Purpose |
| --- | --- |
| `BETTER_STACK_SOURCE_TOKEN` | Private token for the log source |
| `BETTER_STACK_INGESTING_HOST` | Bare ingesting hostname, without `https://`. Forwarding requires both source settings. |
| `HEALTHCHECK_MORNING_URL` | Private ping URL for the scheduled 7 AM puzzle |
| `HEALTHCHECK_RIDDLE_URL` | Private ping URL for the scheduled 10 AM Bible Riddle |
| `HEALTHCHECK_WORDSEARCH_URL` | Private ping URL for the scheduled 2 PM Word Search |
| `HEALTHCHECK_EMOJI_URL` | Private ping URL for the scheduled 7 PM Emoji Bible |
| `HEALTHCHECK_LITESTREAM_URL` | Private ping URL for the hourly backup check. Goes in `/etc/litestream.env`, not `.env`. See the [setup steps](docs/runbooks/monitoring.md#litestream-backup). |

**Missed posts.** [Healthchecks.io](https://healthchecks.io/docs/) monitors the four
scheduled games independently of Better Stack log forwarding. Only successful
scheduled sends trigger pings. Manual posts and skipped reviews send none.

**Local logs.** Run `pm2 logs scripture-bot --lines 100` to see recent events
and follow new ones. Press `Ctrl+C` to stop watching. Local summaries include a
short sender hash and may include up to 120 characters of an AI-processed guess
with digits and WhatsApp IDs masked. The hosted feed excludes both fields.
Keep raw PM2 logs private.

Count **`ai_request`** events for estimated spending. Adding `ai_function`
usage would count the same tokens twice. Uploads can drop during outages or
restarts, so check the provider's billing console for actual charges.

## Updating

Merging to `main` runs checks. A production release requires a separate workflow
run and approval. Pick a quiet time between scheduled posts. A post missed
during a restart goes out when the bot is back, up to 2 hours late (less for
some), but one interrupted while sending is not sent again.

1. Open [Actions → Tests and deploy](https://github.com/PaulAduGyamfi/scripture-challenge/actions/workflows/test.yml).
2. Choose **Run workflow**, select `main` and start the run.
3. After the checks pass, choose **Review deployments**, select `production`
   and click **Approve and deploy**.
4. Confirm the deployed commit in the job output. Look for `Bot is ready` in
   PM2 and check `!today` from a player account.

The [deploy script](scripts/deploy.sh) pulls the latest code, installs packages,
builds and restarts PM2. It reports missing settings without adding their values.
For a self-managed server, `npm run deploy` runs the same script locally on
that server. See the [deployment workflow](docs/development-workflow.md) and
[production approval policy](docs/adr/0003-production-deploys-require-approval.md).

## Backups

The bot saves scores and game progress in SQLite (`data/scripture.db`) and keeps
a copy in `state.json`. At 6:55 AM it saves a dated JSON copy to `backups/` and
keeps the newest 30. Run `npm run db:export` to save one now; it replaces any
copy already made that day.

To go back to the JSON file, run `npm run db:parity`. If it prints `PARITY_OK`,
set `STORAGE_BACKEND=json` in `.env` and restart the bot. Unset it to return to
SQLite, after the same check.

**Restoring a local copy replaces all progress since that backup.** Stop the
bot first with `pm2 stop scripture-bot`. Preserve the current file separately,
select a known-good dated backup and copy it to `state.json` in the project
directory. Run `npm run db:migrate` to load it into SQLite; without this step the
restore has no effect. Start the bot with `pm2 restart scripture-bot`. Verify `!today`,
`!leaderboard` and a known player's `!me` before resuming play.

Local copies share the server's failure risk. Follow the
[encrypted off-site backup and recovery guide](docs/runbooks/restore-from-backup.md)
to set up a separate copy or recover after server loss. For continuous
replication, set up [Litestream](deploy/litestream.service) and see
[how to restore from it](deploy/RESTORE.md).

## Trying it without WhatsApp

Use a **separate checkout**. The simulator writes game state in its working
directory and can call the real Claude API. Use test settings and leave
production monitoring credentials out of this copy.

After installing dependencies and setting `ANTHROPIC_API_KEY` and
`SHEET_CSV_URL`, run `npm run sim`. Enter one line at a time.

```text
/new
/today
/wait 45
Ama: John 3:16
/board
/me Ama
```

The puzzle is random. Substitute the actual answer to test a win. Try
`/riddle` and `/emoji` with the optional sheets. The simulator skips WhatsApp
and scheduled heartbeat delivery. Press `Ctrl+C` to exit.

## Development

For an offline test checkout, skip the Chrome download during installation.
Tests use fake AI, sheet and messaging services and need no API keys.

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm run typecheck
npm test
npm run build
npm run lint
npm run lint:ci
npm run format:check
```

Run `npm test -- test/i1.eval.test.ts` for the scoring safety evaluations.
`npm run dev` starts the actual WhatsApp bot from TypeScript.

**Drafting eval cases.** On the server, `npm run eval:extract -- --backups backups`
turns the last 5 days of AI-checked messages in the PM2 logs into
`evals/candidates.jsonl`. Fill in each `expected` by hand. `--backups` adds the
puzzle each player was answering, `--days 3` changes the period, `--ignored 50`
caps the sample of ordinary chat, and log files can be listed at the end. The logs
mask digits, so restore them in rows marked `digits_masked`. Contact details are
removed, but names typed in a message are not: keep the file private and check
it before sharing. Git ignores it.

**Scoring them.** Set `expected` to `win`, `wrong` or `not_a_guess` for riddle and
emoji rows, and to the reference the player meant (`John 3:16`) or `not_a_guess`
for verse rows. `npm run eval:private` checks the labels. Adding `-- --live` scores
them against the current prompts and matching rules: it sends the messages and
clues to Anthropic using the bot's key, so pick a quiet time. It prints row IDs,
never messages, and fails on any false win or API error. Rows keep the puzzle's
evidence from that day, so add new evidence to the row as well as the sheet.

| Area | Files |
| --- | --- |
| WhatsApp, commands and schedule | [bot.ts](src/bot.ts), [transport/](src/transport/), [schedule.ts](src/schedule.ts), [scheduler.ts](src/scheduler.ts), [jobs.ts](src/jobs.ts) |
| Game flow, scoring and replies | [core.ts](src/core.ts), [decide.ts](src/decide.ts), [answers.ts](src/answers.ts), [replies.ts](src/replies.ts) |
| Matching, points, streaks and badges | [Domain rules](src/domain/) |
| Claude prompts and sheet data | [ai.ts](src/ai.ts), [sheet.ts](src/sheet.ts) |
| Scores and backups | [state.ts](src/state.ts) |
| Logs, forwarding and heartbeats | [logger.ts](src/logger.ts), [monitoring.ts](src/monitoring.ts), [healthcheck.ts](src/healthcheck.ts) |
| Terminal simulator | [sim.ts](src/sim.ts) |

See [architecture](docs/architecture.md), [code standards](docs/code-standards.md),
[security](docs/security.md) and [contributor instructions](AGENTS.md).

## Troubleshooting

| Symptom | First checks |
| --- | --- |
| No reply to `!help` | Check `pm2 list`, the group ID and whether you're sending from the bot's own account. |
| Chrome fails to start on Linux | Check missing system libraries. On supported systems, run `npx puppeteer browsers install chrome --install-deps`. |
| WhatsApp logs out | Stop the managed instance before linking again. Check PM2 logs for a new QR code. |
| A verse never appears | Check the published CSV headers and look for skipped rows in PM2 logs. |
| An AI event reports `HTTP 401` | Verify the Claude key in the runtime environment and restart after correcting it. |
| No hosted events | Check both source settings and look in Live tail after a regular guess. Commands such as `!today` bypass guess logging. |
| Missed review heartbeat | Check whether an eligible review was posted before investigating delivery. |
| A score file fails validation | Stop the bot, preserve the file and follow [Backups](#backups). |
| Old behaviour after a merge | Check the approved deployment run and the deployed commit. |

## License

[MIT](LICENSE). You may use, modify and share the bot for your church.
