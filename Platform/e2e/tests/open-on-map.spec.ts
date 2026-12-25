import { expect, test } from "@playwright/test";
import { login, APP } from "./helpers";

test("opening the app afresh on an old field address starts on the farm map; a link with a query still opens the field", async ({ page, context }) => {
  await login(page);
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return Array.isArray(j) ? j : j.items;
  });
  const id = fields.find((x: { name: string }) => x.name === "Pivot 1").id;
  // inside a session the field address opens the field
  await page.goto(`${APP}/fields/${id}`);
  await expect(page).toHaveURL(new RegExp(`/fields/${id}`));
  // a new tab (a fresh open): the same address starts on the map, no field page
  const tab = await context.newPage();
  await tab.goto(`${APP}/fields/${id}`);
  await expect(tab).toHaveURL(/\/fields$/, { timeout: 20000 });
  // an alert's link (?open=1) is an explicit request: it opens the field, even in a fresh tab
  const tab2 = await context.newPage();
  await tab2.goto(`${APP}/fields/${id}?open=1`);
  await tab2.waitForTimeout(1500);
  await expect(tab2).toHaveURL(new RegExp(`/fields/${id}`));
});
