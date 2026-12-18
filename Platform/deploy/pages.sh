#!/usr/bin/env bash
# Publishes the landing page to GitHub Pages without GitHub Actions:
# builds Frontend/site/ for https://<owner>.github.io/<repo>/ and commits the result to the gh-pages branch
# (Pages source: "Deploy from a branch" → gh-pages / root). Safe to repeat; history is kept (no force push).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REMOTE="$(git -C "$ROOT" remote get-url origin)"
REPO="$(basename "${REMOTE%.git}")"; [ "$REPO" = "agrosyntra" ] && REPO="AgroSyntra"
# The public build must carry no keys: the web app reads the repo-root .env, so never build it where one exists.
if [ -f "$ROOT/.env" ]; then echo "pages: $ROOT/.env exists (keys would go into the public build) - run this in GitHub Actions or a clean clone"; exit 1; fi
# Landing at /<repo>/; Sign in / Start open the real app at /<repo>/app/, which finds the AgroSyntra server the way the
# phone app does (the computer's link or the cloud server); with no server up it offers the recorded demo.
cd "$ROOT/Frontend/site"
[ -d node_modules ] || npm ci
VITE_APP_URL="/$REPO/app" npx vite build --base "/$REPO/" --outDir "$ROOT/.pages-dist" --emptyOutDir
# The web app at /<repo>/app/ (?demo=1: recorded data, nothing saved)
cd "$ROOT/Frontend"
[ -d node_modules ] || npm ci
# its logo, "Back to home", sign-out and the app's own "/" lead back to the landing page at /<repo>/
VITE_SITE_URL="/$REPO" npx vite build --base "/$REPO/app/" --outDir "$ROOT/.pages-dist/app" --emptyOutDir
python3 "$ROOT/Platform/scripts/plans-json.py" "$ROOT/.pages-dist/plans.json"   # pricing without a server: the published default plans
touch "$ROOT/.pages-dist/.nojekyll"                 # serve files as they are, no Jekyll
# Pages has one 404 page for the whole site: an address under /<repo>/app/ (a reload, a link to /login) is the app's,
# anything else the landing page's
python3 - "$ROOT/.pages-dist" "/$REPO/" <<'PY'
import sys, pathlib
d, base = pathlib.Path(sys.argv[1]), sys.argv[2]
(d / "404.html").write_text(f"""<!doctype html><meta charset="utf-8"><script>
(function () {{
  var app = location.pathname.indexOf({base + "app/"!r}) === 0;
  var x = new XMLHttpRequest(); x.open("GET", (app ? {base + "app/index.html"!r} : {base + "index.html"!r}) + "?v=" + Date.now(), false); x.send();  // never a cached page that names last version's files
  document.open(); document.write(x.responseText); document.close();
}})();
</script>""", encoding="utf-8")
PY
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
