#!/bin/bash
# Copies the shop's files into the R2 bucket shop-files (the Worker serves them from there), keeping PHP's paths:
#   <site>/uploads/{products,orders,qr}/…  →  uploads/…        <data>/wa-media/…  →  wa-media/…
# Resized copies (uploads/thumbs) are left out: the Worker makes them again when they're first asked for.
# Running it again copies everything again (same paths, so nothing doubles): on switch day, for the latest files.
# WhatsApp's product-photo copies (wa-media/products) are remade by the Worker if one is missing.
# Usage: tools/r2/import-files.sh <site-folder> <data-folder> [--local]
set -euo pipefail
cd "$(dirname "$0")/../.."
SITE=$1; DATA=$2; WHERE=${3:---remote}
list() { # key<TAB>file
  for d in products orders qr; do [ -d "$SITE/uploads/$d" ] && find "$SITE/uploads/$d" -type f ! -name '.*' | while read -r f; do printf 'uploads/%s/%s\t%s\n' "$d" "${f#$SITE/uploads/$d/}" "$f"; done; done
  [ -d "$DATA/wa-media" ] && find "$DATA/wa-media" -type f ! -name '.*' | while read -r f; do printf 'wa-media/%s\t%s\n' "${f#$DATA/wa-media/}" "$f"; done
  return 0
}
put() {
  key=$1; f=$2
  type=$(file --mime-type -b "$f")
  # Once more after a pause when Cloudflare refuses one (it does now and then with several uploads at once).
  for try in 1 2; do
    npx wrangler r2 object put "shop-files/$key" --file "$f" --content-type "$type" $WHERE >/dev/null 2>&1 && { echo "ok $key"; return; }
    sleep 3
  done
  echo "FAILED $key"
}
# Six at a time.
list | { n=0; while IFS=$'\t' read -r key f; do put "$key" "$f" </dev/null & n=$((n + 1)); if [ $((n % 6)) -eq 0 ]; then wait; fi; done; wait; } | tee /dev/stderr | grep -c '^ok' | xargs -I{} echo "{} files copied"
