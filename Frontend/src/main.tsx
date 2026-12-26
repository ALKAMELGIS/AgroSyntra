import "@/lib/landing"; // note how this page load began, before any route renders
// ?demo=1 runs the real app on recorded data (for the product mockups on the public site): the demo layer must be
// in place before any module reads storage or calls the API, so the app itself loads after it.
const demo = new URLSearchParams(location.search).has("demo");
function start(): void {
  (demo ? import("./demo/install").then((m) => m.install()) : Promise.resolve()).then(() => import("./boot"));
}
// On a static host (GitHub Pages, agrosyntra.org's web hosting) the API lives elsewhere: find it first (lib/discover).
// A host that serves its own API (the cloud server, this computer) answers /api itself and starts at once.
const find = (): void => { void import("./lib/discover").then(async (d) => { if (await d.discoverApi()) start(); else d.showOffline(start); }); };
const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(location.hostname);
async function ownApi(): Promise<boolean> {
  try {
    const r = await fetch(`${location.origin}/api/v1/auth/providers`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.ok && (r.headers.get("content-type") ?? "").includes("json");
  } catch { return false; }
}
if (demo || process.env.VITE_API_URL || local) start();
else if (location.hostname.endsWith(".github.io")) find();
else void ownApi().then((ok) => (ok ? start() : find()));
