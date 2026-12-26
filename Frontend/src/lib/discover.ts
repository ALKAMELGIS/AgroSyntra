/** The app on GitHub Pages (static files only) finds the AgroSyntra server the same way the phone app does: the
 *  latest address announced on the app's channel (the cloud server first, else the computer's own https link). */
declare const __AGS_CHANNEL__: string;

async function announced(): Promise<string[]> {
  if (!__AGS_CHANNEL__) return [];
  const r = await fetch(`https://ntfy.sh/${__AGS_CHANNEL__}/json?poll=1&since=12h`, { cache: "no-store" });
  const cloud: string[] = [], pc: string[] = [];
  for (const line of (await r.text()).split("\n")) {
    try {
      const o = JSON.parse(line) as { event?: string; message?: string; title?: string };
      const m = (o.message ?? "").trim();
      if (o.event !== "message" || !m.startsWith("https://")) continue;
      (o.title === "server" ? cloud : pc).unshift(m); // newest first
    } catch { /* keep-alive or partial line */ }
  }
  return [...cloud, ...pc];
}

async function reachable(base: string, ms = 8_000): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/v1/auth/me`, { signal: AbortSignal.timeout(ms), cache: "no-store" });
    return r.status < 500; // 401 = our server, signed out; 502 / 530 = a tunnel whose computer is gone
  } catch { return false; }
}

const LAST = "ags.api.last";
const remember = (url: string) => { try { localStorage.setItem(LAST, url); } catch { /* private mode */ } };
const last = () => { try { return localStorage.getItem(LAST) ?? ""; } catch { return ""; } };

/** The first of the addresses that answers, all asked at once (one dead address no longer costs 12 s each). */
async function firstAlive(urls: string[]): Promise<string | null> {
  const list = [...new Set(urls.filter(Boolean).map((u) => u.replace(/\/$/, "")))];
  if (!list.length) return null;
  return new Promise((done) => {
    let left = list.length;
    for (const u of list) void reachable(u).then((ok) => { if (ok) done(u); else if (--left === 0) done(null); });
  });
}

/** Sets window.__AGS_API__ to a server that answers; false when none does. The last address that worked is tried
 *  together with the announced ones, so a reload opens at once while the announcement channel is slow. */
export async function discoverApi(): Promise<boolean> {
  let urls: string[] = [];
  try { urls = await announced(); } catch { /* channel unreachable: the remembered address may still answer */ }
  const url = await firstAlive([...urls, last()]);
  if (!url) return false;
  (window as { __AGS_API__?: string }).__AGS_API__ = url;
  remember(url);
  return true;
}

/** Shown when no server answers: plain DOM, the app itself has not loaded. */
export function showOffline(retry: () => void): void {
  const root = document.getElementById("root")!;
  // the app has not loaded yet: read the theme and language the way boot.tsx will (link first, then this browser's choice)
  const q = new URLSearchParams(location.search), saved = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
  const dark = (q.get("theme") || saved("ags.theme") || "dark") !== "light";
  const ar = (q.get("lang") || saved("ags.lang") || document.documentElement.lang) === "ar";
  const c = dark ? { bg: "#0C0D0C", text: "#EDEDE8", sub: "#9DA19A", btn: "#EDEDE8", btnText: "#121412" } : { bg: "#EFEEEA", text: "#121412", sub: "#5F635D", btn: "#121412", btnText: "#F7F6F2" };
  const t = ar
    ? { msg: "الخادم غير متاح الآن. نواصل البحث عنه تلقائياً، ويمكنك فتح العرض التجريبي في الأثناء.", look: "جارٍ البحث…", retry: "حاول الآن", demo: "افتح العرض التجريبي" }
    : { msg: "The AgroSyntra server is not answering right now. We keep looking for it by ourselves; meanwhile you can open the demo.", look: "Looking again…", retry: "Try now", demo: "Open the demo" };
  root.innerHTML = `<div dir="${ar ? "rtl" : "ltr"}" style="min-height:100vh;display:grid;place-items:center;padding:24px;font-family:'IBM Plex Sans','IBM Plex Sans Arabic',system-ui,sans-serif;background:${c.bg};color:${c.text}">
    <div style="max-width:440px">
      <h1 style="font-weight:600;font-size:28px;letter-spacing:-.02em;margin:0 0 12px">AgroSyntra</h1>
      <p style="color:${c.sub};line-height:1.6;margin:0 0 24px">${t.msg}</p>
      <a href="?demo=1" style="display:inline-grid;place-items:center;height:46px;padding:0 24px;border-radius:999px;background:${c.btn};color:${c.btnText};font-size:15px;font-weight:600;text-decoration:none">${t.demo}</a>
      <button id="ags-retry" style="height:46px;padding:0 18px;margin-inline-start:10px;border:1px solid ${c.sub}55;border-radius:999px;background:transparent;color:${c.text};font-size:15px">${t.retry}</button>
      <p id="ags-look" style="color:${c.sub};font-size:13px;margin:18px 0 0;min-height:18px"></p>
    </div></div>`;
  const look = document.getElementById("ags-look")!;
  let busy = false;
  const again = async () => {
    if (busy) return; busy = true; look.textContent = t.look;
    if (await discoverApi()) { clearInterval(timer); retry(); } else { look.textContent = ""; busy = false; }
  };
  // keep looking by itself: the computer may wake up or the tunnel come back while this page is open
  const timer = window.setInterval(() => { if (document.visibilityState === "visible") void again(); }, 20_000);
  document.getElementById("ags-retry")!.addEventListener("click", () => void again());
}
