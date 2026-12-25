import { expect, type Page } from "@playwright/test";

export const APP = process.env.APP_URL ?? "http://127.0.0.1:5173";
export const SITE = process.env.SITE_URL ?? "http://127.0.0.1:5174";

/** Console errors that are about the app, not about blocked third-party tiles in a sandbox. */
export function collectErrors(page: Page) {
  const errors: string[] = [];
  const ignore = /Failed to load resource|ERR_TUNNEL|ERR_CONNECTION|Failed to fetch|React Router Future|GL Driver|DevTools/;
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !ignore.test(m.text())) errors.push(m.text()); });
  return errors;
}

export async function login(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("ags.lang", "en");
    // the tests were written with the field list open and NDVI filling; the app's own first-visit default is NDWI with the list closed
    if (localStorage.getItem("ags.ws.listOpen.v2") == null) localStorage.setItem("ags.ws.listOpen.v2", "true");
    if (localStorage.getItem("ags.ix.contrast.v5") == null) localStorage.setItem("ags.ix.contrast.v5", "true");
    if (localStorage.getItem("ags.ws.fill.v6") == null) localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: true }));
  });
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.getByRole("button", { name: "Login" }).click();
  // every sign-in lands on the dashboard; the tests start from the field map
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/fields`);
}

/** No sideways scrolling of the page itself. */
export async function expectNoHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, "page scrolls horizontally").toBeLessThanOrEqual(1);
}

/** Every visible button and link has a name a screen reader can read. */
export async function expectNamedControls(page: Page) {
  const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a[href], [role=button]")]
    .filter((el) => el.offsetParent !== null)
    .filter((el) => !(el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim() || el.querySelector("img[alt]:not([alt=''])")))
    .map((el) => el.outerHTML.slice(0, 120)));
  expect(unnamed, "controls without an accessible name").toEqual([]);
}

/** Images carry alt text (empty alt only for decoration). */
export async function expectImageAlts(page: Page) {
  const missing = await page.evaluate(() => [...document.images].filter((i) => !i.hasAttribute("alt")).map((i) => i.src.slice(-60)));
  expect(missing, "images without alt").toEqual([]);
}

/** The ids of the farm's operations now: give them to `removeOperationsSince` when the test ends, so the jobs a test
 *  plans or records are taken out again and the demo farm does not fill with copies, run after run. */
export async function operationIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
    const s = raw ? JSON.parse(raw) : null;
    const r = await fetch("/api/v1/operations", { headers: s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {} });
    return r.ok ? ((await r.json()) as { id: string }[]).map((o) => o.id) : [];
  });
}

export async function removeOperationsSince(page: Page, before: string[]) {
  await page.evaluate(async (keep) => {
    const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
    const s = raw ? JSON.parse(raw) : null;
    const h: Record<string, string> = s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {};
    const r = await fetch("/api/v1/operations", { headers: h });
    if (!r.ok) return;
    const old = new Set(keep);
    for (const o of (await r.json()) as { id: string }[]) if (!old.has(o.id)) await fetch(`/api/v1/operations/${o.id}`, { method: "DELETE", headers: h });
  }, before);
}
