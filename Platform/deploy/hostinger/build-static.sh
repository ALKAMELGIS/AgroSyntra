#!/usr/bin/env bash
# Builds AgroSyntra for Hostinger web hosting (shared hosting: static files only, no server needed):
#   /        the landing page (Frontend/site, every page prerendered by Next.js)
#   /app/    the web app (Frontend, Next.js static export); it finds the API by itself, else offers the recorded demo
# Output: <out>/public_html (upload its contents to the domain's public_html) and <out>/agrosyntra-hostinger.zip.
# Usage: bash Platform/deploy/hostinger/build-static.sh [out_dir]      API_URL=https://api.example bash … (optional)
# The public build must carry no keys: run it where no repo-root .env exists (a clean clone or CI).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$(mkdir -p "${1:-$ROOT/.local/hostinger}" && cd "${1:-$ROOT/.local/hostinger}" && pwd)"
WEB="$OUT/public_html"
if [ -f "$ROOT/.env" ]; then echo "hostinger: $ROOT/.env exists (keys would go into the public build) - build in a clean clone"; exit 1; fi
rm -rf "$WEB" && mkdir -p "$WEB"

cd "$ROOT/Frontend/site"
[ -d node_modules ] || npm ci --no-audit --no-fund
VITE_APP_URL="/app" VITE_API_URL="${API_URL:-}" node ../scripts/build.mjs --cwd . --base / --outDir "$WEB"

cd "$ROOT/Frontend"
[ -d node_modules ] || npm ci --no-audit --no-fund
AGS_PUBLIC_BUILD=1 VITE_SITE_URL="" VITE_API_URL="${API_URL:-}" node scripts/build.mjs --base /app/ --outDir "$WEB/app"

python3 "$ROOT/Platform/scripts/plans-json.py" "$WEB/plans.json"   # pricing without a server: the published default plans
cp "$ROOT/Platform/deploy/hostinger/htaccess" "$WEB/.htaccess"
# Next.js's hashed files never change under their name: kept for a year (one small .htaccess beside each set)
for d in "$WEB/_next/static" "$WEB/app/_next/static"; do
  printf '<IfModule mod_headers.c>\n  Header set Cache-Control "public, max-age=31536000, immutable"\n</IfModule>\n' > "$d/.htaccess"
done

# no keys in what goes public
if grep -rlE "pk\.eyJ|sk\.eyJ|AIza[0-9A-Za-z_-]{30}|sk-ant-|sk_live_" "$WEB" >/dev/null; then echo "hostinger: a key-like string is in the build - stopped"; exit 1; fi
rm -f "$OUT/agrosyntra-hostinger.zip"
(cd "$WEB" && zip -qr "$OUT/agrosyntra-hostinger.zip" .)
echo "hostinger: $WEB ($(du -sh "$WEB" | cut -f1)), $OUT/agrosyntra-hostinger.zip"
