const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
// Records the demo workspace for ?demo=1. Run against a running stack:  APP_URL=http://127.0.0.1:5173 DEMO_EMAIL=... DEMO_PASSWORD=... node scripts/record-demo.cjs
const U = process.env.APP_URL || 'http://127.0.0.1:5173'; const OUT = require('path').join(__dirname, '..', 'public', 'demo');
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
function normQuery(search) { const sp = new URLSearchParams(search); return [...sp.entries()].filter(([k]) => !['_', 't', 'ts', 'nocache'].includes(k)).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&'); }
function hashBody(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const seen = new Map(); let n = 0;
async function grab(resp) {
  const req = resp.request(); const url = new URL(req.url()); if (!url.pathname.startsWith('/api/')) return;
  const m = req.method(); const q = normQuery(url.search); const pd = req.postData(); const b = pd ? hashBody(pd) : undefined;
  const key = [m, url.pathname, q, b].join('|'); if (seen.has(key)) return;
  if (url.pathname.includes('/auth/')) { if (!url.pathname.endsWith('/auth/me')) return; }
  // never record the live-imagery config: it carries the Sentinel Hub Instance ID; the demo uses the app's own tiles
  if (url.pathname.endsWith('/imagery/live-config')) return;
  let body; try { body = await resp.body(); } catch { return; }
  if (!body.length) return;
  const t = (resp.headers()['content-type'] || 'application/json').split(';')[0];
  const ext = t.includes('json') ? 'json' : t.includes('png') ? 'png' : t.includes('jpeg') ? 'jpg' : t.includes('pdf') ? 'pdf' : 'bin';
  const f = `${(n++).toString(36)}.${ext}`; fs.writeFileSync(path.join(OUT, f), body);
  seen.set(key, { m, p: url.pathname, q, ...(b ? { b } : {}), f, t, s: resp.status() });
}
(async () => { const b = await chromium.launch();
  for (const [vp, mobile] of [[{ width: 1440, height: 900 }, false], [{ width: 390, height: 844 }, true], [{ width: 834, height: 1112 }, false]]) {
    const ctx = await b.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile });
    await ctx.addInitScript(() => { localStorage.setItem('ags.theme', 'light'); localStorage.setItem('ags.lang', 'en'); });
    const p = await ctx.newPage(); p.on('response', r => { grab(r); });
    await p.goto(U + '/login'); await p.fill('input[type=email]', process.env.DEMO_EMAIL); await p.fill('input[type=password]', process.env.DEMO_PASSWORD); await p.click('button[type=submit]'); await p.waitForURL(/fields/); await p.waitForTimeout(4000);
    await p.click('text=Pivot 1 >> nth=0'); await p.waitForTimeout(5000);
    for (let i = 0; i < 7; i++) { const tabs = p.locator('.fdx-tabs [role=tab]'); if (await tabs.count() > i) { await tabs.nth(i).evaluate(e => e.click()); await p.waitForTimeout(3500); } }
    await p.locator('.fdx-tabs [role=tab]').nth(0).evaluate(e => e.click()).catch(() => {}); await p.waitForTimeout(2000);
    const sm = p.locator('[aria-label="Show on map"]'); if (await sm.count()) { await sm.first().evaluate(e => e.click()).catch(() => {}); await p.waitForTimeout(5000); }
    await p.goto(U + '/fleet'); await p.waitForTimeout(5000);
    await p.goto(U + '/analytics'); await p.waitForTimeout(4000);
    await p.goto(U + '/fields'); await p.waitForTimeout(4000);
    await ctx.close();
  }
  await new Promise(r => setTimeout(r, 1500));
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify([...seen.values()]));
  console.log('entries', seen.size); await b.close(); })();
