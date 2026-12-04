# Switch day: shop.wheretospot.com moves to Cloudflare

One evening, about an hour, most of it checking. The script `tools/switch/switch-day.sh` does the copying.
Nothing on the old server is deleted, so going back takes about 5 minutes (see the end).

## Before the evening (you)

1. **Brevo** (emails: new-order alerts, password resets, cart reminders). This is the only new key; the Cloudflare
   Worker can't send email by itself.
   - Use the Brevo account you already have (Gmail already sends as info@wheretospot.com through it, and
     wheretospot.com already has Brevo's DNS records). Check Senders & IP → Domains shows `wheretospot.com`
     as authenticated.
   - SMTP & API → API keys → create a new one named "shop". Keep it for step 3; don't send it in chat.
2. **Pick a quiet evening**, ideally with nobody mid-order. Have your phone ready for a WhatsApp message and a small
   Paymob payment.

Every other key is already on the old server (`api/config.local.php`) and is copied by the script. Nobody sees or
types those keys:

| Cloudflare secret | From the old server |
|---|---|
| `PAYMOB_SECRET_KEY`, `PAYMOB_PUBLIC_KEY`, `PAYMOB_HMAC_SECRET`, `PAYMOB_CARD_INTEGRATION_ID`, `PAYMOB_WALLET_INTEGRATION_ID` | `paymob` block |
| `BOSTA_API_KEY`, `BOSTA_DEFAULT_SIZE`, `BOSTA_AWB_SIZE`, `BOSTA_AWB_LANG` | `bosta` block |
| `BOSTA_WEBHOOK_SECRET` | `wts-shop-data/bosta-webhook-secret.txt` |
| `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_WABA_ID`, `WA_GRAPH_VERSION` | `whatsapp` block |
| `SOCIAL_CONFIG` | `social` block (both Pages: Where To Spot and Cairo Roast), as JSON |
| `TELEGRAM_BOT_TOKEN` | `telegram.bot_token` |
| `ANTHROPIC_API_KEY` | `anthropic.api_key` |
| `BACKUP_PASSWORD` | `backup_password` (same password, so old backups still open) |
| `ALERT_EMAILS`, `GOOGLE_REVIEW_URL`, `META_PIXEL_ID`, `GA4_ID` | same names, lower case |
| `SETUP_KEY` | `wts-shop-data/SETUP_KEY.txt`; if missing (as now), a new one is made. Only payment links use it, and the old shop has no link waiting. |
| `BREVO_API_KEY` | **new**, you type it in step 3 |

Left empty, as on the old shop: `META_CAPI_TOKEN` (Conversions API) and `IPINFO_TOKEN` (city of a new sign-in device).

Tested on 1 Dec: `switch-day.sh keys --dry` found all 25 keys.

## The evening

| # | Step | Who | Time |
|---|---|---|---|
| 1 | `tools/switch/switch-day.sh pause`: the old server's cron line is commented out (kept, so `resume` puts it back). | Claude | 1 min |
| 2 | `tools/switch/switch-day.sh copy`: a safe copy of the live database (`.backup`), and the newest photos, order files and chat files. Both are loaded into D1 and R2, replacing the rehearsal copy. It stops if the copy is damaged. | Claude | 5–10 min |
| 3 | `tools/switch/switch-day.sh keys`: copies the 25 keys. Then **you** run `npx wrangler secret put BREVO_API_KEY` in the shop-cloudflare folder and paste the Brevo key when it asks. | Claude + you | 3 min |
| 4 | **You:** Cloudflare → wheretospot.com → DNS → delete the `A` record `shop` → `192.64.118.96`. Write the IP down first (it's here too). The shop is unreachable for about a minute from now. | you | 1 min |
| 5 | Go live: in `wrangler.jsonc` remove `"STAGING": "1"`, set `"workers_dev": false` (no second copy of the shop for Google to find) and add `"routes": [{ "pattern": "shop.wheretospot.com", "custom_domain": true }]`. Commit, push, `npx wrangler deploy`. Cloudflare creates the DNS record and the certificate itself. | Claude | 3 min |
| 6 | Outside services. Their addresses don't change (`/api/whatsapp-webhook.php`, `/api/telegram-webhook.php`, Paymob's callback, Bosta's webhook), so nothing changes at Meta, Telegram, Paymob or Bosta. Check: `/__health` answers without `staging`, the home page has no `noindex`, and Settings → WhatsApp / Telegram / Paymob / Bosta show connected. | Claude | 5 min |
| 7 | Real test, watched live with `wrangler tail`: you send a WhatsApp message to the shop and reply from the dashboard. You place a small order and pay it with Paymob (refund it after). You sign in to the dashboard on your phone. A Telegram alert should arrive. | you + Claude | 15 min |
| 8 | `tools/switch/switch-day.sh check`: was anything saved on the old server after the copy (an order or message during the minutes in between)? Every row should say `ok`; anything newer is copied over by hand. | Claude | 2 min |
| 9 | Watch for a day: Sentry emails, `wrangler tail` CPU times, the next morning's backup in R2 (`backups/`) and the daily Telegram summary. | Claude | next morning |

## Going back (if something is wrong)

1. In `wrangler.jsonc` put `"STAGING": "1"` back, remove the `routes` line, set `"workers_dev": true`, and run `npx wrangler deploy`.
   The custom domain and its DNS record go away.
2. **You:** Cloudflare DNS → add `A` `shop` `192.64.118.96`, **DNS only** (grey cloud), as before.
3. `tools/switch/switch-day.sh resume` puts the old server's cron back.
4. Orders, messages and sign-ups made on Cloudflare in between are copied to the old shop by hand. That's why step 7
   happens straight away.

The old server keeps working all evening: nothing there is changed except the one cron line.

## Deploying from GitHub

`.github/workflows/deploy-cloudflare.yml` checks the code and deploys on every push to the `cloudflare` branch. It deploys
once the repository has the secret `CLOUDFLARE_API_TOKEN` (until then it checks the code and skips the deploy). After
switch day, merge `cloudflare` into `main` and change the workflow's branch to `main`.

## After

- The copy in `../_shop-switch-<date>` and the rehearsal copy in `../_shop-rehearsal-2026-12-01` hold customer data:
  delete both once the shop has run well for a few days.
- Submit the Meta App Review (Messenger replies need Advanced access). The privacy page is now served by Cloudflare.
- After two quiet weeks: cancel the cPanel hosting at Namecheap, before 15 May 2027. Keep the last
  `_cpanel-backup` folder.

## Log: 4 Dec 2026

- `pause`: the old server's cron line commented out (06:3x UTC).
- `copy`: 66 orders (newest 3 Dec 21:43), 291 chats, 2,195 messages into D1; 259 files into R2 (one upload was refused
  the first time and went through on the second run).
- `keys`: 25 secrets copied; `BREVO_API_KEY` set by hand on 1 Dec. `SETUP_KEY` new (none on the server).
- DNS: `A shop 192.64.118.96` deleted; `wrangler deploy` with the custom domain (f8f02a5, also deployed by GitHub).
  Live: `/__health` says `staging:false`, no `noindex`, all pages 200, Telegram's webhook points here with no errors.
- Found: the last WhatsApp customer message on the old shop was 30 Nov 07:49 and the last WhatsApp webhook 1 Dec 13:00,
  so WhatsApp was quiet (or disconnected at Meta) before the switch. Checked with a real message during the test.
