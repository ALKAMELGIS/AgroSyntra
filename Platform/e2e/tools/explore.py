"""Usage: APP_URL=… DEMO_EMAIL=… DEMO_PASSWORD=… [FIELD_ID=…] python3 explore.py [en|ar] [light|dark] [phone375,landscape,tablet,desktop]

Exploratory pass over every screen (ARTEMIS-style 'use it like a person', run with Playwright on the web app):
each page at small phone, phone landscape, tablet and desktop, light + dark, Arabic, reduced motion. Records console
errors, crashes, failed API calls, horizontal scroll, elements leaving the screen, tap targets under 44 px (touch
layouts), and controls without an accessible name."""
import json, sys
from playwright.sync_api import sync_playwright

import os

APP = os.environ.get("APP_URL", "http://127.0.0.1:5173")
EMAIL, PASSWORD = os.environ.get("DEMO_EMAIL", ""), os.environ.get("DEMO_PASSWORD", "")
FIELD = os.environ.get("FIELD_ID", "")
PAGES = ["/home", "/fields", *([f"/fields/{FIELD}", f"/manage/{FIELD}"] if FIELD else []), "/manage", "/rotation",
         "/operations", "/trials", "/analytics", "/fleet", "/sensors", "/assistant", "/assistant/camera", "/integrations", "/team", "/billing", "/settings"]
VIEWS = {"phone375": dict(width=375, height=740), "landscape": dict(width=812, height=375), "tablet": dict(width=820, height=1180), "desktop": dict(width=1440, height=900)}
AUDIT = r"""() => {
  const out = { hscroll: document.documentElement.scrollWidth - window.innerWidth, offscreen: [], small: [], unnamed: [] };
  const W = window.innerWidth;
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  for (const e of document.querySelectorAll('button, a[href], input, select, textarea, [role=button], [role=tab]')) {
    if (!vis(e) || e.closest('.maplibregl-ctrl-attrib, [aria-hidden=true], .ixd-strip')) continue;
    const r = e.getBoundingClientRect();
    const name = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('title') || e.getAttribute('placeholder') || (e.labels && e.labels[0] && e.labels[0].textContent) || '').trim();
    const id = (e.className && String(e.className).split(' ')[0]) || e.tagName.toLowerCase();
    if (r.right > W + 1 || r.left < -1) out.offscreen.push(id + ':' + name.slice(0, 30));
    if (matchMedia('(pointer: coarse)').matches && (r.width < 40 || r.height < 40) && !['INPUT','TEXTAREA'].includes(e.tagName) && e.type !== 'checkbox' && e.type !== 'radio') out.small.push(id + ':' + name.slice(0, 24) + ` ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (!name && e.type !== 'hidden' && e.type !== 'file') out.unnamed.push(id);
  }
  for (const k of ['offscreen', 'small', 'unnamed']) out[k] = [...new Set(out[k])].slice(0, 60);
  return out;
}"""

def main(lang="en", theme="light", only=None):
    rep = {}
    with sync_playwright() as p:
        b = p.chromium.launch()
        for vname, vp in VIEWS.items():
            if only and vname not in only: continue
            touch = vname != "desktop"
            ctx = b.new_context(viewport=vp, has_touch=touch, is_mobile=vname in ("phone375", "landscape"), reduced_motion="reduce")
            ctx.add_init_script(f"localStorage.setItem('ags.lang','{lang}');localStorage.setItem('ags.theme','{theme}');")
            pg = ctx.new_page()
            errs, bad = [], []
            pg.on("console", lambda m: errs.append(m.text[:160]) if m.type == "error" and "TUNNEL" not in m.text and "net::ERR" not in m.text else None)
            pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)[:160]))
            pg.on("response", lambda r: bad.append(f"{r.status} {r.request.method} {r.url.split('/api/v1')[-1][:70]}") if "/api/" in r.url and r.status >= 400 and r.status not in (401,) else None)
            pg.goto(APP + "/login"); pg.fill("input[type=email]", EMAIL); pg.fill("input[type=password]", PASSWORD)
            pg.click("button[type=submit]"); pg.wait_for_url(lambda u: "/fields" in u or "/home" in u, timeout=30000)
            for path in PAGES:
                errs.clear(); bad.clear()
                pg.goto(APP + path); pg.wait_for_timeout(3500)
                try:
                    a = pg.evaluate(AUDIT)
                except Exception:  # the page navigated by itself (a redirect): record it and audit where it landed
                    pg.wait_for_timeout(2500); a = pg.evaluate(AUDIT)
                issues = {k: v for k, v in a.items() if v and (k != "hscroll" or v > 1)}
                if not pg.url.split("?")[0].endswith(path): issues["redirected"] = pg.url.replace(APP, "")
                if errs: issues["console"] = errs[:6]
                if bad: issues["api"] = sorted(set(bad))[:6]
                if issues: rep[f"{vname} {path}"] = issues
            ctx.close()
        b.close()
    print(json.dumps(rep, indent=1, ensure_ascii=False))

if __name__ == "__main__":
    main(*(sys.argv[1:3] or []), only=sys.argv[3].split(",") if len(sys.argv) > 3 else None)
