import { expect, test, type Page } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login, operationIds, removeOperationsSince } from "./helpers";

async function apart(page: Page, sel: string) {
  const boxes = await page.locator(sel).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    expect(Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1, `${sel} #${i} overlaps #${j}`).toBe(false);
  }
}

/** The model is not reachable from the test server: the answer card it would return is played back here, pointing at a real field. */
async function fakeAdvisor(page: Page, ar: boolean) {
  // the live stream: the steps the Advisor took, without the answer — the page then asks the plain endpoint, which is
  // held back a moment so the live progress can be seen and checked
  await page.route("**/api/v1/assistant/chat/stream", async (route) => {
    const ev = [{ type: "think", turn: 0 },
      { type: "step", id: "1", tool: "compare_fields", field: null, state: "run" },
      { type: "step", id: "1", tool: "compare_fields", field: null, state: "done", finding: ar ? "الأضعف: Olive block A · NDVI 0.28" : "lowest: Olive block A · NDVI 0.28", as_of: "2026-11-16", kind: "farm", empty: false },
      { type: "step", id: "2", tool: "soil", field: "Olive block A", state: "run" },
      { type: "step", id: "2", tool: "soil", field: "Olive block A", state: "done", finding: "", as_of: "2026-10-12", kind: "farm", empty: false },
      { type: "step", id: "3", tool: "yield_classes", field: "Olive block A", state: "done", finding: "", as_of: null, kind: "farm", empty: true },
      { type: "step", id: "4", tool: "water_balance", field: "Olive block A", state: "run" }];
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: ev.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") });
  });
  await page.route("**/api/v1/assistant/chat", async (route) => {
    await new Promise((r) => setTimeout(r, 6000));
    // the same request's credentials read the account's fields
    const res = await route.fetch({ url: route.request().url().replace("/assistant/chat", "/fields"), method: "GET", postData: undefined });
    const f = (await res.json())[0];
    const card = {
      headline: ar ? `${f.name} هو الأضعف: NDVI ‏0.28 مقابل 0.71 لمتوسط المزرعة` : `${f.name} is the weakest: NDVI 0.28 vs 0.71 farm mean`,
      facts: [{ label: "NDVI", value: "0.28", note: ar ? "−0.09 خلال 30 يوماً" : "−0.09 in 30 days", tone: "bad" },
        { label: ar ? "ملوحة التربة" : "Soil EC", value: "6.2", unit: "dS/m", note: ar ? "فوق حد 4.0" : "over the 4.0 limit", tone: "warn" },
        { label: ar ? "ماء التربة" : "Soil water", value: "58", unit: "%", tone: "good" }],
      actions: [{ text: ar ? "زد الري 15% أسبوعين لغسيل الأملاح" : "Raise irrigation 15% for two weeks to leach salts", kind: "irrigation", field_id: f.id, field: f.name },
        { text: ar ? "افحص الجزء الشمالي الغربي" : "Scout the north-west part", kind: "task", op: "scouting", date: "2026-11-20", field_id: f.id, field: f.name },
        { text: ar ? "افتح الحقل على الخريطة" : "Open the field on the map", kind: "map", field_id: f.id, field: f.name }],
      missing: [ar ? "لا يوجد تحليل أوراق" : "No leaf analysis"],
      sources: [{ label: "Sentinel-2", date: "2026-11-06", kind: "farm" }, { label: ar ? "عينة تربة" : "Soil sample", date: "2026-10-12", kind: "farm" }, { label: "FAO", kind: "general" }],
      follow_ups: [ar ? "قارنه بالموسم الماضي" : "Compare with last season"], checked: true,
    };
    await route.fulfill({ json: { answer: card.headline, card, source: "ai", tools: ["compare_fields", "soil"], suggestions: card.follow_ups,
      used: [{ tool: "compare_fields", field: null, as_of: "2026-11-16", kind: "farm", empty: false }, { tool: "soil", field: f.name, as_of: "2026-10-12", kind: "farm", empty: false }] } });
  });
}

