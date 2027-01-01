# Switching the bot to Baileys

How to move the live bot from whatsapp-web.js (`TRANSPORT=puppeteer`, the default) to Baileys
(`TRANSPORT=baileys`), and back. Background: [ADR 0008](../adr/0008-add-baileys-behind-a-switch.md).
Every step runs on a computer you control. Nothing here changes scores.

## 1. Check how players are stored

Scores are keyed by WhatsApp ID. Run this on the server. It prints only how many IDs end in each
suffix, never an ID:

```bash
sqlite3 data/scripture.db "SELECT substr(player_id, instr(player_id,'@')), count(*) FROM players GROUP BY 1"
```

- **`@lid`** (the live group: 24 of 24 on 2026-12-31): supported. In a group that addresses
  members by LID, the adapter keeps the LID, and when WhatsApp sends only a phone number it looks
  the LID up. If that fails, PM2 logs show
  `WhatsApp gave a sender without their LID, so they're scored under their number`, and that
  player's points go to a new record. Switch back and report it.
- **`@c.us`:** supported. Phone-number IDs are converted both ways.

## 2. Try it in a test group (optional)

Use a separate checkout, a spare WhatsApp number and a private test group, never the live bot's
folder or number. To test in the live group instead, skip to step 3 and do the checks there.

1. In that checkout's `.env`, set `TRANSPORT=baileys`, the test `GROUP_ID` and your `ADMIN_ID`.
2. Run `npm start` and scan the QR code under **Linked devices → Link a device**. The login is
   saved in `.baileys_auth/`. Expect one quick reconnect right after scanning; that's normal.
3. Check: `!help` gets a reply; `!new` posts a puzzle; a right answer gets a reply that quotes it
   and mentions the player; a wrong riddle guess gets 🤔; `!me` shows the right record.
4. Turn the network off for a minute and back on. The bot should reconnect by itself, without
   answering old messages.

## 3. Switch the live bot

Pick a quiet time, late at night, after the reveal and before the morning reminder.

1. `pm2 stop scripture-bot`.
2. Add `TRANSPORT=baileys` to the live `.env`.
3. Run `npm start` in the foreground and scan the QR code from the bot's phone. This adds a second
   linked device; the old whatsapp-web.js one can stay for now.
4. Wait for `Bot is ready`, then stop it with `Ctrl+C` and `pm2 restart scripture-bot`.
5. Check in the live group, from your player account:
   - `!me` shows your existing points and streak, not a fresh record. This is the LID check.
   - `!help` gets a reply that quotes your message.
   - The next game: a right answer adds to the player's existing record and mentions them, and
     `!leaderboard` shows no name twice. A wrong riddle or emoji guess gets 🤔.
6. Watch `pm2 logs scripture-bot` for the LID warning above, and the next scheduled post and its
   Healthchecks.io ping. Turn the server's network off for a minute once if you can: the bot should
   reconnect by itself without answering old messages.

If any check fails, go back (below) straight away. Points already given stay where they went.

## Going back

Remove `TRANSPORT` from `.env` (or set it to `puppeteer`) and `pm2 restart scripture-bot`. The
whatsapp-web.js login in `.wwebjs_auth/` is still there, so no QR scan is needed if you haven't
unlinked it. Keep this fallback for 2 weeks before whatsapp-web.js is removed.

## If WhatsApp logs the bot out

The bot exits and PM2 restarts it, but the saved login no longer works. Stop the bot, delete
`.baileys_auth/`, and link again as in step 3.
