#!/bin/bash
# Switch day: moves the live shop from the cPanel server to Cloudflare. See docs/SWITCH-DAY.md for the whole evening.
#
#   tools/switch/switch-day.sh pause     stop the old server's cron (its line is kept, commented out)
#   tools/switch/switch-day.sh copy      copy the live database and files from the server, load them into D1 and R2
#   tools/switch/switch-day.sh keys      copy the live keys from the server's api/config.local.php into Cloudflare secrets
#   tools/switch/switch-day.sh check     anything saved on the old server after the copy? (run it after the DNS change)
#   tools/switch/switch-day.sh resume    put the old server's cron back (rollback only)
#   copy --dry / keys --dry              everything except loading into Cloudflare (for a test run)
#
# Needs the SSH host "wts-cpanel" (~/.ssh/config) and wrangler signed in. Keys are never printed, only their names.
# The copy lands in ../_shop-switch-<date> next to this repo: it holds customer data, never commit it, delete it when done.
set -euo pipefail
cd "$(dirname "$0")/../.."
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 wts-cpanel)
DIR=${SWITCH_DIR:-../_shop-switch-$(date +%Y-%m-%d)}
say() { printf '\n== %s\n' "$*"; }

pause() {
  say "Old server: switching off its cron"
  "${SSH[@]}" 'crontab -l > wts-shop-data/tmp/crontab.before-switch && sed -E "s|^([^#].*telegram-cron\.php.*)$|# switch-day: \1|" wts-shop-data/tmp/crontab.before-switch | crontab - && crontab -l | grep -c "^# switch-day:" | xargs echo "lines switched off:"'
}

resume() {
  say "Old server: putting its cron back"
  "${SSH[@]}" 'crontab -l | sed -E "s|^# switch-day: ||" | crontab - && crontab -l | grep -c "telegram-cron" | xargs echo "cron lines:"'
}

copy() {
  mkdir -p "$DIR/data" "$DIR/site"; chmod 700 "$DIR"
  say "Database: a safe copy on the server (SQLite .backup, the live file is only read)"
  "${SSH[@]}" 'sqlite3 wts-shop-data/shop.sqlite ".backup wts-shop-data/tmp/switch.sqlite"'
  scp -q -o BatchMode=yes wts-cpanel:wts-shop-data/tmp/switch.sqlite "$DIR/data/shop.sqlite"
  "${SSH[@]}" 'rm -f wts-shop-data/tmp/switch.sqlite'
  [ "$(sqlite3 "$DIR/data/shop.sqlite" 'PRAGMA integrity_check')" = ok ] || { echo "The copy is damaged: stop here."; exit 1; }
  sqlite3 "$DIR/data/shop.sqlite" "SELECT 'orders ' || count(*) || ', newest ' || COALESCE(max(created_at),'-') FROM orders; SELECT 'chats ' || (SELECT count(*) FROM wa_chats) || ', messages ' || (SELECT count(*) FROM wa_messages);"
  say "Files: product photos, order files, QR logos and chat files"
  rsync -a -e "ssh -o BatchMode=yes" --exclude 'thumbs/' wts-cpanel:shop.wheretospot.com/uploads "$DIR/site/"
  rsync -a -e "ssh -o BatchMode=yes" --exclude '.send-*' wts-cpanel:wts-shop-data/wa-media "$DIR/data/"
  [ "${2:-}" = --dry ] && { echo "(--dry: D1 and R2 left as they are)"; return; }
  say "Loading the database into D1 (replaces everything there)"
  tools/d1/import.sh "$DIR/data/shop.sqlite" --remote
  say "Loading the files into R2"
  tools/r2/import-files.sh "$DIR/site" "$DIR/data" 2>/dev/null | tail -1
}

