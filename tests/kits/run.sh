#!/bin/bash
# Digital kits, start to finish, on this Mac only: an empty local database, a fake Paymob, a fake mailbox.
# Usage: tests/kits/run.sh <café kit folder> <folder with the other kits: <slug>/kit/> [keep]   (keep: leave the shop running on http://127.0.0.1:8095)
set -euo pipefail
cd "$(dirname "$0")/../.."
KIT=$1; BOOKS=$2; W=$(mktemp -d); M=http://127.0.0.1:8096; PIDS=()
stop() { for p in "${PIDS[@]}"; do pkill -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; rm -rf "$W"; }
trap stop EXIT
node tools/golden/mock.mjs 8096 >"$W/mock.log" 2>&1 & PIDS+=($!)
SRC=$(for f in .wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite; do [ "$(sqlite3 "$f" "SELECT count(*) FROM sqlite_master WHERE name = 'orders'")" = 1 ] && echo "$f" || true; done | head -1)
sqlite3 "$SRC" .schema | grep -v "sqlite_sequence\|_cf_" > "$W/schema.sql"   # the tables only, no rows
npx wrangler d1 execute shop --local --persist-to "$W/state" --file "$W/schema.sql" >"$W/d1.log" 2>&1 || { tail -5 "$W/d1.log"; exit 1; }
tools/kits/upload.sh cafe-month "$KIT" --local --persist-to "$W/state"
node tests/kits/seed.mjs "$BOOKS" "$W/state"
npx wrangler dev --local --persist-to "$W/state" --port 8095 --ip 127.0.0.1 --show-interactive-dev-session=false \
  --var SITE_URL:http://127.0.0.1:8095 --var STAGING:1 --var MAIL_CAPTURE_URL:$M/__mail --var SETUP_KEY:test-setup-key --var PAYMOB_BASE_URL:$M \
  --var PAYMOB_SECRET_KEY:egy_sk_mock --var PAYMOB_PUBLIC_KEY:egy_pk_mock --var PAYMOB_HMAC_SECRET:mock-hmac --var PAYMOB_CARD_INTEGRATION_ID:111 --var PAYMOB_WALLET_INTEGRATION_ID:222 >"$W/dev.log" 2>&1 & PIDS+=($!)
for i in $(seq 60); do curl -sf -m 3 http://127.0.0.1:8095/__health >/dev/null && break; sleep 1; done
DB=$(for f in "$W"/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite; do [ "$(sqlite3 "$f" "SELECT count(*) FROM sqlite_master WHERE name = 'orders'")" = 1 ] && echo "$f" || true; done | head -1)
node tests/kits/test.mjs "$KIT" "$DB" "$BOOKS" || { tail -20 "$W/dev.log"; [ "${3:-}" = keep ] || exit 1; }
[ "${3:-}" = keep ] && { echo "running"; sleep 1500; } || true
