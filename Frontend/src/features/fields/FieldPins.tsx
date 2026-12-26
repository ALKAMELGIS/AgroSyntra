import maplibregl from "@/gis/maplibre";
import type { Map as MlMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { FieldIndex } from "./indices";
import { classOf, INDEX_INFO, indexPosition } from "./indices";
import "./fieldpins.css";

/** The crop's stage from its NDVI over time (server `/fields-stage`) and the hectares in each NDVI class. */
export type FieldStage = { scene_id?: string; stage: "bare" | "emerging" | "growing" | "peak" | "declining" | "cut" | "check" | null; days: number | null; value: number; date: string; area_ha: number; classes_ha: number[] | null };
export type FieldPin = { id: string; at: [number, number]; ix: FieldIndex; value: number; title: string; name?: string; stage?: FieldStage; forage?: boolean };
type Kind = "water" | "growth" | "stress";

const KIND: Record<string, Kind> = { water: "water", openwater: "water", vegetation: "growth", chlorophyll: "growth", stress: "stress", salinity: "stress", soil: "stress" };
const ICON: Record<Kind, string> = {
  water: '<path d="M12 3.5c3.2 4 5.5 7.1 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.6 8.8 7.5 12 3.5z"/><path d="M9.3 14.6a2.8 2.8 0 0 0 2.6 2.3"/>',
  growth: '<path d="M12 20v-8"/><path d="M12 12c0-3.6-2.6-5.8-6.5-5.8 0 3.6 2.6 5.8 6.5 5.8z"/><path d="M12 13.5c0-3.6 2.6-5.8 6.5-5.8 0 3.6-2.6 5.8-6.5 5.8z"/>',
  stress: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
};

// stage icons (lucide shapes)
const STAGE_ICON: Record<string, string> = {
  bare: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" stroke-dasharray="2 3"/>',
  emerging: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  growing: '<path d="M12 20v-8"/><path d="M12 12c0-3.6-2.6-5.8-6.5-5.8 0 3.6 2.6 5.8 6.5 5.8z"/><path d="M12 13.5c0-3.6 2.6-5.8 6.5-5.8 0 3.6-2.6 5.8-6.5 5.8z"/>',
  peak: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  full: '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
  declining: '<path d="M2 22 16 8"/><path d="M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/>',
  cut: '<path d="M3 20h18"/><path d="M5 20v-3M8 20v-4M11 20v-3M14 20v-4M17 20v-3"/>',
  check: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
};
const STAGE_COLOR: Record<string, string> = { bare: "#8A8F87", emerging: "#7CC24A", growing: "#5CBF2A", peak: "#00632E", full: "#00632E", declining: "#B99D3A", cut: "#8A8F87", check: "#F26A1B" };
const ar = () => document.documentElement.lang === "ar" || document.documentElement.dir === "rtl";
const T = (en: string, a: string) => (ar() ? a : en);
const ha = (v: number) => (v >= 10 ? Math.round(v).toString() : v.toFixed(1));
/** The stage in words; a forage crop at its peak is ready to cut. */
function stageWord(st: FieldStage, forage: boolean): string {
  switch (st.stage) {
    case "bare": return T("Bare ground", "أرض مكشوفة");
    case "emerging": return T("Emerging", "إنبات");
    case "growing": return st.days != null ? T(`Regrowing · ${st.days} d`, `إعادة نمو · ${st.days} يوم`) : T("Growing", "ينمو");
    case "peak": return forage ? T("Ready to cut", "جاهز للحش") : T("Full cover", "غطاء كامل");
    case "declining": return forage ? T("Declining", "يتراجع") : T("Ripening or drying", "نضج أو جفاف");
    case "cut": return T("Cut or harvested", "حُشّ أو حُصد");
    case "check": return T("Sudden drop: check it", "انخفاض مفاجئ: افحصه");
    default: return "";
  }
}
/** The one number that matters for the stage: hectares ready, growing or weak. */
function chipText(st: FieldStage, forage: boolean): string | null {
  const c = st.classes_ha;
  if (!c || c.length < 5) return st.stage === "cut" ? stageWord(st, forage) : null;
  const weak = c[0] + c[1], grow = c[3] + c[4];
  switch (st.stage) {
    case "check": return T(`${ha(weak)} ha weak`, `${ha(weak)} هـ ضعيف`);
    case "peak": return forage ? T(`${ha(c[4])} ha ready`, `${ha(c[4])} هـ جاهز`) : T(`${ha(c[4])} ha dense`, `${ha(c[4])} هـ كثيف`);
    case "growing": return T(`${ha(grow)} ha growing`, `${ha(grow)} هـ ينمو`);
    case "declining": return T(`${ha(weak + c[2])} ha declining`, `${ha(weak + c[2])} هـ يتراجع`);
    case "cut": return stageWord(st, forage);
    default: return null;
  }
}

/** A field's stage for the list: its icon and colour (as on the map) and one short line. */
export function stageBadge(st: FieldStage | undefined, forage: boolean): { key: string; color: string; shares: number[] | null; svg: string; text: string; title: string; tone: "good" | "grow" | "warn" | "plain" } | null {
  if (!st?.stage) return null;
  const key = st.stage === "peak" && !forage ? "full" : st.stage;
  const c = st.classes_ha && st.classes_ha.length >= 5 ? st.classes_ha : null;
  const title = `${stageWord(st, forage)}${c ? ` · ${chipText(st, forage) ?? ""}` : ""}`;
  let text = stageWord(st, forage), tone: "good" | "grow" | "warn" | "plain" = "plain";
  // short: the list's column is narrow; the full words are in the tooltip
  if (st.stage === "peak") { tone = "good"; text = c ? (forage ? T(`Ready · ${ha(c[4])} ha`, `جاهز · ${ha(c[4])} هـ`) : T(`Full · ${ha(c[4])} ha`, `كثيف · ${ha(c[4])} هـ`)) : text; }
  else if (st.stage === "check") { tone = "warn"; text = c ? T(`Weak · ${ha(c[0] + c[1])} ha`, `ضعيف · ${ha(c[0] + c[1])} هـ`) : T("Check it", "افحصه"); }
  else if (st.stage === "growing") { tone = "grow"; text = st.days != null ? T(`Regrow · ${st.days} d`, `نمو · ${st.days} يوم`) : T("Growing", "ينمو"); }
  else if (st.stage === "emerging") tone = "grow";
  else if (st.stage === "declining") { tone = "warn"; text = T("Declining", "يتراجع"); }
  else if (st.stage === "cut") text = st.days != null ? T(`Cut · ${st.days} d`, `حُشّ · ${st.days} يوم`) : T("Cut", "حُشّ");
  else if (st.stage === "bare") text = T("Bare", "مكشوف");
  return { key, color: STAGE_COLOR[key], shares: c, svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${STAGE_ICON[key]}</svg>`, text, title, tone };
}

const fmt = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));

/** The field's reading of the index on the map as a small glass teardrop above its name: the value on top, inside a
 *  liquid of the class colour filled to where the value sits on the index's scale (water rises and ripples, a crop
 *  grows), never over the field's name. The stem and the ground ring show only on a tilted (3D) map. */
export function FieldPins({ map, pins, visible, onSelect }: { map: MlMap | null; pins: FieldPin[]; visible: boolean; onSelect: (id: string) => void }) {
  const markers = useRef(new Map<string, { m: maplibregl.Marker; el: HTMLDivElement; key: string; chip?: maplibregl.Marker }>());
  const sel = useRef(onSelect);
  sel.current = onSelect;
  useEffect(() => {
    if (!map) return;
    const keep = new Set<string>();
    for (const p of visible ? pins : []) {
      keep.add(p.id);
      const kind = KIND[INDEX_INFO[p.ix]?.group ?? ""] ?? "growth";
      // vegetation indices show the crop's stage: its icon in the pin, the hectares that matter in a chip under the name
      const st = kind === "growth" && p.stage?.stage ? p.stage : null;
      const sKey = st ? (st.stage === "peak" && !p.forage ? "full" : st.stage!) : null;
      const lv = indexPosition(p.ix, p.value);
      const color = classOf(p.ix, p.value)?.color ?? "#6FD9A0";
      const chip = st ? chipText(st, !!p.forage) : null;
      const key = `${kind}|${p.value}|${color}|${p.title}|${sKey}|${chip}`;
      const cur = markers.current.get(p.id);
      if (cur && cur.key === key) { cur.m.setLngLat(p.at); cur.chip?.setLngLat(p.at); continue; }
      cur?.m.remove(); cur?.chip?.remove();
      const el = document.createElement("div");
      el.className = `fpin fpin--${kind}`;
      el.style.setProperty("--c", color);
      el.style.setProperty("--lv", String(Math.max(0.08, Math.min(1, lv))));
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      el.title = st ? `${p.title} · ${stageWord(st, !!p.forage)}` : p.title;
      el.setAttribute("aria-label", p.title);
      el.innerHTML = `<b class="fpin-v num">${fmt(p.value)}</b>`
        + `<span class="fpin-drop"><span class="fpin-in"><i class="fpin-liquid"><i class="fpin-wave"></i></i>`
        + `<svg class="fpin-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${sKey ? STAGE_ICON[sKey] : ICON[kind]}</svg></span></span>`
        + `<i class="fpin-stem"></i><i class="fpin-ring"></i>`;
      if (sKey) {
        // one bubble in the stage's colour: its icon and the value; the name is drawn under it, the hectares on a tap
        el.className = "fpin fpin--bub";
        el.style.setProperty("--sc", STAGE_COLOR[sKey]);
        el.innerHTML = `<span class="fpin-bub"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAGE_ICON[sKey]}</svg><b class="num">${fmt(p.value)}</b></span>`;
      }
      const go = (e: Event) => { e.stopPropagation(); if (st) openBreakdown(map, p, st, !!p.forage, () => sel.current(p.id)); else sel.current(p.id); };
      el.addEventListener("click", go);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") go(e); });
      // the pin's tip sits just above the field's name (which is drawn at the centroid)
      const m = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, sKey ? -10 : -16] }).setLngLat(p.at).addTo(map);
      const chipM: maplibregl.Marker | undefined = undefined;
      markers.current.set(p.id, { m, el, key, chip: chipM });
    }
    for (const [k, v] of markers.current) if (!keep.has(k)) { v.m.remove(); v.chip?.remove(); markers.current.delete(k); }
  }, [map, pins, visible]);
  // tilted map: stem down to a ring on the ground
  useEffect(() => {
    if (!map) return;
    const set = () => {
      const on = map.getPitch() > 25;
      markers.current.forEach((v) => { v.el.classList.toggle("is-3d", on); v.m.setOffset([0, on ? 4 : -16]); v.chip?.getElement().classList.toggle("is-hidden", on); });
    };
    set();
    map.on("pitch", set);
    return () => { map.off("pitch", set); };
  }, [map, pins]);
  useEffect(() => () => { markers.current.forEach((v) => { v.m.remove(); v.chip?.remove(); }); markers.current.clear(); popup?.remove(); }, []);
  return null;
}