keys() {
  say "Keys: reading the server's api/config.local.php and data files (values stay hidden)"
  local tmp; tmp=$(mktemp -d); chmod 700 "$tmp"; trap 'rm -rf "$tmp"' RETURN
  # The PHP on the server turns its own config into the Worker's names, as one JSON object. Empty values are left out.
  "${SSH[@]}" 'cd shop.wheretospot.com/api && php -r '\''
    $c = require "config.local.php"; $d = getenv("HOME") . "/wts-shop-data";
    $g = function ($p) use ($c) { $v = $c; foreach (explode(".", $p) as $k) { if (!is_array($v) || !array_key_exists($k, $v)) return ""; $v = $v[$k]; } return $v; };
    $m = ["PAYMOB_SECRET_KEY" => "paymob.secret_key", "PAYMOB_PUBLIC_KEY" => "paymob.public_key", "PAYMOB_HMAC_SECRET" => "paymob.hmac_secret",
      "PAYMOB_CARD_INTEGRATION_ID" => "paymob.card_integration_id", "PAYMOB_WALLET_INTEGRATION_ID" => "paymob.wallet_integration_id",
      "BOSTA_API_KEY" => "bosta.api_key", "BOSTA_LOCATION_ID" => "bosta.business_location_id", "BOSTA_DEFAULT_SIZE" => "bosta.default_size",
      "BOSTA_AWB_SIZE" => "bosta.awb_size", "BOSTA_AWB_LANG" => "bosta.awb_lang",
      "WA_TOKEN" => "whatsapp.token", "WA_PHONE_NUMBER_ID" => "whatsapp.phone_number_id", "WA_APP_SECRET" => "whatsapp.app_secret",
      "WA_VERIFY_TOKEN" => "whatsapp.verify_token", "WA_WABA_ID" => "whatsapp.waba_id", "WA_GRAPH_VERSION" => "whatsapp.graph_version",
      "TELEGRAM_BOT_TOKEN" => "telegram.bot_token", "ANTHROPIC_API_KEY" => "anthropic.api_key", "BACKUP_PASSWORD" => "backup_password",
      "GOOGLE_REVIEW_URL" => "google_review_url", "META_PIXEL_ID" => "meta.pixel_id", "META_CAPI_TOKEN" => "meta.capi_token",
      "META_TEST_CODE" => "meta.test_code", "GA4_ID" => "ga4_id", "IPINFO_TOKEN" => "ipinfo_token"];
    $o = [];
    foreach ($m as $name => $path) { $v = $g($path); if (is_scalar($v) && (string) $v !== "") $o[$name] = (string) $v; }
    $e = $g("alert_emails"); if (is_array($e) && $e) $o["ALERT_EMAILS"] = implode(",", $e);
    $s = $g("social"); if (is_array($s) && $s) $o["SOCIAL_CONFIG"] = json_encode($s, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $w = @file_get_contents("$d/bosta-webhook-secret.txt"); if (trim((string) $w) !== "") $o["BOSTA_WEBHOOK_SECRET"] = trim($w);
    $k = @file_get_contents("$d/SETUP_KEY.txt"); if (trim((string) $k) !== "") $o["SETUP_KEY"] = trim($k);
    echo json_encode($o, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
  '\''' > "$tmp/secrets.json"
  # No SETUP_KEY file on the server means no payment link is waiting on the old key: a new one is made.
  python3 - "$tmp/secrets.json" <<'EOF'
import json, sys, secrets
p = sys.argv[1]; d = json.load(open(p))
if 'SETUP_KEY' not in d: d['SETUP_KEY'] = secrets.token_hex(12); print('SETUP_KEY: none on the server, a new one was made')
json.dump(d, open(p, 'w'))
print('Copying', len(d), 'keys:', ' '.join(sorted(d)))
EOF
  [ "${2:-}" = --dry ] && { echo "(--dry: nothing sent to Cloudflare)"; return; }
  npx wrangler secret bulk "$tmp/secrets.json" 2>&1 | grep -E "Success|Finished|ERROR|error|✨" | tail -3
  say "Still missing (set by hand if wanted)"
  npx wrangler secret list 2>/dev/null | python3 -c '
import json, sys
have = {s["name"] for s in json.load(sys.stdin)}
for n, why in [("BREVO_API_KEY", "emails (order alerts, password resets): new, from brevo.com"),
               ("META_CAPI_TOKEN", "Meta Conversions API: empty on the old shop too"),
               ("IPINFO_TOKEN", "city of a new sign-in device: empty on the old shop too")]:
    if n not in have: print(" -", n, "·", why)'
}

check() {
  say "Newest rows: old server now vs the copy loaded into Cloudflare"
  local q="SELECT 'orders', COALESCE(max(id),0) FROM orders UNION ALL SELECT 'wa_messages', COALESCE(max(id),0) FROM wa_messages UNION ALL SELECT 'leads', COALESCE(max(id),0) FROM leads UNION ALL SELECT 'customers', COALESCE(max(id),0) FROM customers"
  "${SSH[@]}" "sqlite3 -readonly -separator ' ' wts-shop-data/shop.sqlite \"$q\"" > "$DIR/check-server.txt"
  sqlite3 -readonly -separator ' ' "$DIR/data/shop.sqlite" "$q" > "$DIR/check-d1.txt"
  paste -d' ' "$DIR/check-server.txt" "$DIR/check-d1.txt" | awk '{ printf "%-12s server %-6s copy %-6s %s\n", $1, $2, $4, ($2 > $4 ? "← newer on the old server: copy by hand" : "ok") }'
}

case "${1:-}" in
  pause) pause ;; resume) resume ;; copy) copy "$@" ;; keys) keys "$@" ;; check) check ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
