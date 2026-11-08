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
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); });
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  // phones land on Home, wider screens on the field map; the tests start from the field map
  await page.waitForURL(/\/(fields|home)/);
  if (page.url().includes("/home")) await page.goto(`${APP}/fields`);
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
