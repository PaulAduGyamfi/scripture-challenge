#!/usr/bin/env bash
# Proves the Litestream backup works: restores it to a private temporary folder, compares it with the
# live database, then pings Healthchecks.io (or its /fail address). Run hourly by cron on the server.
# Needs HEALTHCHECK_LITESTREAM_URL in /etc/litestream.env. Setup: docs/runbooks/monitoring.md
# Only reads the live database, and never prints scores, player IDs, keys or the ping URL.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
DB="$PWD/data/scripture.db"
ENV_FILE="${LITESTREAM_ENV_FILE:-/etc/litestream.env}"

fail() { echo "!! $(date '+%F %T') $*" >&2; exit 1; }
ping() { curl -fsS -m 10 --retry 3 -o /dev/null "$1" 2>/dev/null; }

[ -r "$ENV_FILE" ] || fail "Can't read $ENV_FILE"
set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a
url="${HEALTHCHECK_LITESTREAM_URL:-}"
[ -n "$url" ] || fail "HEALTHCHECK_LITESTREAM_URL is not set in $ENV_FILE"

# However the script ends, remove the copy, and report any failure
tmp=""
finish() {
  code=$?
  [ -z "$tmp" ] || rm -rf "$tmp"
  [ "$code" -eq 0 ] || ping "$url/fail" || true
}
trap finish EXIT
tmp="$(mktemp -d)"

# One hash of the whole saved game, so nothing readable is kept or printed
fingerprint() {
  sqlite3 -readonly -cmd ".timeout 5000" "$1" \
    "SELECT data FROM game_state; SELECT player_id, data FROM players ORDER BY rowid;" | sha256sum
}

# Without this, a stopped Litestream would go unnoticed until the next save
systemctl is-active --quiet litestream || fail "Litestream isn't running: journalctl -u litestream -n 20"

# A save during the check, or in the last second, can make the copies differ briefly, so try 3 times
for attempt in 1 2 3; do
  [ "$attempt" -eq 1 ] || sleep 10
  rm -f "$tmp"/copy.db*
  before="$(fingerprint "$DB")" || fail "Couldn't read the live database"
  timeout 120 litestream restore -config deploy/litestream.yml -integrity-check full -o "$tmp/copy.db" "$DB" >/dev/null ||
    fail "Couldn't restore the backup, or it's damaged"
  copy="$(fingerprint "$tmp/copy.db")" || fail "Couldn't read the restored copy"
  after="$(fingerprint "$DB")" || fail "Couldn't read the live database"
  if [ "$copy" = "$before" ] || [ "$copy" = "$after" ]; then
    ping "$url" || fail "The backup is fine, but Healthchecks.io couldn't be reached"
    echo "$(date '+%F %T') BACKUP_OK"
    exit 0
  fi
done
fail "The backup is behind the live database: journalctl -u litestream -n 20"
