#!/usr/bin/env bash
# Publishes the landing page to GitHub Pages without GitHub Actions:
# builds Landing/ for https://<owner>.github.io/<repo>/ and commits the result to the gh-pages branch
# (Pages source: "Deploy from a branch" → gh-pages / root). Safe to repeat; history is kept (no force push).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REMOTE="$(git -C "$ROOT" remote get-url origin)"
REPO="$(basename "${REMOTE%.git}")"; [ "$REPO" = "agrosyntra" ] && REPO="AgroSyntra"
cd "$ROOT/Landing"
[ -d node_modules ] || npm ci
npx vite build --base "/$REPO/" --outDir "$ROOT/.pages-dist" --emptyOutDir
touch "$ROOT/.pages-dist/.nojekyll"                 # serve files as they are, no Jekyll
cp "$ROOT/.pages-dist/index.html" "$ROOT/.pages-dist/404.html"
TMP="$(mktemp -d)"
if git -C "$ROOT" ls-remote --exit-code origin gh-pages >/dev/null 2>&1; then
  git clone -q --depth 1 --branch gh-pages "$REMOTE" "$TMP"
else
  git -C "$TMP" init -q && git -C "$TMP" checkout -q --orphan gh-pages && git -C "$TMP" remote add origin "$REMOTE"
fi
find "$TMP" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a "$ROOT/.pages-dist/." "$TMP/"
git -C "$TMP" add -A
if git -C "$TMP" diff --cached --quiet; then echo "pages: nothing changed"; else
  git -C "$TMP" -c user.name="$(git -C "$ROOT" config user.name)" -c user.email="$(git -C "$ROOT" config user.email)" \
    commit -qm "Landing $(git -C "$ROOT" rev-parse --short HEAD)"
  git -C "$TMP" push -q origin gh-pages
  echo "pages: published $(git -C "$ROOT" rev-parse --short HEAD)"
fi
rm -rf "$TMP" "$ROOT/.pages-dist"