/** The chip's pop-up: hectares in each NDVI class of the field's latest clear image, one short line each. */
let popup: maplibregl.Popup | null = null;
function openBreakdown(map: MlMap, p: FieldPin, st: FieldStage, forage: boolean, open?: () => void) {
  popup?.remove();
  const c = st.classes_ha ?? [];
  const words = forage
    ? [T("Bare", "مكشوف"), T("Weak", "ضعيف"), T("Regrowing", "إعادة نمو"), T("Growing", "ينمو"), T("Ready to cut", "جاهز للحش")]
    : [T("Bare", "مكشوف"), T("Weak", "ضعيف"), T("Medium", "متوسط"), T("Healthy", "صحي"), T("Dense", "كثيف")];
  const cols = ["#C0161C", "#F26A1B", "#FFD21F", "#5CBF2A", "#00632E"];
  const rows = c.map((v, i) => ({ v, i })).reverse().map(({ v, i }) =>
    `<div class="fpb-row"><i style="background:${cols[i] ?? "#999"}"></i><span>${words[i] ?? ""}</span><b>${ha(v)} ${T("ha", "هـ")}</b></div>`).join("");
  const el = document.createElement("div");
  el.className = "fpb";
  el.dir = ar() ? "rtl" : "ltr";
  const note = T(`Latest clear image, ${st.date}. NDVI ${st.value.toFixed(2)}. The stage is estimated from the field's own NDVI over time.`,
    `آخر صورة صافية، ${st.date}. NDVI ${st.value.toFixed(2)}. المرحلة مقدّرة من NDVI الحقل عبر الوقت.`);
  el.innerHTML = `<div class="fpb-h"><b>${p.name ?? ""}</b><span title="${note}">${stageWord(st, forage)}</span></div>`
    + `<div class="fpb-sub">${ha(st.area_ha)} ${T("ha", "هـ")}</div>${rows}`
    + (open ? `<button type="button" class="fpb-open">${T("Open the field", "افتح الحقل")}</button>` : "");
  el.querySelector(".fpb-open")?.addEventListener("click", () => { popup?.remove(); open?.(); });
  popup = new maplibregl.Popup({ closeButton: false, maxWidth: "220px", offset: 10, className: "fpb-pop" }).setLngLat(p.at).setDOMContent(el).addTo(map);
}
