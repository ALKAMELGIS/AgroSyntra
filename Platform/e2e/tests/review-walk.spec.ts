import { test, type Page } from "@playwright/test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { APP, login } from "./helpers";

// One-off review walk: every route as the platform admin and as an ordinary user, at the project's viewport.
// Collects page errors, console errors, API 4xx/5xx and sideways scroll. Writes <tmp>/ags-review-<project>.json and a screenshot per page. Run on its own: REVIEW=1 npx playwright test review-walk
const ROUTES = ["/dashboard", "/home", "/fields", "/analytics", "/operations", "/planning", "/rotation", "/manage", "/greenhouses",
  "/fleet", "/sensors", "/locations", "/trials", "/models", "/integrations", "/team", "/billing", "/settings", "/guide", "/assistant"];
const ADMIN = ["/admin", "/admin/overview", "/admin/users", "/admin/organizations", "/admin/plans", "/admin/subscriptions", "/admin/invoices",
  "/admin/payments", "/admin/usage", "/admin/audit", "/admin/errors", "/admin/settings"];

type Row = { actor: string; route: string; finalUrl: string; errors: string[]; api: string[]; overflow: number; empty: boolean };

async function walk(page: Page, actor: string, routes: string[], out: Row[], shots: string) {
  for (const route of routes) {
    const errors: string[] = []; const api: string[] = [];
    const onErr = (e: Error) => errors.push(`pageerror: ${e.message.slice(0, 200)}`);
    const onCon = (m: any) => { if (m.type() === "error" && !/Failed to load resource|ERR_|Failed to fetch|React Router Future|GL Driver|DevTools|tile|arcgisonline|sentinel|open-meteo/i.test(m.text())) errors.push(m.text().slice(0, 200)); };
    const onRes = (r: any) => { const u = r.url(); if (u.includes("/api/") && r.status() >= 400) api.push(`${r.status()} ${r.request().method()} ${u.replace(/^https?:\/\/[^/]+/, "").slice(0, 120)}`); };
    page.on("pageerror", onErr); page.on("console", onCon); page.on("response", onRes);
    await page.goto(`${APP}${route}`).catch((e) => errors.push(`goto: ${e.message.slice(0, 120)}`));
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(800);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const empty = await page.evaluate(() => (document.querySelector("#root")?.textContent ?? "").trim().length < 20);
    await page.screenshot({ path: `${shots}/${actor}${route.replace(/\//g, "_")}.png` }).catch(() => {});
    out.push({ actor, route, finalUrl: page.url().replace(APP, ""), errors, api, overflow, empty });
    page.off("pageerror", onErr); page.off("console", onCon); page.off("response", onRes);
  }
}

test("review walk", async ({ page, request }, info) => {
  test.skip(!process.env.REVIEW, "a long walk: REVIEW=1 npx playwright test review-walk");
  test.setTimeout(600_000);
  const shots = path.join(os.tmpdir(), `ags-review-${info.project.name}`); fs.mkdirSync(shots, { recursive: true });
  const out: Row[] = [];
  await login(page);
  await walk(page, "admin", [...ROUTES, ...ADMIN], out, shots);

  // an ordinary grower: a fresh account, owner of its own farm, not a platform admin
  const email = `review-${Date.now()}@example.com`; const pw = "Str0ng-pass-123";
  const reg = await request.post(`${APP}/api/v1/auth/register`, { data: { email, password: pw, full_name: "Review Grower", org_name: "Review Farm" } });
  const p2 = await page.context().browser()!.newPage({ viewport: page.viewportSize()! });
  await p2.addInitScript(() => localStorage.setItem("ags.lang", "en"));
  await p2.goto(`${APP}/login`);
  await p2.getByLabel("Email").fill(email);
  await p2.getByLabel("Password", { exact: true }).fill(pw);
  await p2.getByRole("button", { name: "Login" }).click();
  await p2.waitForURL(/dashboard|fields|home|onboard/, { timeout: 15000 }).catch(() => {});
  out.push({ actor: "user", route: "(register)", finalUrl: p2.url().replace(APP, ""), errors: reg.ok() ? [] : [`register ${reg.status()}`], api: [], overflow: 0, empty: false });
  await walk(p2, "user", [...ROUTES, ...ADMIN], out, shots);
  fs.writeFileSync(path.join(os.tmpdir(), `ags-review-${info.project.name}.json`), JSON.stringify(out, null, 1));
});