for (const ar of [false, true]) {
  test(`advisor (${ar ? "AR" : "EN"}): an answer is a card — headline, numbers, actions that act, missing data, sources; conversations and sources one tap away; nothing overlaps`, async ({ page }, info) => {
    const errors = collectErrors(page);
    await login(page);
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    await fakeAdvisor(page, ar);
    await page.goto(`${APP}/assistant`);
    const input = page.locator(".asst-input textarea");
    await expect(input).toBeVisible({ timeout: 20_000 });
    await input.fill(ar ? "أي حقل أضعف ولماذا؟" : "Which field is weakest and why?");
    await input.press("Enter");
    // while it works: one live line, the sources it read lighting up (the empty one struck through), a stop button
    const live = page.locator(".adv-live");
    await expect(live).toBeVisible({ timeout: 10_000 });
    await expect(live.locator(".adv-lchip")).toHaveCount(5);
    await expect(live.locator(".adv-lchip.is-done")).toHaveCount(2);
    await expect(live.locator(".adv-lchip.is-empty")).toHaveCount(1);
    await expect(live.locator(".adv-live-t")).toContainText(ar ? "ميزان المياه" : "Water balance");
    await expect(page.locator(".adv-stop")).toBeVisible();
    await apart(page, ".adv-live .adv-lchip");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/advisor-live-${info.project.name}-${ar ? "ar" : "en"}.png` });
    const card = page.locator(".adv-card").last();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator(".adv-head")).toContainText("0.28");
    await expect(card.locator(".adv-fact")).toHaveCount(3);
    await expect(card.locator(".adv-acts li")).toHaveCount(3);
    await expect(card.locator(".adv-miss")).toContainText(ar ? "ينقص" : "Missing");
    await expect(card.locator(".adv-chip.is-general")).toHaveCount(1);
    await expect(live).toHaveCount(0);
    // afterwards the steps fold to one line that opens to what each step found
    const trace = page.locator(".adv-trace-b").last();
    await expect(trace).toContainText(ar ? "3 مصادر" : "3 sources");
    await trace.click();
    await expect(page.locator(".adv-trace-list li")).toHaveCount(3);
    await expect(page.locator(".adv-trace-list")).toContainText("NDVI 0.28");
    await apart(page, ".adv-card .adv-fact");
    await apart(page, ".adv-card .adv-acts li > *");
    // the conversation has the whole page: past conversations open from the clock, sources are a tab
    await expect(page.locator(".adv-side")).toHaveCount(0);
    await page.locator(".adv-hist-btn").click();
    await expect(page.locator(".adv-hist-pop .adv-conv")).toHaveCount(1);
    await page.locator(".adv-hist-btn").click();
    await page.getByRole("tab", { name: ar ? "مصادر البيانات" : "Data sources" }).click();
    await expect(page.locator(".adv-ctx-pane .adv-ctx-list").first().locator("li")).toHaveCount(2);
    await page.getByRole("tab", { name: ar ? "المحادثة" : "Chat", exact: true }).click();
    await expectNoHorizontalScroll(page);
    const compose = await page.locator(".asst-compose").boundingBox();
    expect(compose!.y + compose!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/advisor-${info.project.name}-${ar ? "ar" : "en"}.png` });
    // the task button adds a planned operation; the map button opens the field
    const before = await operationIds(page);
    const ops = page.waitForResponse((r) => r.url().endsWith("/api/v1/operations") && r.request().method() === "POST");
    await card.locator(".adv-acts li").nth(1).locator(".adv-act-b").click();
    const made = await ops;
    expect(made.status()).toBe(201);
    await removeOperationsSince(page, before); // leave the demo farm as it was
    await expect(card.locator(".adv-act-b.is-done")).toHaveCount(1);
    await card.locator(".adv-acts li").nth(2).locator(".adv-act-b").click();
    await expect(page).toHaveURL(/\/fields\/[0-9a-f-]{36}/);
    expect(errors).toEqual([]);
  });
}

test("advisor voice: a spoken question is sent when the speaker stops and the answer is read aloud", async ({ page }) => {
  await login(page);
  await page.addInitScript(() => {
    // a fake microphone that hears one question, and a speaker that records what it says
    const w = window as unknown as Record<string, unknown>;
    w.__said = [] as string[];
    class FakeSR {
      lang = ""; interimResults = false; continuous = false;
      onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
      start() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: "Which field is weakest and why?" }]] }); this.onend?.(); }, 300); }
      stop() { this.onend?.(); }
    }
    w.SpeechRecognition = FakeSR; w.webkitSpeechRecognition = FakeSR;
    const synth = { speaking: false, cancel() {}, getVoices: () => [], speak(u: { text: string; onend?: () => void }) { (w.__said as string[]).push(u.text); setTimeout(() => u.onend?.(), 50); } };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = function (this: { text: string }, t: string) { this.text = t; } as unknown;
  });
  await fakeAdvisor(page, false);
  await page.goto(`${APP}/assistant`);
  await page.getByRole("button", { name: "Talk to the advisor" }).click();
  await expect(page.locator(".asst-msg.user, .asst-msg.is-user").or(page.getByText("Which field is weakest and why?")).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".adv-card").last()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => ((window as unknown as { __said: string[] }).__said ?? []).join(" | ")), { timeout: 10_000 }).toContain("weakest");
});
