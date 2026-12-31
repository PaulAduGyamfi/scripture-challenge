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

- **Only `@c.us`:** go ahead. The adapter converts phone-number IDs both ways.
- **Any `@lid`:** stop. Baileys may report some of those players by phone number, which would start
  them a new record. Ask for an ID lookup to be added before switching.

## 2. Try it in a test group (a few days)

Use a separate checkout, a spare WhatsApp number and a private test group, never the live bot's
folder or number.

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
4. Wait for `Bot is ready`, send `!today` and `!me` from a player account, then stop it with
   `Ctrl+C` and `pm2 restart scripture-bot`.
5. Watch the next scheduled post and its Healthchecks.io ping.

## Going back

Remove `TRANSPORT` from `.env` (or set it to `puppeteer`) and `pm2 restart scripture-bot`. The
whatsapp-web.js login in `.wwebjs_auth/` is still there, so no QR scan is needed if you haven't
unlinked it. Keep this fallback for 2 weeks before whatsapp-web.js is removed.

## If WhatsApp logs the bot out

The bot exits and PM2 restarts it, but the saved login no longer works. Stop the bot, delete
`.baileys_auth/`, and link again as in step 3.
