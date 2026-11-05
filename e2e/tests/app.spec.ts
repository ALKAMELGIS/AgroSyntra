import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll, login } from "./helpers";

const PAGES = ["/fields", "/fleet", "/operations", "/trials", "/analytics", "/assistant", "/team", "/billing", "/settings"];

test.describe("web app", () => {
  test("sign-in page is clean and usable", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(`${APP}/login`);
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNamedControls(page);
    expect(errors).toEqual([]);
  });

  test("every page loads without errors or sideways scroll", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page);
    for (const path of PAGES) {
      await page.goto(`${APP}${path}`);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expectNoHorizontalScroll(page);
      await expectNamedControls(page);
      await expectImageAlts(page);
    }
    expect(errors).toEqual([]);
  });

  test("field page: open a field and walk its tabs", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page);
    await page.getByText("Pivot 1", { exact: true }).first().click();
    const tabs = page.locator(".fdx-tabs [role=tab]");
    await expect(tabs.first()).toBeAttached();
    const n = await tabs.count();
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).evaluate((el: HTMLElement) => el.click());
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
    }
    expect(errors).toEqual([]);
  });

  test("operations: search narrows the table", async ({ page }) => {
    await login(page);
    await page.goto(`${APP}/operations`);
    const rows = page.locator(".table tbody tr.clickable");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    await page.getByRole("searchbox").fill("zzzz-no-match");
    await expect(page.getByText("Nothing matches your search.")).toBeVisible();
    await page.getByRole("searchbox").press("Escape");
    await expect(rows).toHaveCount(all);
  });

  test("settings: section nav jumps to the section", async ({ page }) => {
    await login(page);
    await page.goto(`${APP}/settings`);
    await page.locator(".settings-nav").getByText("Password").click();
    await expect(page.locator("#password")).toBeInViewport();
  });

  test("theme toggle switches to the black theme", async ({ page }, info) => {
    test.skip(info.project.name === "phone", "the theme button lives in the More sheet on phones");
    await login(page);
    await page.getByRole("button", { name: /theme/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});

test("Arabic: the field page sits beside the field list, not over it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "side by side only on wide screens");
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "ar"); });
  await page.goto(`${APP}/login`);
  await page.locator("input[type=email]").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.locator("input[type=password]").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.locator("button[type=submit]").click();
  await page.waitForURL(/\/fields/);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await expect(page.locator(".wx-detail")).toBeVisible();
  const list = await page.locator(".wx-explorer").boundingBox();
  const panel = await page.locator(".wx-detail").boundingBox();
  expect(list && panel && panel.x + panel.width <= list.x + 1, "panel overlaps the list").toBeTruthy();
});

test("Ctrl+K opens search and jumps to a field", async ({ page }) => {
  await login(page);
  await page.goto(`${APP}/operations`);
  await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
  await page.keyboard.press("Control+K");
  const box = page.getByRole("dialog", { name: "Search" });
  await expect(box).toBeVisible();
  await box.getByRole("combobox").fill("pivot");
  await expect(box.getByRole("option").first()).toContainText(/pivot/i);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/fields\/[0-9a-f-]+/, { timeout: 15000 });
});

test("the farm assistant answers from the farm's data", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Ask the farm assistant" }).click();
  const panel = page.getByRole("dialog", { name: "Farm assistant" });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "What needs my attention today?" }).click();
  await expect(panel.locator(".asst-msg.assistant").last()).toContainText(/Today on your farm|Nothing urgent|no fields/i, { timeout: 20000 });
  await panel.getByLabel("Message").fill("Is the weather good for spraying?");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".asst-msg.assistant")).toHaveCount(2, { timeout: 20000 });
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("spectral lab computes a composite and an index for a field", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page (tabs beside the map) is a desktop layout");
  await login(page);
  await page.locator(".wx-row, [data-field-id]").first().click();
  await page.getByRole("tab", { name: "Spectral lab" }).click();
  await expect(page.getByText("All 12 Sentinel-2 L2A bands", { exact: false })).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "True colour" }).click();
  await expect(page.locator(".sl-meta")).toContainText("EPSG:", { timeout: 20000 });
  await page.getByRole("button", { name: "Index", exact: true }).click();
  await page.getByRole("listitem").filter({ hasText: "NDMI" }).click();
  await expect(page.locator(".sl-stats")).toContainText("Mean", { timeout: 20000 });
});

test("field data: an EC survey becomes a map of the field", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page is a desktop layout");
  await login(page);
  await page.getByText("Palm block A").first().click();
  await page.getByRole("tab", { name: "Data" }).click();
  await page.getByRole("button", { name: /Electrical conductivity/ }).click();
  await page.locator(".ly-drop input[type=file]").setInputFiles(require("path").join(__dirname, "..", "fixtures", "veris_palm_block_a.txt"));
  await expect(page.getByText("EC_SH", { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: /Create .*map/ }).click();
  await expect(page.locator(".ly-card").first()).toContainText("mS/m", { timeout: 30000 });
  // classify it into 5 vector zones
  const card = page.locator(".ly-card").first();
  await card.getByRole("radio", { name: "5" }).click();
  await card.getByRole("button", { name: "Draw 5 zones" }).click();
  await expect(card.locator(".ly-classes tbody tr")).toHaveCount(5, { timeout: 30000 });
  await expect(card.getByRole("button", { name: "Shapefile" })).toBeVisible();
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/zones-5.png` });
  await card.getByRole("radio", { name: "3" }).click();
  await card.getByRole("button", { name: "Draw 3 zones" }).click();
  await expect(card.locator(".ly-classes tbody tr")).toHaveCount(3, { timeout: 30000 });
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/zones-3.png` });
  await card.getByRole("button", { name: "Delete 3 zones" }).click();
  await card.getByRole("radio", { name: "5" }).click();
  await card.getByRole("button", { name: "Delete 5 zones" }).click();
  await page.getByRole("button", { name: /Delete Soil EC/ }).first().click();
  await page.getByRole("button", { name: "Delete", exact: true }).last().click();
});
