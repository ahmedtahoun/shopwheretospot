#!/bin/bash
# Long search text and the customer account page, on this Mac only: an empty local database with made-up rows.
# (D1 refuses LIKE patterns over 50 bytes; an Arabic letter is 2 bytes.)
# Usage: tests/search/run.sh   (STATE=<another .wrangler/state folder> to take the table definitions from there)
set -euo pipefail
cd "$(dirname "$0")/../.."
STATE=${STATE:-.wrangler/state}; W=$(mktemp -d); PIDS=()
stop() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] || continue; pkill -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; rm -rf "$W"; }
trap stop EXIT
shopdb() { for f in "$1"/v3/d1/miniflare-D1DatabaseObject/*.sqlite; do [ "$(sqlite3 "$f" "SELECT count(*) FROM sqlite_master WHERE name = 'orders'")" = 1 ] && echo "$f" || true; done | head -1; }
SRC=$(shopdb "$STATE"); [ -n "$SRC" ] || { echo "No local shop database in $STATE"; exit 1; }
sqlite3 "$SRC" .schema | grep -v "sqlite_sequence\|_cf_" > "$W/schema.sql"   # the tables only, no rows
npx wrangler d1 execute shop --local --persist-to "$W/state" --file "$W/schema.sql" >"$W/d1.log" 2>&1 || { tail -5 "$W/d1.log"; exit 1; }
npx wrangler dev --local --persist-to "$W/state" --port 8097 --inspector-port 0 --ip 127.0.0.1 --show-interactive-dev-session=false \
  --var SITE_URL:http://127.0.0.1:8097 --var STAGING:1 --var SETUP_KEY:test-setup-key >"$W/dev.log" 2>&1 & PIDS+=($!)
for i in $(seq 60); do curl -sf -m 3 http://127.0.0.1:8097/__health >/dev/null && break; sleep 1; done
node tests/search/test.mjs "$(shopdb "$W/state")" || { grep -i "error" "$W/dev.log" | sort | uniq -c | tail -20; exit 1; }
