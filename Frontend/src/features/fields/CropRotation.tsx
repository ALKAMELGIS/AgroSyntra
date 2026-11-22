import { askConfirm } from "@/design-system/confirm";
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, Check, ChevronDown, Copy, Download, Leaf, MoreVertical, Pencil, Plus, Shuffle, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Button, Field, Input, useToast } from "@/design-system/components";
import { api, download, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateShort, num } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { CropSelect, cropColor } from "./crops";
import { FieldThumb } from "./FieldExplorer";
import { RotPage } from "./RotPage";
import "./rotation.css";

// ------------------------------------------------------------------ data from /rotation
export type RotCrop = { crop: string; variety?: string; sowing_date?: string | null; harvest_date?: string | null; expected_yield_t_ha?: number | null; actual_yield_t_ha?: number | null };
export type RotNote = { level: "risk" | "caution" | "good"; code: string; message: string };
export type RotSeason = Season & { excluded_fields: string[] };
export type RotData = {
  seasons: RotSeason[];
  cells: { field_id: string; season_id: string; crops: RotCrop[] }[];
  notes: Record<string, Record<string, RotNote[]>>;
  summary: Record<string, { total_ha: number; planted_ha: number; crops: { crop: string; area_ha: number }[] }>;
};
type Alloc = { assignments: { field_id: string; crop: string | null; kept: boolean; notes: RotNote[] }[]; achieved: { crop: string; target_ha: number; area_ha: number }[]; available_ha: number };
type Sort = { key: "name" | "area" | "crop"; dir: 1 | -1; season?: string };

function usePhone(q = "(max-width: 720px)") {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [q]);
  return m;
}

const px = (el: HTMLElement, v: string, d: number) => parseFloat(getComputedStyle(el).getPropertyValue(v)) || d;

const worst = (notes: RotNote[] | undefined): RotNote["level"] | null =>
  !notes?.length ? null : notes.some((n) => n.level === "risk") ? "risk" : notes.some((n) => n.level === "caution") ? "caution" : "good";

