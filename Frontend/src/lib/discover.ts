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

async function reachable(base: string): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/v1/auth/me`, { signal: AbortSignal.timeout(12_000) });
    return r.status < 500;
  } catch { return false; }
}

/** Sets window.__AGS_API__ to a server that answers; false when none does. */
export async function discoverApi(): Promise<boolean> {
  try {
    for (const url of await announced()) {
      if (await reachable(url)) { (window as { __AGS_API__?: string }).__AGS_API__ = url.replace(/\/$/, ""); return true; }
    }
  } catch { /* channel unreachable */ }
  return false;
}

/** Shown when no server answers: plain DOM, the app itself has not loaded. */
export function showOffline(retry: () => void): void {
  const root = document.getElementById("root")!;
  root.innerHTML = `<div style="min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,sans-serif;background:#fafafa;color:#171717">
    <div style="max-width:420px">
      <h1 style="font-weight:500;font-size:28px;margin:0 0 12px">AgroSyntra</h1>
      <p style="color:#525252;line-height:1.55;margin:0 0 24px">The AgroSyntra server is not reachable right now. Open AgroSyntra on the computer (or wait for the cloud server to start), then try again.</p>
      <button id="ags-retry" style="height:44px;padding:0 20px;border:0;border-radius:10px;background:#17824B;color:#fff;font-size:15px">Try again</button>
      <a href="?demo=1" style="margin-inline-start:16px;color:#17824B;font-size:15px">Open the demo</a>
    </div></div>`;
  document.getElementById("ags-retry")!.addEventListener("click", retry);
}
