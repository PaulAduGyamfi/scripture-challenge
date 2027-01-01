# Restore the game database from Litestream

Run as root in `/root/scripture-challenge`, outside game times if you can. Needs `litestream`,
`sqlite3` and `/etc/litestream.env` (see [litestream.service](litestream.service)).

**1. Download the latest copy to a new file.** The live database isn't touched.

```bash
(set -a; . /etc/litestream.env; litestream restore -config deploy/litestream.yml -o data/restored.db /root/scripture-challenge/data/scripture.db)
```

For an earlier moment (up to 7 days back), add `-timestamp 2026-03-04T21:00:00Z` (UTC) before `-o`. Older moments are less exact.

**2. Check it.** This must print `ok`. If it doesn't, stop here.

```bash
sqlite3 data/restored.db "PRAGMA integrity_check;"
```

**3. Swap it in.** This keeps the old database in `data/old-…/`. Its `-wal` and `-shm` files must move
with it: left beside a restored database, they can corrupt it.

```bash
(set -e; pm2 stop scripture-bot; systemctl stop litestream; old="data/old-$(date +%F-%H%M%S)"; mkdir "$old"; for f in data/scripture.db data/scripture.db-wal data/scripture.db-shm; do if [ -e "$f" ]; then mv "$f" "$old/"; fi; done; mv data/restored.db data/scripture.db; set -a; . /etc/litestream.env; litestream reset -config deploy/litestream.yml /root/scripture-challenge/data/scripture.db; systemctl start litestream; pm2 start scripture-bot)
```

Then check `!leaderboard` and `!me` in the group. `state.json` catches up at the bot's next save, so
don't switch to `STORAGE_BACKEND=json` before then.

No Litestream copy? Use a JSON backup instead: [restore-from-backup.md](../docs/runbooks/restore-from-backup.md).