/** Crop rotation: fields × seasons, crops per season (also two a season), rotation warnings, automatic allocation. */
export function CropRotation({ fields, rot, onChanged, onOpenField, onAllocate, onSeason, onInsights, onAddField }: {
  fields: FieldT[]; rot: { data?: RotData; error: unknown; reload: () => unknown }; onChanged: () => void;
  onOpenField: (id: string, seasonId?: string) => void; onAllocate: (seasonId: string) => void; onSeason: (id: string | "new") => void;
  onInsights: () => void; onAddField: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const write = can("fields:write");
  const phone = usePhone();
  const [menu, setMenu] = useState<{ s: RotSeason; el: HTMLElement } | null>(null);
  const [showCrops, setShowCrops] = useState(false);
  const [sort, setSort] = useState<Sort>({ key: "name", dir: 1 });
  const [busy, setBusy] = useState<string | null>(null);
  // phones show one season: keep the chosen one when coming back from a field / allocation page
  const [seasonSel, setSeasonSelRaw] = useState<string | null>(() => { try { return sessionStorage.getItem("ags.rot.season"); } catch { return null; } });
  const setSeasonSel = (id: string) => { setSeasonSelRaw(id); try { sessionStorage.setItem("ags.rot.season", id); } catch { /* private mode */ } };

  const cols = useMemo(() => [...(rot.data?.seasons ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date)), [rot.data]);
  // the seasons share the page width (no sideways scroll while they fit); past that, a thin bar and the current season in view
  const scrollRef = useRef<HTMLDivElement>(null);
  const [colW, setColW] = useState<number | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const hasData = !!rot.data;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !cols.length) return;
    const measure = () => {
      const free = el.clientWidth - px(el, "--cr-name", 230) - px(el, "--cr-areaw", 84) - 4;
      setColW(Math.max(px(el, "--cr-col-min", 168), Math.min(320, Math.floor(free / cols.length))));
      setLayoutTick((t) => t + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const table = el.querySelector(".cr-table");
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [cols.length, hasData, phone]);
  // bring the current season into view (again after a resize changes the column width, until the user scrolls)
  const userScrolled = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !cols.length || colW == null || userScrolled.current || el.scrollWidth <= el.clientWidth + 1) return;
    const today = new Date().toISOString().slice(0, 10);
    const i = Math.max(0, cols.findIndex((c) => c.start_date <= today && today <= c.end_date));
    const cur = cols.findIndex((c) => c.start_date <= today && today <= c.end_date) >= 0 ? i : cols.length - 1;
    const rtl = getComputedStyle(el).direction === "rtl";
    const max = el.scrollWidth - el.clientWidth;
    // the season's offset from the table's start, less what the sticky name / area columns cover
    const target = Math.min(max, Math.max(0, cur * colW - (el.clientWidth - px(el, "--cr-name", 230) - px(el, "--cr-areaw", 84) - colW)));
    const end = cur === cols.length - 1 ? max : target;
    el.scrollLeft = rtl ? -end : end;
    const mark = () => { userScrolled.current = true; };
    el.addEventListener("wheel", mark, { passive: true, once: true });
    el.addEventListener("pointerdown", mark, { passive: true, once: true });
    el.addEventListener("keydown", mark, { once: true });
    return () => { el.removeEventListener("wheel", mark); el.removeEventListener("pointerdown", mark); el.removeEventListener("keydown", mark); };
  }, [cols, colW, layoutTick]);
  const cellMap = useMemo(() => new Map((rot.data?.cells ?? []).map((c) => [`${c.field_id}:${c.season_id}`, c.crops])), [rot.data]);
  const cropsOf = (f: FieldT, s: RotSeason) => cellMap.get(`${f.id}:${s.id}`) ?? [];
  const outOf = (f: FieldT, s: RotSeason) => s.excluded_fields.includes(f.id);
  const notesOf = (f: FieldT, s: RotSeason) => rot.data?.notes[f.id]?.[s.id];
  const rows = useMemo(() => {
    const r = [...fields];
    const by = (f: FieldT) => {
      if (sort.key === "area") return f.area_ha;
      if (sort.key === "crop") { const s = cols.find((c) => c.id === sort.season); return s ? (cellMap.get(`${f.id}:${s.id}`)?.[0]?.crop ?? "￿") : ""; }
      return f.name;
    };
    return r.sort((a, b) => {
      const x = by(a), y = by(b);
      const c = typeof x === "number" ? x - (y as number) : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (c || a.name.localeCompare(b.name, undefined, { numeric: true })) * sort.dir;
    });
  }, [fields, sort, cols, cellMap]);
  // season figures for the fields shown (one farm or all)
  const stats = (s: RotSeason) => {
    const inside = rows.filter((f) => !outOf(f, s));
    const total = inside.reduce((t, f) => t + f.area_ha, 0);
    const by = new Map<string, number>();
    let planted = 0;
    for (const f of inside) {
      const cs = cropsOf(f, s);
      if (!cs.length) continue;
      planted += f.area_ha;
      for (const c of cs) by.set(c.crop, (by.get(c.crop) ?? 0) + f.area_ha);
    }
    return { total, planted, crops: [...by].sort((a, b) => b[1] - a[1]), risks: inside.filter((f) => worst(notesOf(f, s)) === "risk").length };
  };
  const reload = () => { void rot.reload(); onChanged(); };
  const maxCrops = showCrops ? Math.max(0, ...cols.map((s) => stats(s).crops.length + 1)) : 0;

  const copyForward = async (s: RotSeason) => {
    const i = cols.indexOf(s);
    if (i < 1) return;
    const prev = cols[i - 1];
    const todo = rows.filter((f) => !outOf(f, s) && !cropsOf(f, s).length && cropsOf(f, prev).length);
    if (!todo.length) { toast(`Every field already has a crop in ${s.name}`); return; }
    setBusy(`copy:${s.id}`);
    try {
      for (const f of todo) await api(`/rotation/cells/${f.id}/${s.id}`, { method: "PUT", body: { crops: cropsOf(f, prev).map((c) => ({ crop: c.crop, variety: c.variety ?? "" })) } });
      toast(`${todo.length} field${todo.length > 1 ? "s" : ""} filled from ${prev.name}`);
      reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const deleteSeason = async (s: RotSeason) => {
    const n = rows.filter((f) => cropsOf(f, s).length).length;
    if (!(await askConfirm(n ? `Delete ${s.name} and the crops of ${n} field${n > 1 ? "s" : ""} in it?` : `Delete ${s.name}?`))) return;
    try { await api(`/seasons/${s.id}?force=true`, { method: "DELETE" }); reload(); toast(`${s.name} deleted`); } catch (e) { toast(errorMessage(e), true); }
  };
  const exportCsv = () => void download("/rotation/export.csv", "crop-rotation.csv").catch((e) => toast(errorMessage(e), true));

  const sortBtn = (k: Sort["key"], label: string, season?: string) => {
    const on = sort.key === k && (k !== "crop" || sort.season === season);
    return (
      <button type="button" className={`cr-sort ${on ? "is-on" : ""}`} aria-label={`Sort by ${label.toLowerCase()}`}
        onClick={() => setSort((p) => ({ key: k, season, dir: on ? (p.dir === 1 ? -1 : 1) : 1 }))}>
        {label} {on ? (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} />}
      </button>
    );
  };

  const cell = (f: FieldT, s: RotSeason) => {
    const key = `${f.id}:${s.id}`;
    if (outOf(f, s)) {
      return <button type="button" className="cr-out" disabled={!write} onClick={() => onOpenField(f.id, s.id)}>The field is not in this season</button>;
    }
    const cs = cropsOf(f, s);
    const notes = notesOf(f, s);
    const lvl = worst(notes);
    if (!cs.length) {
      return <button type="button" className="cr-empty" disabled={!write || busy === key} aria-label={`Set crop for ${f.name} in ${s.name}`} onClick={() => onOpenField(f.id, s.id)}><Plus size={15} /></button>;
    }
    return (
      <button type="button" className={`cr-crop ${cs.length > 1 ? "cr-crop--two" : ""}`} disabled={!write && !notes?.length} onClick={() => onOpenField(f.id, s.id)}
        aria-label={`${f.name}, ${s.name}: ${cs.map((c) => c.crop).join(" then ")}${lvl === "risk" || lvl === "caution" ? " — rotation warning" : ""}`}>
        {cs.map((c, i) => (
          <span key={i} className="cr-crop-row" style={{ background: `color-mix(in srgb, ${cropColor(c.crop)} 20%, var(--surface))`, borderInlineStartColor: cropColor(c.crop) }}>
            <span className="cr-crop-name truncate">{c.crop}</span>
            <small className="cr-crop-sub truncate num">{[
              c.sowing_date || c.harvest_date ? `${c.sowing_date ? dateShort(c.sowing_date) : "…"} → ${c.harvest_date ? dateShort(c.harvest_date) : "…"}` : c.variety || "",
              c.actual_yield_t_ha != null ? `${num(c.actual_yield_t_ha, 1)} t/ha` : "",
            ].filter(Boolean).join(" · ")}</small>
          </span>
        ))}
        {lvl && <span className={`cr-flag cr-flag--${lvl}`} title={notes!.map((n) => n.message).join("\n")}>{lvl === "good" ? <Leaf size={10} /> : "!"}</span>}
      </button>
    );
  };

  const head = (s: RotSeason) => {
    const st = stats(s);
    return (
      <>
        <div className="cr-sh-top">
          <b title={s.name}>{s.name}</b>
          {write && <button type="button" className="cr-kebab" aria-label={`Options for ${s.name}`} aria-haspopup="menu" onClick={(e) => setMenu({ s, el: e.currentTarget })}><MoreVertical size={16} /></button>}
        </div>
        <small className="subtle">{date(s.start_date)} – {date(s.end_date)}</small>
        <span className="cr-bar" role="img" aria-label={st.crops.map(([c, a]) => `${c} ${num(a, 1)} ha`).join(", ") || "Nothing planted"}>
          {st.crops.map(([c, a]) => <i key={c} title={`${c}: ${num(a, 1)} ha`} style={{ width: `${(a / (st.total || 1)) * 100}%`, background: cropColor(c) }} />)}
        </span>
        <small className="subtle num">{num(st.planted, 1)} ha out of {num(st.total, 1)} ha</small>
        {showCrops && (
          <ul className="cr-legend">
            {st.crops.map(([c, a]) => <li key={c}><i style={{ background: cropColor(c) }} /><span className="truncate">{c}</span><b className="num">{num(a, 1)} ha</b></li>)}
            <li className="cr-legend-free"><i /><span>Not planted</span><b className="num">{num(Math.max(0, st.total - st.planted), 1)} ha</b></li>
          </ul>
        )}
        {write && <button type="button" className="cr-allocate" aria-label="Allocate crops automatically" title="Allocate crops automatically" onClick={() => onAllocate(s.id)}><Shuffle size={13} /><span>Allocate crops</span></button>}
        {st.risks > 0 && <small className="cr-risks"><TriangleAlert size={12} /><span>{`${st.risks} rotation risk${st.risks > 1 ? "s" : ""}`}</span></small>}
      </>
    );
  };

  const header = (
    <>
      <span className="cr-head-start">
        {write && <Button icon={<Plus size={15} />} onClick={onAddField}>Add fields</Button>}
        {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => onSeason("new")}>New season</Button>}
      </span>
      <span className="cr-head-end">
        <Button icon={<BarChart3 size={15} />} onClick={onInsights}>Yield insights</Button>
        <button type="button" className="wx-icon-btn" aria-label="Export crop rotation (CSV)" title="Export crop rotation (CSV)" onClick={exportCsv}><Download size={17} /></button>
      </span>
    </>
  );
  const dialogs = (
    <>
      {menu && <SeasonMenu anchor={menu.el} onClose={() => setMenu(null)} items={[
        { icon: <Pencil size={14} />, label: "Edit season", run: () => onSeason(menu.s.id) },
        ...(cols.indexOf(menu.s) > 0 ? [{ icon: <Copy size={14} />, label: `Copy crops from ${cols[cols.indexOf(menu.s) - 1].name}`, run: () => void copyForward(menu.s) }] : []),
        { icon: <Shuffle size={14} />, label: "Allocate crops automatically", run: () => onAllocate(menu.s.id) },
        { icon: <Trash2 size={14} />, label: "Delete season", danger: true, run: () => void deleteSeason(menu.s) },
      ]} />}
    </>
  );

  if (rot.error) return <div className="cr"><div className="cr-head">{header}</div><div style={{ padding: 24 }}><Alert tone="error">{errorMessage(rot.error as Error)}</Alert></div></div>;

  // ---------------------------------------------------------------- phone: one season at a time
  const today = new Date().toISOString().slice(0, 10);
  if (phone) {
    const s = cols.find((c) => c.id === seasonSel) ?? cols.find((c) => c.start_date <= today && c.end_date >= today) ?? cols[cols.length - 1];
    return (
      <div className="crm">
        <header className="crm-head">
          <div className="crm-title"><h2>Crop rotation</h2><small className="subtle num">{rows.length} fields · {num(rows.reduce((t, f) => t + f.area_ha, 0), 1)} ha</small></div>
          {write && <button type="button" className="crm-icon crm-icon--primary" aria-label="New season" onClick={() => onSeason("new")}><Plus size={18} /></button>}
          <button type="button" className="crm-icon" aria-label="Yield insights" onClick={onInsights}><BarChart3 size={17} /></button>
          <button type="button" className="crm-icon" aria-label="Export crop rotation (CSV)" onClick={exportCsv}><Download size={17} /></button>
        </header>
        {!rot.data ? <div className="cr-loading" /> : !s ? (
          <div className="fp-empty" style={{ margin: 12 }}>
            <h3>No seasons yet</h3>
            <p>Create a season and assign a crop to every field.</p>
            {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => onSeason("new")}>New season</Button>}
          </div>
        ) : (
          <>
            <div className="crm-seasons" role="tablist" aria-label="Season">
              {cols.map((c) => <button key={c.id} type="button" role="tab" aria-selected={c.id === s.id} onClick={() => setSeasonSel(c.id)}>{c.name}</button>)}
            </div>
            <section className="crm-sum cr-season">{head(s)}</section>
            <div className="crm-sortbar">{sortBtn("name", "Name")}{sortBtn("area", "Area")}{sortBtn("crop", "Crop", s.id)}
              <button type="button" className={`cr-sort ${showCrops ? "is-on" : ""}`} onClick={() => setShowCrops((x) => !x)}><ChevronDown size={12} /> Show crops</button></div>
            <ul className="crm-list">
              {rows.map((f) => (
                <li key={f.id}>
                  <button type="button" className="crm-field" onClick={() => onOpenField(f.id)}>
                    <FieldThumb field={f} size={34} />
                    <span className="crm-field-text"><b className="truncate">{f.name}</b><small className="num">{num(f.area_ha, 1)} ha</small></span>
                  </button>
                  <div className="crm-cell">{cell(f, s)}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {dialogs}
      </div>
    );
  }

  // ---------------------------------------------------------------- table: fields × seasons
  return (
    <div className="cr" style={{ ["--cr-extra" as string]: `${maxCrops * 21}px`, ...(colW ? { ["--cr-col" as string]: `${colW}px` } : {}) }}>
      <div className="cr-head">{header}</div>
      {!rot.data ? <div className="cr-loading" /> : !cols.length ? (
        <div className="fp-empty" style={{ margin: 22 }}>
          <h3>No seasons yet</h3>
          <p>Create a season (e.g. 2026 or 2025/26) and assign a crop to every field.</p>
          {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => onSeason("new")}>New season</Button>}
        </div>
      ) : (
        <div className="cr-scroll" ref={scrollRef}>
          <table className="cr-table">
            <thead>
              <tr className="cr-h1">
                <th className="cr-sticky cr-corner" colSpan={2}>
                  <h2>Crop rotation</h2>
                  <small className="subtle num">{rows.length} fields · {num(rows.reduce((t, f) => t + f.area_ha, 0), 1)} ha</small>
                  <button type="button" className={`cr-showcrops ${showCrops ? "is-on" : ""}`} aria-expanded={showCrops} onClick={() => setShowCrops((x) => !x)}><ChevronDown size={14} /> Show crops</button>
                  <div className="cr-key">
                    <span><i className="cr-flag cr-flag--risk">!</i> Rotation risk</span>
                    <span><i className="cr-flag cr-flag--caution">!</i> Caution</span>
                    <span><i className="cr-flag cr-flag--good"><Leaf size={9} /></i> Good predecessor</span>
                  </div>
                </th>
                {cols.map((s) => <th key={s.id} className="cr-season">{head(s)}</th>)}
              </tr>
              <tr className="cr-h2">
                <th className="cr-sticky cr-name-h">{sortBtn("name", "Name")}</th>
                <th className="cr-sticky cr-area-h">{sortBtn("area", "Area")}</th>
                {cols.map((s) => <th key={s.id} className="cr-crop-h" data-season={s.id}>{sortBtn("crop", "Crop", s.id)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td className="cr-sticky cr-name">
                    <button type="button" onClick={() => onOpenField(f.id)} title="Open field"><FieldThumb field={f} size={36} /><span className="truncate">{f.name}</span></button>
                  </td>
                  <td className="cr-sticky cr-area num">{num(f.area_ha, 1)} ha</td>
                  {cols.map((s) => <td key={s.id} className="cr-cell" data-season={s.id}>{cell(f, s)}</td>)}
                </tr>
              ))}
              {write && (
                <tr className="cr-addrow">
                  <td className="cr-sticky cr-name" colSpan={2}><button type="button" onClick={onAddField}><span className="cr-add-ico"><Plus size={16} /></span><span>Add a field</span></button></td>
                  {cols.map((s) => <td key={s.id} />)}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {dialogs}
    </div>
  );
}

// ------------------------------------------------------------------ season options menu
function SeasonMenu({ anchor, items, onClose }: { anchor: HTMLElement; items: { icon: React.ReactNode; label: string; run: () => void; danger?: boolean }[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect(), w = 250;
    setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 220), left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) });
    ref.current?.querySelector("button")?.focus();
  }, [anchor]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k, true);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k, true); };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="cr-menu" role="menu" style={pos}>
      {items.map((it) => <button key={it.label} type="button" role="menuitem" className={it.danger ? "is-danger" : ""} onClick={() => { onClose(); it.run(); }}>{it.icon}<span>{it.label}</span></button>)}
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------ automatic allocation
export function AllocateDialog({ season, seasons, fields, cropsOf, outOf, onClose, onApplied }: {
  season: RotSeason; seasons: RotSeason[]; fields: FieldT[]; cropsOf: (f: FieldT, s: RotSeason) => RotCrop[]; outOf: (f: FieldT, s: RotSeason) => boolean;
  onClose: () => void; onApplied: () => void;
}) {
  const toast = useToast();
  const prev = seasons[seasons.indexOf(season) - 1] as RotSeason | undefined;
  const available = fields.reduce((t, f) => t + f.area_ha, 0);
  const planned = fields.filter((f) => cropsOf(f, season).length);
  const [overwrite, setOverwrite] = useState(planned.length > 0 && planned.length === fields.length);
  // start from the previous season's crop mix (rotated onto other fields), else one empty row
  const [targets, setTargets] = useState<{ crop: string; area: string }[]>(() => {
    const by = new Map<string, number>();
    if (prev) for (const f of fields) if (!cropsOf(f, season).length) for (const c of cropsOf(f, prev).slice(0, 1)) by.set(c.crop, (by.get(c.crop) ?? 0) + f.area_ha);
    const t = [...by].sort((a, b) => b[1] - a[1]).map(([crop, a]) => ({ crop, area: String(Math.round(a * 10) / 10) }));
    return t.length ? t : [{ crop: "", area: "" }];
  });
  const missingPrev = prev ? fields.filter((f) => !outOf(f, prev) && !cropsOf(f, prev).length) : fields;
  const [showPrev, setShowPrev] = useState(false);
  const [previous, setPrevious] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<Alloc | null>(null);
  const [busy, setBusy] = useState(false);
  const pool = overwrite ? available : fields.filter((f) => !cropsOf(f, season).length).reduce((t, f) => t + f.area_ha, 0);
  const sum = targets.reduce((t, x) => t + (Number(x.area) || 0), 0);
  const valid = targets.filter((t) => t.crop.trim() && Number(t.area) > 0);
  const body = (apply: boolean) => ({
    season_id: season.id, field_ids: fields.map((f) => f.id), overwrite, apply,
    targets: valid.map((t) => ({ crop: t.crop, area_ha: Number(t.area) })),
    previous: Object.fromEntries(Object.entries(previous).filter(([, v]) => v)),
  });
  const run = async (apply: boolean) => {
    setBusy(true);
    try {
      const r = await api<Alloc>("/rotation/allocate", { body: body(apply) });
      if (apply) { toast(`Crops allocated to ${r.assignments.filter((a) => a.crop && !a.kept).length} fields in ${season.name}`); onApplied(); } else setPlan(r);
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const name = new Map(fields.map((f) => [f.id, f]));
  const risks = plan?.assignments.filter((a) => a.notes.some((n) => n.level === "risk")).length ?? 0;
  return (
    <RotPage title={`Allocate crops · ${season.name}`} kicker="Automatic allocation" onClose={onClose} wide footer={plan ? <>
      <Button onClick={() => setPlan(null)}>Back</Button>
      <Button variant="primary" icon={<Check size={15} />} loading={busy} onClick={() => void run(true)}>Allocate to fields</Button>
    </> : <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" icon={<Shuffle size={15} />} loading={busy} disabled={!valid.length} onClick={() => void run(false)}>Preview</Button>
    </>}>
      {!plan ? <>
        <p className="subtle">Choose the crops for {season.name} and how much area each should get. Fields are matched so that every crop gets close to its area while avoiding bad rotations (the same crop again too soon, shared diseases) and using good predecessors.</p>
        <section className="cr-al-sec">
          <div className="row between"><b>Crops to plant</b><small className={`num ${sum > pool + 0.05 ? "cr-al-over" : "subtle"}`}>{num(sum, 1)} of {num(pool, 1)} ha</small></div>
          <span className="cr-bar cr-bar--lg">{valid.map((t, i) => <i key={i} style={{ width: `${Math.min(100, (Number(t.area) / (Math.max(pool, sum) || 1)) * 100)}%`, background: cropColor(t.crop) }} />)}</span>
          {targets.map((t, i) => (
            <div key={i} className="cr-al-row">
              <CropSelect value={t.crop} onChange={(v) => setTargets((l) => l.map((x, j) => (j === i ? { ...x, crop: v } : x)))} placeholder="Select a crop" compact />
              <label className="cr-al-area"><Input type="number" min={0} step="0.1" inputMode="decimal" aria-label={`Area of ${t.crop || "crop"} (ha)`} value={t.area}
                onChange={(e) => setTargets((l) => l.map((x, j) => (j === i ? { ...x, area: e.target.value } : x)))} /><span>ha</span></label>
              <small className="subtle num cr-al-pct">{pool ? Math.round(((Number(t.area) || 0) / pool) * 100) : 0}%</small>
              <button type="button" className="cr-ed-remove" aria-label="Remove crop" onClick={() => setTargets((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : [{ crop: "", area: "" }]))}><X size={14} /></button>
            </div>
          ))}
          <div className="row gap-2">
            <button type="button" className="cr-ed-add" onClick={() => setTargets((l) => [...l, { crop: "", area: "" }])}><Plus size={14} /> Add crop</button>
            {valid.length > 0 && sum > 0 && Math.abs(sum - pool) > 0.05 && (
              <button type="button" className="cr-ed-add" onClick={() => setTargets((l) => l.map((x) => (Number(x.area) > 0 ? { ...x, area: String(Math.round((Number(x.area) / sum) * pool * 10) / 10) } : x)))}>Fit to {num(pool, 1)} ha</button>
            )}
          </div>
        </section>
        {planned.length > 0 && (
          <label className="cr-al-check"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
            <span>Replace the crops already planned on {planned.length} field{planned.length > 1 ? "s" : ""} in {season.name}</span></label>
        )}
        <section className="cr-al-sec">
          <button type="button" className="cr-showcrops" aria-expanded={showPrev} onClick={() => setShowPrev((x) => !x)}><ChevronDown size={14} /> Previous crops{prev ? ` (${prev.name})` : ""}
            {missingPrev.length > 0 && <small className="subtle"> · {missingPrev.length} not recorded</small>}</button>
          {showPrev && (
            <ul className="cr-al-prev">
              {fields.map((f) => {
                const known = prev ? cropsOf(f, prev) : [];
                return (
                  <li key={f.id}>
                    <span className="truncate">{f.name}</span>
                    {known.length ? <span className="cr-al-known"><i style={{ background: cropColor(known[known.length - 1].crop) }} />{known.map((c) => c.crop).join(" → ")}</span>
                      : <CropSelect value={previous[f.id] ?? ""} onChange={(v) => setPrevious((p) => ({ ...p, [f.id]: v }))} placeholder="Previous crop" compact allowClear />}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </> : <>
        <div className="cr-al-res">
          {plan.achieved.map((a) => (
            <div key={a.crop} className="cr-al-ach">
              <span><i style={{ background: cropColor(a.crop) }} />{a.crop}</span>
              <b className="num">{num(a.area_ha, 1)} <small>/ {num(a.target_ha, 1)} ha</small></b>
              <span className="cr-bar"><i style={{ width: `${Math.min(100, (a.area_ha / (a.target_ha || 1)) * 100)}%`, background: cropColor(a.crop) }} /></span>
            </div>
          ))}
        </div>
        {risks > 0 ? <Alert tone="warning">{risks} field{risks > 1 ? "s" : ""} still break a rotation rule: the areas asked for leave no better choice. Change the areas or the crops to avoid it.</Alert>
          : <Alert tone="success">No field breaks a rotation rule.</Alert>}
        <div className="cr-al-table-wrap">
          <table className="cr-al-table">
            <thead><tr><th>Field</th><th className="num">Area</th>{prev && <th>{prev.name}</th>}<th>{season.name}</th></tr></thead>
            <tbody>
              {plan.assignments.map((a) => {
                const f = name.get(a.field_id)!;
                const p = prev ? cropsOf(f, prev).map((c) => c.crop).join(" → ") || previous[f.id] || "—" : null;
                const lvl = worst(a.notes);
                return (
                  <tr key={a.field_id}>
                    <td className="truncate">{f.name}</td>
                    <td className="num">{num(f.area_ha, 1)} ha</td>
                    {prev && <td className="subtle">{p}</td>}
                    <td>
                      {a.crop ? <span className="cr-al-crop"><i style={{ background: cropColor(a.crop) }} />{a.crop}{a.kept && <small className="subtle"> · kept</small>}
                        {lvl && <span className={`cr-flag cr-flag--${lvl}`} title={a.notes.map((n) => n.message).join("\n")}>{lvl === "good" ? <Leaf size={10} /> : "!"}</span>}</span>
                        : <span className="subtle">No crop</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>}
    </RotPage>
  );
}

// ------------------------------------------------------------------ create / edit a season
/** "2025" → "2026", "Season 2025/26" → "Season 2026/27"; otherwise "<name> (next)". */
function nextName(n: string): string {
  const split = n.replace(/(\d{4})\/(\d{2})/, (_, a: string, b: string) => `${Number(a) + 1}/${String((Number(b) + 1) % 100).padStart(2, "0")}`);
  if (split !== n) return split;
  const year = n.replace(/\b(\d{4})\b/, (_, a: string) => String(Number(a) + 1));
  return year !== n ? year : `${n} (next)`;
}

export function SeasonDialog({ season, seasons, onClose, onSaved }: { season: RotSeason | null; seasons: RotSeason[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const last = seasons[seasons.length - 1];
  const shift = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
  const y = new Date().getFullYear();
  const [s, setS] = useState(season ? { name: season.name, start_date: season.start_date, end_date: season.end_date }
    : last ? { name: nextName(last.name), start_date: shift(last.start_date), end_date: shift(last.end_date) }
      : { name: String(y), start_date: `${y}-01-01`, end_date: `${y}-12-31` });
  const [busy, setBusy] = useState(false);
  const dup = seasons.some((x) => x.id !== season?.id && x.name.trim().toLowerCase() === s.name.trim().toLowerCase());
  const save = async () => {
    setBusy(true);
    try { await api(season ? `/seasons/${season.id}` : "/seasons", { method: season ? "PATCH" : "POST", body: s }); onSaved(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <RotPage title={season ? `Edit ${season.name}` : "New season"} kicker="Season" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!s.name.trim() || dup || !s.start_date || !s.end_date || s.end_date <= s.start_date} onClick={save}>{season ? "Save" : "Create"}</Button></>}>
      <div className="form-grid">
        <Field label="Name" error={dup ? "A season with this name exists" : undefined}><Input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
        <Field label="Starts"><DateInput value={s.start_date} onChange={(v) => setS({ ...s, start_date: v })} aria-label="Starts" clearable={false} /></Field>
        <Field label="Ends" error={s.end_date && s.start_date && s.end_date <= s.start_date ? "Must be after the start" : undefined}><DateInput value={s.end_date} min={s.start_date} onChange={(v) => setS({ ...s, end_date: v })} aria-label="Ends" clearable={false} /></Field>
      </div>
    </RotPage>
  );
}
