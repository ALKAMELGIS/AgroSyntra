#!/usr/bin/env bash
# Publishes the landing page to GitHub Pages without GitHub Actions:
# builds Landing/ for https://<owner>.github.io/<repo>/ and commits the result to the gh-pages branch
# (Pages source: "Deploy from a branch" → gh-pages / root). Safe to repeat; history is kept (no force push).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REMOTE="$(git -C "$ROOT" remote get-url origin)"
REPO="$(basename "${REMOTE%.git}")"; [ "$REPO" = "agrosyntra" ] && REPO="AgroSyntra"
# The public build must carry no keys: the web app reads the repo-root .env, so never build it where one exists.
if [ -f "$ROOT/.env" ]; then echo "pages: $ROOT/.env exists (keys would go into the public build) - run this in GitHub Actions or a clean clone"; exit 1; fi
# Landing at /<repo>/; Sign in / Start open the app's demo at /<repo>/app/ until a hosted server exists (VITE_APP_URL).
cd "$ROOT/Landing"
[ -d node_modules ] || npm ci
VITE_APP_URL="/$REPO/app" VITE_PUBLIC_DEMO=1 npx vite build --base "/$REPO/" --outDir "$ROOT/.pages-dist" --emptyOutDir
# The web app in demo mode (recorded data, nothing saved) at /<repo>/app/
cd "$ROOT/Frontend"
[ -d node_modules ] || npm ci
npx vite build --base "/$REPO/app/" --outDir "$ROOT/.pages-dist/app" --emptyOutDir
python3 "$ROOT/Platform/scripts/plans-json.py" "$ROOT/.pages-dist/plans.json"   # pricing without a server: the published default plans
touch "$ROOT/.pages-dist/.nojekyll"                 # serve files as they are, no Jekyll
cp "$ROOT/.pages-dist/index.html" "$ROOT/.pages-dist/404.html"
TMP="$(mktemp -d)"; rmdir "$TMP"
# a worktree of this clone, so the push uses the same credentials (Actions' checkout token, or yours)
if git -C "$ROOT" ls-remote --exit-code origin gh-pages >/dev/null 2>&1; then
  git -C "$ROOT" fetch -q --depth 1 origin gh-pages:refs/remotes/origin/gh-pages
  git -C "$ROOT" worktree add -q -f -B gh-pages "$TMP" origin/gh-pages
else
  git -C "$ROOT" worktree add -q --detach "$TMP" && git -C "$TMP" checkout -q --orphan gh-pages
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
git -C "$ROOT" worktree remove -f "$TMP"; git -C "$ROOT" branch -q -D gh-pages 2>/dev/null || true
rm -rf "$ROOT/.pages-dist"
