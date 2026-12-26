// Serves AgroSyntra on one address for the online link (Platform/scripts/phone-link.ps1 opens a tunnel to it):
//   /            the public site (landing page), built with base /site/ (Frontend/site/dist-online)
//   /site/...    the site's files and its pages (privacy, terms, cookies)
//   /api/...     forwarded to the API on this computer (streams too: the Advisor's live progress)
//   anything else  the web app (Frontend/dist-phone), its routes falling back to its index.html
// The phone app opens / too: the landing page first, then the app from its buttons.
// Usage: node Platform/scripts/online-server.mjs <port> [api origin]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const PORT = Number(process.argv[2] || 5180);
const API = new URL(process.argv[3] || "http://127.0.0.1:8000");
const APP = join(root, "Frontend", "dist-phone");
const SITE = join(root, "Frontend", "site", "dist-online");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".onnx": "application/octet-stream", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4", ".webm": "video/webm",
};

/** A file inside `dir` for this path, or null (never a path outside `dir`). */
function fileIn(dir, path) {
  const p = normalize(join(dir, decodeURIComponent(path)));
  if (!p.startsWith(dir)) return null;
  try { return statSync(p).isFile() ? p : null; } catch { return null; }
}

function send(res, file, req) {
  const type = TYPES[extname(file).toLowerCase()] || "application/octet-stream";
  const hashed = /[\\/]assets[\\/]/.test(file);
  res.writeHead(200, {
    "content-type": type,
    "content-length": statSync(file).size,
    // built files carry a hash in their name: kept a year; pages and the service worker are always checked again
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

function proxy(req, res) {
  const up = request({ host: API.hostname, port: API.port || 80, method: req.method, path: req.url,
    headers: { ...req.headers, host: API.host, "x-forwarded-host": req.headers.host || "", "x-forwarded-proto": "https" } }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "The AgroSyntra server on this computer is not running." }));
  });
  req.pipe(up);
}

createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  const path = url.pathname;
  if (path.startsWith("/api/")) return proxy(req, res);
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  const siteIndex = join(SITE, "index.html");
  const hasSite = existsSync(siteIndex);
  // the front door: the landing page (the app's demo, ?demo=1, opens the app)
  if (path === "/" && hasSite && !url.searchParams.has("demo")) return send(res, siteIndex, req);
  if (path === "/site" || path.startsWith("/site/")) {
    if (!hasSite) { res.writeHead(302, { location: "/login" }); return res.end(); }
    // the site's pages are prerendered folders: /site/privacy → privacy/index.html
    const sf = fileIn(SITE, path.slice(5)) || fileIn(SITE, join(path.slice(5), "index.html"));
    if (sf) return send(res, sf, req);
    if (extname(path)) { res.writeHead(404); return res.end(); }
    return send(res, siteIndex, req);
  }
  const f = fileIn(APP, path);
  if (f) return send(res, f, req);
  if (extname(path) && !path.endsWith(".html")) { res.writeHead(404); return res.end(); }  // a missing file, not a route
  const appIndex = join(APP, "index.html");
  if (!existsSync(appIndex)) { res.writeHead(503); return res.end("Building AgroSyntra..."); }
  return send(res, appIndex, req);
}).listen(PORT, "127.0.0.1", () => console.log(`AgroSyntra online server on http://127.0.0.1:${PORT}`));
