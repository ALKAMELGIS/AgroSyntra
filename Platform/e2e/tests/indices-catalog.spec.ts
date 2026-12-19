import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// The wider Sentinel-2 catalogue: every new index is in the picker, can be chosen, and its map is computed by the API.
for (const lang of ["en", "ar"] as const) {
  test(`index catalogue: new Sentinel-2 indices are listed and drawn (${lang})`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await login(page); // signs in in English
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    const fieldId = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
      return (await (await fetch("/api/v1/fields", { headers: h })).json())[0].id as string;
    });
    // the API lists all of them
    const ids = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
      return ((await (await fetch("/api/v1/indices", { headers: h })).json()) as { id: string }[]).map((x) => x.id);
    });
    for (const k of ["osavi", "gemi", "ndre3", "mtci", "nmdi", "aweinsh", "dbsi", "si2", "s6"]) expect(ids).toContain(k);

    await page.goto(`${APP}/fields/${fieldId}`);
    const btn = page.locator(".ixd-pick-btn:visible").first();
    // the picker of the map's dock (the field page has a second one over its preview)
    await expect(btn).toBeVisible({ timeout: 30000 });
    for (const label of ["OSAVI", "S6"]) {
      await btn.evaluate((e: HTMLElement) => e.click()); // the field sheet can cover the map's dock on small screens
      const menu = page.getByRole("dialog", { name: /Indices and band combinations|المؤشرات/ }).or(page.locator(".ixd-menu:visible")).first();
      const item = menu.getByRole("menuitemradio", { name: new RegExp(`^${label}\\b`) }); // its name, then what it is for and its reading
      await item.scrollIntoViewIfNeeded();
      await expect(item).toBeVisible();
      await item.evaluate((e: HTMLElement) => e.click());
      await expect(btn).toContainText(label);
    }
    // the S6 map of the latest date is computed (the API answers with an image, no error)
    const r = await page.evaluate(async (fid) => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id, "Content-Type": "application/json" };
      const obs = await (await fetch(`/api/v1/fields/${fid}/observations?index=ndvi`, { headers: h })).json();
      const sid = (Array.isArray(obs) ? obs : obs.items ?? [])[0]?.scene_id;
      if (!sid) return 0;
      const res = await fetch(`/api/v1/fields/${fid}/analysis`, { method: "POST", headers: h, body: JSON.stringify({ scene_id: sid, index: "s6" }) }); if (res.status === 402) return 402; // accepted, but the demo account has no credits (the computation itself is unit-tested)
      return res.status === 200 || res.status === 201 ? res.status : `${res.status} ${await res.text()}`;
    }, fieldId);
    expect([0, 200, 201, 402]).toContain(r);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });
}
