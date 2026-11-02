/**
 * Demo mode (?demo=1): the real AgroSyntra app, running on data recorded from a demo workspace.
 * - storage is kept in memory, so a demo inside the public site never touches a real session on the same origin
 * - every /api/ call is answered from /demo/manifest.json + /demo/<file>; tiles, charts and reports are real responses
 * - writes are refused politely: nothing leaves the browser
 */
type Entry = { m: string; p: string; q: string; b?: string; f: string; t: string; s: number };

const BASE = `${import.meta.env.BASE_URL}demo/`;
let entries: Entry[] = [];

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

/** Same normalisation the recorder used: sorted query, volatile params dropped. */
export function normQuery(search: string) {
  const sp = new URLSearchParams(search);
  const keep = [...sp.entries()].filter(([k]) => !["_", "t", "ts", "nocache"].includes(k)).sort(([a], [b]) => a.localeCompare(b));
  return keep.map(([k, v]) => `${k}=${v}`).join("&");
}

export function hashBody(s: string) { // small stable hash for POST bodies
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

function pick(method: string, path: string, query: string, body: string | undefined) {
  const same = entries.filter((e) => e.m === method && e.p === path);
  if (!same.length) return null;
  if (body !== undefined) { const b = hashBody(body); const hit = same.find((e) => e.b === b); if (hit) return hit; }
  const exact = same.find((e) => e.q === query);
  if (exact) return exact;
  // closest query: most shared parameters
  const want = new Set(query.split("&"));
  return same.map((e) => [e, e.q.split("&").filter((x) => want.has(x)).length] as const).sort((a, b) => b[1] - a[1])[0][0];
}

export async function install() {
  const params = new URLSearchParams(location.search);
  (window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__ = true;
  const store = memoryStorage();
  try { Object.defineProperty(window, "localStorage", { value: store, configurable: true }); } catch { /* keep the real one */ }
  store.setItem("ags.session", JSON.stringify({ access_token: "demo", refresh_token: "demo", org_id: params.get("org") ?? undefined }));
  store.setItem("ags.theme", params.get("theme") === "dark" ? "dark" : "light");
  store.setItem("ags.lang", params.get("lang") === "ar" ? "ar" : "en");
  document.documentElement.dataset.demo = "1";
  // inside a device frame the document itself never scrolls sideways (focus or scrollIntoView could shift it)
  const pin = () => { if (scrollX || scrollY) scrollTo(0, 0); const r = document.scrollingElement; if (r && r.scrollLeft) r.scrollLeft = 0; };
  addEventListener("scroll", pin, { passive: true });
  const style = document.createElement("style");
  style.textContent = "html,body{overflow:hidden!important;overscroll-behavior:none}";
  document.head.appendChild(style);
  (window as { __AGS_DEMO_MISS__?: string[] }).__AGS_DEMO_MISS__ = [];

  const realFetch = window.fetch.bind(window);
  try { entries = (await (await realFetch(`${BASE}manifest.json`)).json()) as Entry[]; } catch { entries = []; }
  const orgEntry = entries.find((e) => e.p === "/api/v1/auth/me");
  if (orgEntry && !params.get("org")) {
    try {
      const me = await (await realFetch(BASE + orgEntry.f)).json();
      const org = me?.memberships?.[0]?.org_id;
      if (org) store.setItem("ags.session", JSON.stringify({ access_token: "demo", refresh_token: "demo", org_id: org }));
    } catch { /* fine without */ }
  }

  // <img src="/api/..."> (thumbnails) bypasses fetch: point those at the recorded files directly
  const fixtureUrl = (raw: string) => {
    const u = new URL(raw, location.href);
    if (!u.pathname.includes("/api/")) return raw;
    const hit = pick("GET", u.pathname.slice(u.pathname.indexOf("/api/")), normQuery(u.search), undefined);
    return hit ? BASE + hit.f : raw;
  };
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  if (srcDesc?.set && srcDesc.get) {
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true, enumerable: true,
      get() { return srcDesc.get!.call(this); },
      set(v: string) { srcDesc.set!.call(this, fixtureUrl(String(v))); },
    });
  }
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name: string, value: string) {
    return setAttr.call(this, name, this instanceof HTMLImageElement && name === "src" ? fixtureUrl(String(value)) : value);
  };

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url, location.href);
    if (!url.pathname.includes("/api/")) return realFetch(input, init);
    const path = url.pathname.slice(url.pathname.indexOf("/api/"));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const body = typeof init?.body === "string" ? init.body : undefined;
    const hit = pick(method, path, normQuery(url.search), body);
    if (hit) {
      const r = await realFetch(BASE + hit.f);
      return new Response(await r.arrayBuffer(), { status: hit.s, headers: { "Content-Type": hit.t } });
    }
    (window as { __AGS_DEMO_MISS__?: string[] }).__AGS_DEMO_MISS__?.push(`${method} ${path}?${url.search}`);
    if (method !== "GET") return Response.json({ detail: "This is a live demo: changes aren't saved." }, { status: 409 });
    return Response.json({ detail: "Not in the demo" }, { status: 404 });
  };
}
