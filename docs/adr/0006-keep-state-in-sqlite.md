# 0006. Keep state in SQLite

- **Status:** Accepted
- **Date:** 2026-12-25
- **Supersedes:** [0004](0004-keep-state-in-a-json-file.md)
- **Related:** `src/state.ts`, `src/db.ts`, `deploy/`; AGENTS.md I2 and I3

## Context

`state.json` was only copied off the server once a day, so losing the server could lose a day of scores.
SQLite in WAL mode can be replicated continuously by Litestream. PR #68 already mirrored every save to it.

## Decision

- SQLite (`data/scripture.db`) is the source of truth. `STORAGE_BACKEND=json` switches back to `state.json`.
- Each backend also writes the other's copy after its own save succeeds, so switching needs only a restart.
  A failed copy is logged (`json_mirror_failed` or `sqlite_mirror_failed`) and doesn't stop the game.
- If SQLite is empty but `state.json` exists, the bot refuses to start instead of starting a new game or
  importing by itself. The import is a deliberate `npm run db:migrate`.
- The Zod schema, the `inOrder` queue and the dated JSON backups stay as they were.

## Consequences

- Every save writes twice. That's fine at one group's size.
- Before switching backends, `npm run db:parity` shows whether the two copies match.
- Restoring a JSON backup needs `npm run db:migrate` after copying it over `state.json`.
- Litestream's copy isn't encrypted with our `age` key, unlike `scripts/offsite-backup.sh`. The bucket must be
  private. Keep both.
- `synchronous=NORMAL` means a power loss can lose the last few saves, but doesn't corrupt the database.
