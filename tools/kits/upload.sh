#!/bin/bash
# Puts a kit's files in the private R2 folder digital/<slug>/. This repo is public: the files stay outside it.
# Usage: tools/kits/upload.sh <slug> <folder-with-the-files> [--local [--persist-to DIR]]
set -euo pipefail
cd "$(dirname "$0")/../.."
SLUG=$1; DIR=$2; shift 2; [ $# -gt 0 ] || set -- --remote
FILES=$(sed -n "/slug: '$SLUG'/,/^  },/p" worker/lib/kits.ts | sed -n "s/.*{ file: '\([^']*\)'.*type: '\([^']*\)'.*/\1	\2/p")
[ -n "$FILES" ] || { echo "No kit called $SLUG in worker/lib/kits.ts"; exit 1; }
while IFS=$'\t' read -r f type; do [ -f "$DIR/$f" ] || { echo "Missing: $DIR/$f"; exit 1; }; done <<<"$FILES"
while IFS=$'\t' read -r f type; do
  npx wrangler r2 object put "shop-files/digital/$SLUG/$f" --file "$DIR/$f" --content-type "$type" "$@" >/dev/null </dev/null && echo "ok $f"
done <<<"$FILES"
