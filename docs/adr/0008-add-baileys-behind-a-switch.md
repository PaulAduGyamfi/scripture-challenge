# 0008. Add Baileys as a second WhatsApp transport, behind a switch

- **Status:** Proposed
- **Date:** 2026-12-31
- **Related:** `src/transport/`, `src/bot.ts`; AGENTS.md I6, Never 1;
  [switching guide](../runbooks/switch-to-baileys.md)

## Context

whatsapp-web.js drives WhatsApp Web in a headless Chrome. Chrome needs hundreds of megabytes, and when
WhatsApp Web reloads its page every send fails ("detached Frame") until the bot restarts. Its dependency
chain also carries most of our npm audit findings ([security](../security.md)). Baileys speaks WhatsApp's
multi-device protocol over a WebSocket, with no browser. Bible Wrapped, the only other user of Chrome, has
been removed.

## Decision

- Add `@whiskeysockets/baileys`, pinned at an exact version, as `src/transport/baileys.ts`, a second
  `TransportAdapter`. `TRANSPORT=puppeteer|baileys` picks one. The default stays `puppeteer`.
- Load Baileys only when it's chosen. It's an ES module, and the default transport must start on a Node
  version that can't `require()` one.
- Handle only live messages (`notify`), never history synced after a reconnect, so old answers can't be
  scored again.
- Keep scores under the IDs whatsapp-web.js used. In a group that addresses members by LID, that's
  the `…@lid`: take it from the message, or look it up in Baileys' LID map when WhatsApp sends only a
  phone number. Elsewhere, phone numbers as `…@c.us`, converted to and from `…@s.whatsapp.net`.
- Handle messages one batch at a time, so a lookup can't reorder answers.
- Reconnect inside the adapter after a dropped connection. Hand only fatal closes (logged out, replaced,
  forbidden, device mismatch) to `bot.ts`, which exits for PM2 to restart, as before.
- Log nothing from Baileys: its own logs contain WhatsApp IDs (C5).
- Keep the login in `.baileys_auth/`, protected like `.wwebjs_auth/`.

## Consequences

- Two adapters to keep working until the switch is final. After 2 weeks on Baileys without a rollback,
  remove whatsapp-web.js in its own PR.
- Baileys is unofficial too, so the account risk is unchanged. It stays on the dedicated number.
- Baileys has no `getState`. The adapter reports `CONNECTED` while its socket is open, and the existing
  health check still restarts the bot after 3 failed checks.
- Reactions and quotes work only for the last 500 messages the bot has seen since it started.
- An npm `overrides` entry points Baileys' optional `better-sqlite3` peer at the version the bot already
  uses. Baileys' SQLite login store isn't used.
- If a LID lookup fails, that player's points go to a separate phone-number record. The adapter logs a
  warning (without the ID) so it's caught early. The live group's 24 players are all stored by LID.
