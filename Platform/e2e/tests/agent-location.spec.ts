import { expect, test, type Page } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";

type F = { id: string; name: string; location_id: string; bbox: [number, number, number, number] };

async function fields(page: Page): Promise<F[]> {
  return page.evaluate(async () => {
    const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
    const s = raw ? JSON.parse(raw) : null;
    const r = await fetch("/api/v1/fields", { headers: s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {} });
    return r.json();
  });
}

/** The agent's answer as the server streams it: a card about one location (the model itself is not needed here). */
async function stubAgent(page: Page, f: F, ar: boolean) {
  await page.route(/\/api\/v1\/assistant\/chat\/stream/, async (route) => {
    const card = {
      headline: ar ? `${f.name} (${f.location_id}): الغطاء النباتي ينخفض` : `${f.name} (${f.location_id}): vegetation is falling`,
      facts: [], actions: [], missing: [], sources: [{ label: "NDVI", date: "2026-11-20", kind: "farm" }],
      locations: [{ location_id: f.location_id, field_id: f.id, name: f.name, bbox: f.bbox }],
      confidence: { level: "medium", reason: ar ? "صورة NDVI قبل 8 أيام" : "NDVI image from 8 days ago" },
    };
    const ev = { type: "answer", answer: card.headline, source: "ai", suggestions: [], card, used: [] };
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify(ev)}\n\n` });
  });
}

// Location ID on the field list and page; the agent's answer names its locations, says how sure it is, docks beside the
// map on a wide screen without covering the map tools, and a location chip takes the map to the field.
for (const lang of ["en", "ar"] as const) {
  test(`agent: Location ID, map link, confidence (${lang})`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const ar = lang === "ar";
    const T = (en: string, a: string) => (ar ? a : en);
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript((l) => { localStorage.setItem("ags.lang", l); localStorage.removeItem("ags.advisor.convs"); }, lang);
    const all = await fields(page);
    const f = all.find((x) => x.location_id) as F;
    expect(f.location_id).toMatch(/^LOC-\d{4,}$/);
    await stubAgent(page, f, ar);

    await page.goto(`${APP}/fields/${f.id}`);
    await expect(page.locator(".fdx-loc").first()).toHaveText(f.location_id, { timeout: 30000 });
    await page.keyboard.press("Escape");
    if (info.project.name === "desktop") await expect(page.locator(".wx-loc", { hasText: f.location_id }).first()).toBeVisible();

    // the launcher floats over the map on desktop and tablet; on phones the Advisor is in the bottom bar, so open it directly
    if (await page.locator(".asst-fab").isVisible()) await page.locator(".asst-fab").click();
    else await page.evaluate(() => window.dispatchEvent(new CustomEvent("ags:assistant", { detail: "" })));
    const chat = page.locator(".asst--pop");
    await expect(chat).toBeVisible();
    if (info.project.name === "desktop") {
      // docked at the map's end edge; the map tools step to its side
      const c = (await chat.boundingBox())!, vw = page.viewportSize()!.width;
      const tools = (await page.locator(".gis-map-tools").first().boundingBox())!;
      if (ar) expect(c.x).toBeLessThanOrEqual(1); else expect(Math.round(c.x + c.width)).toBe(vw);
      expect(tools.x + tools.width <= c.x || tools.x >= c.x + c.width, "the map tools stay clear of the conversation").toBe(true);
    }
    await chat.locator("textarea, input[type=text]").first().fill(T("Why is it falling?", "لماذا ينخفض؟"));
    await chat.locator(".asst-send").click();
    const loc = chat.locator(".adv-loc", { hasText: f.location_id });
    await expect(loc).toBeVisible();
    await expect(chat.locator(".adv-conf.is-medium")).toContainText(T("Medium confidence", "ثقة متوسطة"));
    await loc.click();
    await expect(page).toHaveURL(new RegExp(`/fields/${f.id}`));
    await expect(page.locator(".wx-reopen")).toBeVisible(); // the field stays selected and the map shows it
    await page.screenshot({ path: `test-results/agent-${lang}-${info.project.name}.png` });
    expect(errors).toEqual([]);
  });
}
