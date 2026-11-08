import { ChevronsUpDown, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Crop, FieldT } from "@/lib/api";

/** Crop catalogue (OneSoil-like list; free text is still accepted). */
export const CROP_LIST = [
  "Alfalfa", "Barley, spring", "Barley, winter", "Bean, kidney", "Buckwheat", "Canola", "Carrot", "Chickpea", "Corn, grain", "Corn, silage",
  "Cotton", "Cucumber", "Date palm", "Fallow", "Flax", "Grapes", "Lemon", "Lentil", "Lettuce", "Maize silage", "Millet", "Oats", "Olive",
  "Onion", "Orange", "Peanuts", "Peas", "Pepper", "Potato", "Rapeseed, winter", "Rhodes grass", "Rice", "Rye", "Sorghum", "Soybean",
  "Sudan grass", "Sugar beet", "Sugarcane", "Sunflower", "Tomato", "Watermelon", "Wheat, durum", "Wheat, spring", "Wheat, winter",
];

const FIXED: Record<string, string> = {
  wheat: "#F2C94C", barley: "#E9B949", oats: "#D9C26B", rye: "#C9A86A", corn: "#F2994A", maize: "#F2994A", sorghum: "#C2703D",
  rice: "#7FD1B9", soybean: "#EB5757", soy: "#EB5757", sunflower: "#FFD43B", rapeseed: "#E2E85C", canola: "#E2E85C", cotton: "#6FCF97",
  alfalfa: "#27AE60", "rhodes grass": "#58B368", sudan: "#7BC67B", potato: "#BB6BD9", "sugar beet": "#9B51E0", "date palm": "#A0522D",
  tomato: "#E74C3C", onion: "#D98CB3", fallow: "#BDBDBD", peanuts: "#C68B59", bean: "#F78FB3", chickpea: "#E0B97D", lentil: "#D1A26B",
  peas: "#8FD694", olive: "#8A9A5B", grapes: "#8E44AD", lemon: "#F7E463", orange: "#F5A142",
};
const SPARE = ["#56CCF2", "#2F80ED", "#9B51E0", "#F2C94C", "#219653", "#EB5757", "#F2994A", "#6FCF97", "#BB6BD9", "#2D9CDB"];

/** Stable colour per crop (well-known crops have fixed colours, others hash into a spare palette). */
export function cropColor(crop: string | null | undefined): string {
  if (!crop) return "#E4E7EC";
  const k = crop.toLowerCase();
  const hit = Object.keys(FIXED).find((x) => k.startsWith(x) || k.includes(x));
  if (hit) return FIXED[hit];
  let h = 0;
  for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPARE[h % SPARE.length];
}

/** Searchable crop picker (OneSoil style): button → popover with search, "All crops", free text allowed. */
export function CropSelect({ value, onChange, placeholder = "Select…", extra = [], allowClear, autoOpen, onClose, compact, invalid }: {
  value: string; onChange: (v: string) => void; placeholder?: string; extra?: string[]; allowClear?: boolean;
  autoOpen?: boolean; onClose?: () => void; compact?: boolean; invalid?: boolean;
}) {
  const [open, setOpen] = useState(!!autoOpen);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { setOpen(false); setQ(""); onClose?.(); };
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => [...new Set([...extra.filter(Boolean), ...CROP_LIST])].sort((a, b) => a.localeCompare(b)), [extra]);
  const hits = useMemo(() => { const s = q.trim().toLowerCase(); return s ? all.filter((c) => c.toLowerCase().includes(s)) : all; }, [q, all]);
  const custom = q.trim() && !all.some((c) => c.toLowerCase() === q.trim().toLowerCase()) ? q.trim() : null;
  const pick = (v: string) => { onChange(v); close(); };
  return (
    <div className={`crop-select ${compact ? "crop-select--compact" : ""} ${invalid ? "is-invalid" : ""}`} ref={ref}>
      <button type="button" className="crop-select-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        {value ? <><i style={{ background: cropColor(value) }} /><span className="truncate">{value}</span></> : <span className="crop-select-ph">{placeholder}</span>}
        <ChevronsUpDown size={14} />
      </button>
      {open && (
        <div className="crop-select-pop" role="listbox">
          <label className="crop-select-search"><Search size={14} />
            <input ref={input} value={q} placeholder="Search…" onChange={(e) => { setQ(e.target.value); setHi(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, hits.length - 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                if (e.key === "Enter") { e.preventDefault(); if (hits[hi]) pick(hits[hi]); else if (custom) pick(custom); }
                if (e.key === "Escape") close();
              }} />
          </label>
          <div className="crop-select-list">
            {custom && <button type="button" className="crop-select-opt" onClick={() => pick(custom)}><Plus size={13} /> Use “{custom}”</button>}
            {allowClear && value && <button type="button" className="crop-select-opt crop-select-clear" onClick={() => pick("")}><X size={13} /> No crop</button>}
            <p className="crop-select-head">All crops</p>
            {hits.map((c, i) => (
              <button key={c} type="button" role="option" aria-selected={c === value} className={`crop-select-opt ${i === hi ? "is-hi" : ""}`} onMouseEnter={() => setHi(i)} onClick={() => pick(c)}>
                <i style={{ background: cropColor(c) }} />{c}
              </button>
            ))}
            {!hits.length && !custom && <p className="crop-select-head">Nothing found</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/** What is on the field now, from its rotation: crops[0] is the latest season that has started (the server orders
 *  them); with two crops in that season, the one whose planting / harvest dates contain today, else the last planted. */
export function currentCrop(field: FieldT): (Crop & { second?: boolean }) | null {
  const c = field.crops?.[0];
  if (!c) return null;
  const today = new Date().toISOString().slice(0, 10);
  const all = [{ ...c, second: false }, ...(c.extra ?? []).map((e) => ({ ...c, ...e, variety: e.variety ?? "", sowing_date: e.sowing_date ?? null, harvest_date: e.harvest_date ?? null, second: true }))];
  const growing = all.filter((e) => e.sowing_date && e.sowing_date <= today && (!e.harvest_date || e.harvest_date >= today));
  if (growing.length) return growing[growing.length - 1];
  const planted = all.filter((e) => e.sowing_date && e.sowing_date <= today);
  return planted.length ? planted[planted.length - 1] : all[0];
}
