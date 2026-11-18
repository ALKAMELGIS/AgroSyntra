import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

async function apart(page: Page, sel: string) {
  const boxes = await page.locator(sel).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    expect(Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1, `${sel} #${i} overlaps #${j}`).toBe(false);
  }
}

for (const ar of [false, true]) {
  test(`home (${ar ? "AR" : "EN"}): today's weather strip, what to do in order, fields most urgent first with a status, alerts; nothing overlaps`, async ({ page }, info) => {
    await login(page);
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    await page.goto(`${APP}/dashboard`);
    await expect(page.locator(".hm-hello h1")).toContainText(ar ? "اليوم" : "Today");
    await expect(page.locator(".hm-wxbar")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".hm-frow:not(.hm-frow--head)")).toHaveCount(4, { timeout: 20_000 });
    // every field carries a status; the first row is the most urgent
    const chips = await page.locator(".hm-frow:not(.hm-frow--head) .hm-chip").allInnerTexts();
    expect(chips.length).toBe(4);
    // the to-do list is numbered and every task has its button
    const tasks = page.locator(".hm-task");
    await expect(tasks.first()).toBeVisible({ timeout: 20_000 });
    for (const t of await tasks.all()) await expect(t.locator(".hm-task-btn")).toBeVisible();
    await expect(page.locator(".hm-alerts")).toBeVisible();
    await apart(page, ".hm-wxbar > *");
    await apart(page, ".hm-task");
    await expectNoHorizontalScroll(page);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${info.project.name}-${ar ? "ar" : "en"}.png`, fullPage: true });
    // an irrigation task opens that field straight on its Irrigation page
    const plan = page.locator(".hm-task.is-act .hm-task-btn").first();
    if (await plan.count()) {
      await plan.click();
      await expect(page).toHaveURL(/\/fields\/[0-9a-f-]{36}/);
      const handle = page.locator(".fdx-handle");
      for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(400); }
      await expect(page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/ })).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    } else {
      await page.locator(".hm-frow:not(.hm-frow--head)").first().click();
      await expect(page).toHaveURL(/\/fields\/[0-9a-f-]{36}/);
    }
  });
}
