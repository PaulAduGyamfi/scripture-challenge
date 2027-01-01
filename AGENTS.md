# AGENTS.md

Rules for any coding agent (and human) working in this repo. Numbered items are meant to be
cited in PRs, e.g. "keeps I2" or "see Never 1".

## 1. What this is

scripture-challenge is a live WhatsApp Bible game with real players: a bot posts a daily verse
as an acronym, plus a Bible Riddle, a Word Search and Emoji Bible, and keeps season and weekly
scores in `state.json`. A mistake can corrupt their scores or spam their group, so we work in
small, reversible steps.

## 2. Commands

| What | Command |
|---|---|
| Install | `PUPPETEER_SKIP_DOWNLOAD=true npm ci` (Chrome isn't needed for tests or builds) |
| Typecheck | `npm run typecheck` (src and test) |
| Test | `npm test` (offline: the AI, the sheet and WhatsApp are faked; no keys needed) |
| Build | `npm run build` (compiles to `dist/`) |
| Lint | `npm run lint` (oxlint; prints every error and warning) |
| Lint, as CI runs it | `npm run lint:ci` (fails on any error, or if warnings rise above the `--max-warnings` count; lower that count when you fix one) |
| Format | `npm run format` to rewrite, `npm run format:check` to check (Prettier; `src/`, `test/`, `scripts/`, `evals/`, `.claude/hooks/`) |
| Eval, offline | `npm run eval` (free: checks the answer verifier with a simulated model) |
| Eval, live | `npm run eval:golden` (calls Claude and costs money; needs `ANTHROPIC_API_KEY` in the environment) |
| Simulator | `npm run sim` (plays the game in the terminal; needs `ANTHROPIC_API_KEY` and `SHEET_CSV_URL`) |

`npm run sim` reads and writes `state.json` in the current folder, so only run it in a separate
copy of the project, never in the live server's folder.

## 3. Map

- `src/bot.ts`: wires WhatsApp to the game and the scheduler: command routing, admin gating, reply pacing, health check and restarts.
- `src/transport/types.ts`: `TransportAdapter`, everything `bot.ts` needs from WhatsApp.
- `src/transport/puppeteer.ts`: `TransportAdapter` through whatsapp-web.js and Chrome. The only file that runs that library.
- `src/transport/baileys.ts`: `TransportAdapter` through Baileys, with no browser (`TRANSPORT=baileys`). The only file that runs that library.
- `src/transport/index.ts`: picks the adapter from `TRANSPORT`, loading Baileys only when it's chosen.
- `src/core.ts`: the game flow: new puzzles, `handleMessage`, hints, reveals, the three extra games, and the `inOrder` queue. Re-exports everything `bot.ts` uses.
- `src/decide.ts`: which game a message answers, and whether to ask the AI first (called only inside `inOrder`; `core.ts` asks the AI outside it).
- `src/answers.ts`: what a correct answer does: points, streaks, badges and the reply (called only by `decide.ts`).
- `src/wordsearch.ts`: the 2 PM Word Search: what a find does (points, the one-word-per-message rule, the last-word bonus) and the posts that open and close it (`findWord` called only by `decide.ts`).
- `src/qa.ts`: `!ask` Bible questions (`QA_ENABLED`): checks the AI's draft, quotes every verse from the bundled BSB itself, one retry, then a fallback. Writes nothing to `state.json`.
- `src/qa-limits.ts`: the `QA_ENABLED` switch, 5 questions an hour each, and `MAX_DAILY_QA_CALLS`, counted in memory.
- `src/bsb.ts`: loads the bundled Berean Standard Bible (`assets/bible/bsb.json.gz`, public domain, built by `scripts/build-bsb.ts`) for `!ask`.
- `src/replies.ts`: the read-only replies: `!today`, leaderboards, `!me`, `!streak`, `!schedule`, `!help`, reminders.
- `src/players.ts`: player records, season and week resets, rankings.
- `src/format.ts`: shared message helpers (`Post`, `Reply`, `replyTo`, tags, times, references).
- `src/schedule.ts`: the schedule (`SCHEDULE`), how late each post may go out (`CATCH_UP_MIN`) and `timeOf`.
- `src/scheduler.ts`: runs due posts every 30 seconds, at most once each, using the `scheduled_jobs` table (ADR 0007).
- `src/jobs.ts`: what each schedule entry does.
- `src/domain/`: pure rules, no I/O: `matching.ts` (book names, references, acronyms, decoded words, story answers), `riddle-matching.ts` (riddle answers), `answer-forms.ts` (the same riddle answer written another way), `words.ts` (synonyms, meaningful words), `describes.ts` (riddle answers described in other words), `scoring.ts` (points), `streaks.ts` (streaks, badges), `calendar.ts` (day and week keys), `hint-check.ts` (whether an AI hint gives the verse away), `chatter.ts` (everyday chat that never needs the AI), `due.ts` (when a schedule entry is due), `review.ts` (which old verses can come back), `wordsearch.ts` (building the Word Search grid, and which hidden word a message finds), `bible.ts` (checking `!ask` references and quoting verses), `qa-check.ts` (the prose rules and spoiler guard for `!ask` answers).
- `src/game.ts`: re-exports `src/domain/matching.ts` for older imports.
- `src/ai.ts`: every Claude call and prompt: reading messy guesses, hints, cheers, emoji clues, the Riddle and Emoji judges, `!ask` answers, the `AI_JUDGING` switch.
- `src/ai-limits.ts`: the daily cap on AI calls (`MAX_DAILY_AI_CALLS`), counted in memory.
- `src/sheet.ts`: downloading and validating the Google Sheet tabs (verses, Stories, Riddles, WordSearch), with the last good copy as fallback.
- `src/state.ts`: the `state.json` schema (Zod), loading, atomic saving, and daily backups.
- `src/bible.ts`: which verses a sheet `Reference` means, and what the KJV says there (`assets/kjv.json`). Never sent to the AI.
- `src/config.ts`: reading settings from `.env`.
- `src/types.ts`: the Bible book list and shared types.
- `src/sim.ts`: the terminal simulator.

## 4. Invariants

These must never be broken. A PR that has to break one says so in its description and why.

1. **I1.** AI output never awards points or changes state without a deterministic check in non-AI code.
2. **I2.** Every `state.json` read-modify-write goes through the `inOrder` queue in `src/core.ts`.
3. **I3.** `state.json` schema changes must be backward compatible (new fields get Zod defaults), so a rollback can still load the file.
4. **I4.** Player text (messages, names) and sheet content are untrusted: never put them in a system prompt, always in the user turn, delimited.
5. **I5.** Points values and the schedule are product decisions; change them only when the task says so.
6. **I6.** No new runtime dependency without a one-paragraph justification in the PR.

**Known violations, to be fixed** (remove each line when a PR fixes it):

- I4: undelimited sheet text in the user turn (`makeHint` sends the raw verse, `makeEmoji` the raw story).

## 5. Working rules

1. Plan first. Read the files involved, then reply with: the files you will change, the tests you will add or update, the risks, and how to roll back. Wait for my approval before editing anything.
2. Keep the diff small and focused on the task. Don't change what players see unless the task explicitly says so.
3. I handle git. Don't create branches, commit or push.
4. When finished, run every check that exists (npm run typecheck, npm test, npm run build, plus lint and format once they're configured) and paste the results.
5. List the files you changed and draft the pull request description: what changed, why, how it was verified, behaviour change yes/no, rollback.
6. If something is unclear or a decision is mine to make, stop and ask instead of guessing.
7. Follow [docs/code-standards.md](docs/code-standards.md): files ≤400 lines (500 ceiling), a pure `src/domain/`, one-way imports, behaviour-preserving refactors.

## 6. Testing

1. Every behaviour change needs a test in `test/` that fails without the change.
2. Any change to `src/ai.ts` or to a prompt needs a live eval run (`npm run eval:golden`) with the results in the PR. Raise `PROMPT_VERSION` when a prompt changes.

## 7. Never

1. Never read .env, state.json, data/, backups/, .wwebjs_auth/ or .baileys_auth/ (`.env.example` is fine). Never deploy or ssh. Never run `npm audit fix --force`.

## 8. Review checklist

Every PR review, by a human or by the AI reviewer (`.github/workflows/claude-review.yml`), checks
these. Cite them by number, e.g. "C2: the new hint isn't checked before it's posted".

1. **C1. Invariants.** The PR names every invariant it touches (I1–I6), and keeps them, or says why not.
2. **C2. AI output.** No new path where AI output changes state, awards points or reaches players without a
   deterministic check in non-AI code (I1, ADR 0002). Look at every new use of a function from `src/ai.ts`.
3. **C3. `state.json` compatibility.** Any schema change in `src/state.ts` gives new fields Zod defaults,
   so today's file and older backups still load (I3). There's a test that loads a file without the new field.
4. **C4. Tests.** Every behaviour change has a test in `test/` that fails without it (Testing 1).
5. **C5. Logs.** No player message text and no phone-number IDs (`…@c.us`, `…@lid`, or message IDs, which
   contain them) are logged.
6. **C6. Dependencies.** Any new dependency is justified in the PR. A runtime one needs a paragraph (I6).

**Approved C5 exception for Phase 0.** When an AI judge or reference parser runs, the message summary
may include the first 120 characters with digits and WhatsApp IDs masked.
