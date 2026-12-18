import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

/**
 * Design guard for every page, on desktop, tablet and phone, in English (light) and Arabic (dark):
 * no sideways page scroll, no text under 11 px, readable contrast (WCAG AA: 4.5:1, 3:1 for large text) and a
 * name on every control. Map overlays are left out: their text sits on imagery, not on a solid surface.
 */
const ROUTES = ["/dashboard", "/manage", "/assistant", "/planning", "/planning/schedule", "/rotation", "/operations", "/trials",
  "/sensors", "/analytics", "/integrations", "/team", "/billing", "/settings"];
const MODES = [{ lang: "en", theme: "light" }, { lang: "ar", theme: "dark" }] as const;

for (const m of MODES) {
  test(`pages meet the design rules (${m.lang}, ${m.theme})`, async ({ page }) => {
    test.setTimeout(240_000);
    await login(page);
    await page.addInitScript((mm) => { localStorage.setItem("ags.lang", mm.lang); localStorage.setItem("ags.theme", mm.theme); }, m);
    const problems: string[] = [];
    for (const r of ROUTES) {
      await page.goto(`${APP}${r}`);
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(600);
      const found = await page.evaluate(() => {
        const out: string[] = [];
        if (document.documentElement.scrollWidth - window.innerWidth > 1) out.push("page scrolls sideways");
        const skip = (el: Element) => !!el.closest(".maplibregl-map, .gis-map, svg, [data-ltr], .ix-legend, .cr-crop, .pl-areabar, .ndvi-pill, .sr-only");
        const vis = (el: Element) => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.3 && b.width > 0 && b.height > 0; };
        const rgb = (c: string) => { const m = /^rgba?\(([^)]+)\)$/.exec(c); if (!m) return null; const v = m[1].split(",").map(Number); return v.length === 3 || v[3] === 1 ? v.slice(0, 3) : v[3] > 0.9 ? v.slice(0, 3) : v[3] === 0 ? "clear" : null; };
        const lum = (v: number[]) => { const f = (x: number) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(v[0]) + 0.7152 * f(v[1]) + 0.0722 * f(v[2]); };
        const bg = (el: Element): number[] | null => { for (let p: Element | null = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c === null) return null; if (c !== "clear") return c as number[]; } return [255, 255, 255]; };
        const seen = new Set<string>();
        for (const el of document.querySelectorAll("body *")) {
          if (!vis(el) || skip(el) || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
          const s = getComputedStyle(el); const text = el.textContent!.trim().slice(0, 30); const size = parseFloat(s.fontSize);
          if (size > 0 && size < 10.95) { const k = `text under 11px: "${text}" ${size}px`; if (!seen.has(k)) { seen.add(k); out.push(k); } }
          const fg = rgb(s.color); const b = bg(el);
          if (!fg || fg === "clear" || !b) continue;
          const l1 = lum(fg as number[]), l2 = lum(b); const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const large = size >= 18.6 || (size >= 14 && +s.fontWeight >= 700);
          if (cr < (large ? 3 : 4.5) - 0.05) { const k = `contrast ${cr.toFixed(2)}: "${text}" (${(el as HTMLElement).className})`; if (!seen.has(k)) { seen.add(k); out.push(k); } }
        }
        for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role=button]")) {
          if (!vis(el) || el.closest(".maplibregl-map")) continue;
          if (!(el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim() || el.querySelector("img[alt]:not([alt=''])"))) out.push(`control without a name: ${el.outerHTML.slice(0, 80)}`);
        }
        return out.slice(0, 12);
      });
      problems.push(...found.map((f) => `${r}: ${f}`));
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}
