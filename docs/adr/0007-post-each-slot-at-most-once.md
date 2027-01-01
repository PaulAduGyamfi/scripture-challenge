# 0007. Post each scheduled slot at most once

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:** `src/scheduler.ts`, `src/jobs.ts`, `src/db.ts`; AGENTS.md I5

## Context

node-cron ran the schedule in memory, so a restart at 7:00 lost the Morning Drop. Catching up needs a record
of what already ran. WhatsApp can't tell us whether a failed or interrupted send arrived, so after a crash we
can risk a missed post or a double one, but can't rule out both.

## Decision

- Every 30 seconds, look for `SCHEDULE` entries that are due and have no row in `scheduled_jobs`. Each entry
  has a catch-up window (`CATCH_UP_MIN`, 2 hours at most).
- Claim the slot by inserting its row before doing anything. The primary key lets only one process win.
- **Before sending starts**, a failure (e.g. the sheet is down) frees the slot for the next tick.
  **After it starts**, the slot is never retried: we prefer a missed post to a double one.
- Nothing is claimed while WhatsApp is disconnected.
- With no rows at all, today's earlier slots are marked `skipped`, because the old version posted them.

## Consequences

- A crash or failed send loses that post. The missing Healthchecks.io ping reports it for the four games.
- If SQLite is unavailable, posts still go out on time but aren't caught up.
- After rolling back to a version without the scheduler, wait 2 hours after the last hint, reveal or wrap-up
  before deploying it again. The table won't know they were posted. The four games check the saved game.
- `SCHEDULE` entries can only use plain numbers and `*`. Anything else is an error.
- `node-cron` is no longer a dependency.
