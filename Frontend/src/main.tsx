import "@/lib/landing"; // note how this page load began, before any route renders
// ?demo=1 runs the real app on recorded data (for the product mockups on the public site): the demo layer must be
// in place before any module reads storage or calls the API, so the app itself loads after it.
const demo = new URLSearchParams(location.search).has("demo");
function start(): void {
  (demo ? import("./demo/install").then((m) => m.install()) : Promise.resolve()).then(() => import("./boot"));
}
// on GitHub Pages the API lives elsewhere: find it first (lib/discover)
if (!demo && !process.env.VITE_API_URL && location.hostname.endsWith(".github.io")) {
  const find = (): void => { void import("./lib/discover").then(async (d) => { if (await d.discoverApi()) start(); else d.showOffline(start); }); };
  find();
} else start();
