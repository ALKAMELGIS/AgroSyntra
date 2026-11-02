/**
 * Demo tour driver. The public site posts { ags: "demo", step } into the iframe; each step moves the real app to a
 * screen the way a person would (route change, a tab click, "show on map"). Steps are idempotent, so a phone and a
 * laptop given the same step end on the same screen, each in its own layout.
 */
type Step = "map" | "status" | "report" | "rx" | "yield" | "water" | "fleet" | "analytics";
const TAB: Partial<Record<Step, number>> = { status: 0, report: 1, rx: 2, water: 3, yield: 6 };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Shows the parent page where the click lands (a soft tap), then clicks like a person would. */
async function press(el: HTMLElement | null | undefined) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.width && r.height) { window.parent?.postMessage({ ags: "demo-click", x: r.left + r.width / 2, y: r.top + r.height / 2 }, "*"); await wait(420); }
  el.click();
}
async function until<T>(fn: () => T | null | undefined, ms = 6000): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) return null; await wait(80); }
}

let navigate: ((to: string) => void) | null = null;
let here = "/fields"; // the in-memory route the demo is on
function go(to: string) { here = to; navigate?.(to); }

export function registerNavigate(fn: (to: string) => void) {
  const first = !navigate;
  navigate = fn;
  if (first) window.parent?.postMessage({ ags: "demo-ready" }, "*");
}

/** Opens the demo field the way a person does: from the field list (the field page, not the map view). */
async function openField() {
  if (document.querySelector(".fdx-tabs [role=tab]")) return;
  if (!here.startsWith("/fields")) go("/fields");
  const row = await until(() => [...document.querySelectorAll<HTMLElement>("b, strong, span, div")].find((el) => el.childElementCount === 0 && el.textContent?.trim() === "Pivot 1"));
  await press(row?.closest<HTMLElement>("button, [role=button], li, a, .wx-row, [class*=row]") ?? row);
  await until(() => document.querySelector(".fdx-tabs [role=tab]"), 4000);
}

async function run(step: Step) {
  if (!navigate) return;
  if (step === "fleet") { go("/fleet"); return; }
  if (step === "analytics") { go("/analytics"); return; }
  if (!here.startsWith("/fields")) { go("/fields"); await wait(500); }
  await openField();
  if (step === "map") {
    const b = await until(() => document.querySelector<HTMLButtonElement>('[aria-label="Show on map"]'), 1500);
    if (b && innerWidth > 720) await press(b);
    return;
  }
  const i = TAB[step];
  if (i !== undefined) {
    const tabs = document.querySelectorAll<HTMLButtonElement>(".fdx-tabs [role=tab]");
    await press(tabs[i]);
  }
}

let busy: Promise<void> = Promise.resolve();
window.addEventListener("message", (e) => {
  const d = e.data as { ags?: string; step?: Step; theme?: string };
  if (d?.ags !== "demo") return;
  if (d.theme) { document.documentElement.dataset.theme = d.theme === "dark" ? "dark" : "light"; return; }
  if (d.step) busy = busy.then(() => run(d.step!)).catch(() => undefined);
});
