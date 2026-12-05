import { Pencil, RotateCcw, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Spinner } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { zonePalette } from "@/gis/mapStyle";
import type { Corners, FieldT } from "@/lib/api";
import { num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { GROUND, LOADS, isLoadKind, plant, type LoadKind } from "./yieldArt";
import { chosenMask, renderView, selKs, useZoneView, whereOf, type Where, type ZoneGrid } from "./zoneView";

/**
 * The yield map at a glance: the map in five yield classes (or the smooth gradient), one choice at a time shared by the
 * map, its chips and both cards, with Undo and Default. "Average yield" stands a plant of the field's crop on each class's
 * share of the ground, as tall as its mean; "Total harvest" puts each class's tonnes into the load the crop travels in
 * (sacks, bales, crates, cartons), all the same size and filled by the class colour as high as its tonnes.
 */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

type YClass = { k: number; lo: number | null; hi: number | null; area_ha: number; pct: number; mean_t_ha: number | null; total_t: number; label?: string };
type YClasses = { n: number; breaks: number[]; classes: YClass[]; w: number; h: number; pixel_ha: number; grid: string; crop: string; load: string };
type Stats = { mean_t_ha: number; p10_t_ha: number; p90_t_ha: number; cv_pct: number | null; area_ha: number; total_t: number };

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rangeOf = (c: YClass): string => c.label ?? (c.lo == null ? L(`under ${num(c.hi, 1)}`, `أقل من ${num(c.hi, 1)}`)
  : c.hi == null ? L(`${num(c.lo, 1)} and up`, `${num(c.lo, 1)} فأكثر`) : `${num(c.lo, 1)}–${num(c.hi, 1)}`);
const signed = (v: number) => { const r = Math.round(v); return `${r > 0 ? "+" : ""}${r}%`; };

function useLoadedImage(src: string | null): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) { setImg(null); return; }
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = src;
    return () => { i.onload = null; };
  }, [src]);
  return img;
}

/** Kilograms per sack / bale / crate / carton, as the farmer weighs them (kept in this browser). */
function useUnitKg(kind: LoadKind): [number, (kg: number) => void] {
  const key = `agro.unitKg.${kind}`;
  const read = () => { try { const v = Number(localStorage.getItem(key)); return v > 0 ? v : LOADS[kind].unitKg; } catch { return LOADS[kind].unitKg; } };
  const [kg, setKg] = useState(read);
  useEffect(() => { setKg(read()); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  return [kg, (v: number) => { setKg(v); try { localStorage.setItem(key, String(v)); } catch { /* private window */ } }];
}

const YIELD_RAMP_CSS = "linear-gradient(90deg,#B42318,#F04438,#F79009,#FDB022,#FEE08B,#D9EF8B,#A6D96A,#32D583,#039855,#05603A)";
const classRampCss = (n: number) => {
  const pal = zonePalette(n), w = 100 / pal.length;
  return `linear-gradient(90deg, ${pal.map((c, i) => `${c} ${(i * w).toFixed(1)}% ${((i + 1) * w).toFixed(1)}%`).join(", ")})`;
};

export function YieldOverview({ field, id, stats, corners, src, expected, children }: {
  field: FieldT; id: string; stats: Stats; corners: Corners | null; src: string | null; expected: number | null; children?: ReactNode;
}) {
  const yc = useApi<YClasses>(`/yield-maps/${id}/classes`, [id]);
  const zv = useZoneView(id);
  const smoothImg = useLoadedImage(src);
  const grid = useMemo<ZoneGrid | null>(() => (yc.data ? { w: yc.data.w, h: yc.data.h, n: yc.data.n, pixelHa: yc.data.pixel_ha,
    classes: unb64(yc.data.grid), parts: null, seasons: [] } : null), [yc.data]);
  const view = zv.view;
  const overlay = useMemo(() => (grid && (view.mode === "classes" || view.sel) ? renderView(grid, view, smoothImg) : null), [grid, view, smoothImg]);
  const where = useMemo<Where | null>(() => (grid && view.sel ? whereOf(grid, chosenMask(grid, view).on) : null), [grid, view]);
  const kind: LoadKind = isLoadKind(yc.data?.load) ? yc.data!.load as LoadKind : "grain";
  const [kg, setKg] = useUnitKg(kind);
  const pal = zonePalette(yc.data?.n ?? 5);
  const rows = yc.data?.classes ?? [];
  // one or several yield classes chosen (legend chips, plants, harvest rows): the map shows only them
  const ks = selKs(view.sel);
  const chosen = rows.filter((c) => ks.includes(c.k));
  const cur: YClass | null = chosen.length === 1 ? chosen[0] : chosen.length > 1 ? (() => {
    const area = chosen.reduce((a, c) => a + c.area_ha, 0), tot = chosen.reduce((a, c) => a + c.total_t, 0);
    return { k: -1, lo: null, hi: null, area_ha: area, pct: chosen.reduce((a, c) => a + c.pct, 0), total_t: tot,
      mean_t_ha: area ? chosen.reduce((a, c) => a + (c.mean_t_ha ?? 0) * c.area_ha, 0) / area : null, label: chosen.map((c) => rangeOf(c)).join(" + ") };
  })() : null;
  const pick = (k: number) => zv.pickClass(k);
  const nowText = `${L("Showing", "المعروض")}: ${cur ? `${rangeOf(cur)} ${L("t/ha", "طن/هكتار")}${where ? ` · ${num(where.ha, 1)} ${L("ha", "هكتار")}` : ""}` : L("Whole field", "الحقل كاملاً")}${view.mode === "smooth" ? ` · ${L("gradient", "تدرج")}` : ""}`;

  return (
    <div className="yl-split">
      <div className="ylo-map">
        <FieldScenePreview field={field} label={L("Yield map, t/ha", "خريطة الحصاد · طن/هكتار")} overlayUrl={overlay ?? src} corners={corners} overlayOpacity={1} showLegend overlayResampling={overlay && view.mode === "classes" ? "nearest" : "linear"}
          ramp={view.mode === "classes" && grid ? classRampCss(grid.n) : YIELD_RAMP_CSS}
          rampLabels={yc.data?.breaks.length ? [`<${num(yc.data.breaks[0], 1)}`, `${num(yc.data.breaks[yc.data.breaks.length - 1], 1)}+`] : [num(stats.p10_t_ha, 1), num(stats.p90_t_ha, 1)]}
          placeholder={!src && !overlay ? <span className="spinner" /> : undefined}
          topLeft={
            <div className="zv-cap">
              <span className="fd-preview-cap">{L("Yield map, t/ha", "خريطة الحصاد · طن/هكتار")}</span>
              {cur && (
                <div className="zv-info" role="status">
                  <b>{rangeOf(cur)} {L("t/ha", "طن/هكتار")}</b>
                  <button type="button" className="zv-info-x" aria-label={L("Show all classes", "عرض كل الفئات")} title={L("Show all classes", "عرض كل الفئات")} onClick={zv.clearSel}><X size={13} /></button>
                  <span className="num">{num(cur.area_ha, 1)} {L("ha", "هكتار")} · {num(cur.pct, 0)}% · {num(cur.total_t, 0)} {L("t", "طن")}</span>
                  <span>{where ? `${where.side} · ` : ""}{L("mean", "متوسطها")} {num(cur.mean_t_ha, 2)} {L("t/ha", "طن/هكتار")}</span>
                </div>
              )}
            </div>
          } />
        {rows.length > 0 && (
          <div className="ylo-chips" role="group" aria-label={L("Yield classes", "فئات الإنتاج")}>
            {[...rows].reverse().map((c) => (
              <button key={c.k} type="button" aria-pressed={ks.includes(c.k)} onClick={() => pick(c.k)}>
                <i style={{ background: pal[c.k - 1] }} aria-hidden /><span className="num">{rangeOf(c)}</span>
              </button>
            ))}
          </div>
        )}
        <div className="zvb" role="toolbar" aria-label={L("Map view", "عرض الخريطة")}>
          <div className="zvb-modes" role="group" aria-label={L("Colours", "الألوان")}>
            <button type="button" aria-pressed={view.mode === "classes"} onClick={() => zv.set({ mode: "classes" })}>{L("Classes", "الفئات")}</button>
            <button type="button" aria-pressed={view.mode === "smooth"} onClick={() => zv.set({ mode: "smooth" })}>{L("Gradient", "التدرج")}</button>
          </div>
          <span className="zvb-now" aria-live="polite"><i className={zv.isDefault ? "" : "on"} aria-hidden />{nowText}</span>
          <button type="button" className="zvb-btn" onClick={zv.undo} disabled={!zv.canUndo}
            title={zv.canUndo ? L("Back to the previous view", "رجوع إلى العرض السابق") : L("Nothing to undo", "لا يوجد تغيير للتراجع عنه")}>
            <Undo2 size={15} aria-hidden /> {L("Undo", "تراجع")}
          </button>
          <button type="button" className="zvb-btn zvb-btn--main" onClick={zv.reset} disabled={zv.isDefault}
            title={L("Back to default: the whole field in yield classes", "إلى الافتراضي: الحقل كاملاً بفئات الإنتاج")}>
            <RotateCcw size={15} aria-hidden /> {L("Default", "الافتراضي")}
          </button>
        </div>
      </div>

      <div className="yl-side">
        {yc.loading && !yc.data && <Spinner />}
        {yc.data && (
          <div className="ylo-cards">
            <AverageCard rows={rows} pal={pal} kind={kind} stats={stats} expected={expected} cur={cur} where={where} ks={ks} pick={pick} />
            <HarvestCard rows={rows} pal={pal} kind={kind} kg={kg} setKg={setKg} stats={stats} cur={cur} ks={ks} pick={pick} />
          </div>
        )}
        <div className="ylo-facts">
          <div className="yl-kpis ylo-kpis">
            <div className="yl-kpi"><small>{L("Range (80% of the field)", "المدى (80% من الحقل)")}</small><strong className="num" dir="ltr">{num(stats.p10_t_ha, 1)}–{num(stats.p90_t_ha, 1)}</strong></div>
            <div className="yl-kpi"><small>{L("Variability", "التباين")}</small>
              <strong className="num">{stats.cv_pct != null ? `${num(stats.cv_pct, 0)}%` : "—"}
                {stats.cv_pct != null && <em className="ylo-cv">{stats.cv_pct < 10 ? L("low", "منخفض") : stats.cv_pct < 20 ? L("moderate", "متوسط") : L("high", "مرتفع")}</em>}
              </strong>
            </div>
            <div className="yl-kpi"><small>{L("Harvested area", "المساحة المحصودة")}</small><strong className="num">{num(stats.area_ha, 1)} <span>{L("ha", "هكتار")}</span></strong></div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

type CardProps = { rows: YClass[]; pal: string[]; kind: LoadKind; stats: Stats; cur: YClass | null; ks: number[]; pick: (k: number) => void };

function AverageCard({ rows, pal, kind, stats, expected, cur, where, ks, pick }: CardProps & { expected: number | null; where: Where | null }) {
  const W = 420, H = 172; // ground at 142–152, the class means written under it
  const means = rows.map((c) => c.mean_t_ha ?? 0);
  const hiV = Math.max(...means, expected ?? 0, stats.mean_t_ha), loM = Math.min(...means);
  const lo = loM - (hiV - loM) * 0.6, span = hiV - lo || 1;
  const Y = (v: number) => 140 - ((v - lo) / span) * 112;
  let acc = 0;
  const plots = rows.map((c) => {
    const w = (c.pct / 100) * W, x = acc; acc += w;
    const cx = x + w / 2;
    return { c, x, w, cx, parts: plant(kind, cx, Y(c.mean_t_ha ?? lo), Math.min(1, w / 60)) };
  });
  const meanV = cur?.mean_t_ha ?? stats.mean_t_ha;
  const dev = cur ? ((cur.mean_t_ha ?? 0) / stats.mean_t_ha - 1) * 100 : expected ? (stats.mean_t_ha / expected - 1) * 100 : null;
  return (
    <section className="ylo-card ylo-avg" data-plant={kind} aria-label={L("Average yield", "متوسط الإنتاج")}>
      <div className="ylo-head">
        <div>
          <span className="ylo-label">{cur ? (ks.length > 1 ? L("Average of these classes", "متوسط هذه الفئات") : L("Average of this class", "متوسط هذه الفئة")) : L("Average yield", "متوسط الإنتاج")}</span>
          <span className="ylo-big"><b className="num">{num(meanV, 2)}</b> {L("t/ha", "طن/هكتار")}</span>
        </div>
        {dev != null && (
          <span className={`ylo-chip ${Math.round(dev) >= 0 ? "is-up" : "is-down"}`}>
            {signed(dev)} {cur ? L("vs field average", "عن متوسط الحقل") : L(`vs expected ${num(expected, 1)}`, `عن المتوقع ${num(expected, 1)}`)}
          </span>
        )}
      </div>
      <div className="ylo-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={L("A cross-section of the field: one plant per yield class, as tall as its mean yield, standing on its share of the field",
          "مقطع من الحقل: نبتة لكل فئة إنتاج، طولها متوسط إنتاجها وعرض أرضها مساحتها")}>
          {expected ? <line x1="0" x2={W} y1={Y(expected)} y2={Y(expected)} style={{ stroke: "var(--warn-text)" }} strokeWidth="1.5" strokeDasharray="5 4" /> : null}
          <line x1="0" x2={W} y1={Y(meanV)} y2={Y(meanV)} style={{ stroke: "var(--text)" }} strokeWidth="1" opacity="0.55" />
          {plots.map((p) => (
            <g key={p.c.k} opacity={(!ks.length || ks.includes(p.c.k)) ? 1 : 0.3}>
              <rect x={p.x + 1} y={GROUND} width={Math.max(2, p.w - 2)} height="10" rx="2" fill={pal[p.c.k - 1]} />
              {p.parts.map((q, i) => (
                <path key={i} d={q.d} fill={q.fill} stroke={q.stroke} strokeWidth={q.sw} strokeLinecap="round" strokeLinejoin="round" opacity={q.op} transform={q.tf} />
              ))}
            </g>
          ))}
        </svg>
        {expected ? <span className="ylo-line ylo-line--exp" style={{ top: `${(Y(expected) / H) * 100}%` }}>{L("expected", "المتوقع")} {num(expected, 1)}</span> : null}
        <span className="ylo-line ylo-line--mean num" style={{ top: `${(Y(meanV) / H) * 100}%` }}>{cur ? (ks.length > 1 ? L("classes", "الفئات") : L("class", "الفئة")) : L("field average", "متوسط الحقل")} {num(meanV, 2)}</span>
        {plots.map((p) => (
          <button key={p.c.k} type="button" className="ylo-hit" aria-pressed={ks.includes(p.c.k)} onClick={() => pick(p.c.k)}
            style={{ left: `${(p.x / W) * 100}%`, width: `${(p.w / W) * 100}%`, paddingBottom: 0, opacity: (!ks.length || ks.includes(p.c.k)) ? 1 : 0.55 }}
            aria-label={`${rangeOf(p.c)} ${L("t/ha", "طن/هكتار")}: ${num(p.c.mean_t_ha, 2)}`}>
            <span className="num">{num(p.c.mean_t_ha, 1)}</span>
          </button>
        ))}
      </div>
      <p className="ylo-text">
        {cur ? `${num(cur.area_ha, 1)} ${L("ha", "هكتار")}${where ? ` ${L("in the", "في")} ${where.side}` : ""}. ${(cur.mean_t_ha ?? 0) >= stats.mean_t_ha
          ? L("Above the field average: higher inputs pay here.", "أعلى من متوسط الحقل: هنا تُستحق المدخلات الأعلى.")
          : L("Below the field average: compare it with the weak productivity zones before adding inputs.", "أقل من متوسط الحقل: قارنها بمناطق الإنتاجية الضعيفة قبل زيادة المدخلات.")}`
          : L(`80% of the field gave ${num(stats.p10_t_ha, 1)}–${num(stats.p90_t_ha, 1)} t/ha. Tap a plant or a colour to see where that class is; tap more to add them.`,
            `80% من الحقل أعطى بين ${num(stats.p10_t_ha, 1)} و${num(stats.p90_t_ha, 1)} طن/هكتار. اضغط نبتة أو لوناً لترى مكان فئتها، واضغط غيرها لإضافتها.`)}
      </p>
    </section>
  );
}

function HarvestCard({ rows, pal, kind, kg, setKg, stats, cur, ks, pick }: CardProps & { kg: number; setKg: (kg: number) => void }) {
  const [edit, setEdit] = useState(false);
  const load = LOADS[kind];
  const order = [...rows].reverse(); // strongest first
  const maxT = Math.max(...order.map((c) => c.total_t), 1), totT = order.reduce((a, c) => a + c.total_t, 0) || 1;
  const Wd = 56, gap = 10, total = order.length * Wd + gap * (order.length - 1), VB = Math.max(340, total + 10);
  let x = VB / 2 + total / 2;
  const items = order.map((c) => {
    const left = x - Wd; x -= Wd + gap;
    const fillH = (70 - load.top) * (c.total_t / maxT);
    return { c, left, fillY: 96 - fillH, fillH, cx: left + Wd / 2 };
  });
  const tons = cur ? cur.total_t : stats.total_t;
  const units = Math.round((tons * 1000) / kg);
  const unitText = currentLang() === "ar" ? load.unit.ar(kg) : load.unit.en(kg);
  return (
    <section className="ylo-card ylo-harvest" data-load={kind} aria-label={L("Total harvest", "إجمالي الحصاد")}>
      <div className="ylo-head">
        <div>
          <span className="ylo-label">{cur ? (ks.length > 1 ? L("Harvest of these classes", "حصاد هذه الفئات") : L("Harvest of this class", "حصاد هذه الفئة")) : L("Total harvest", "إجمالي الحصاد")}</span>
          <span className="ylo-big"><b className="num">{num(tons, 0)}</b> {L("t", "طن")}</span>
          {edit ? (
            <label className="ylo-unit">
              <span>{L("kg per unit", "كغ للوحدة")}</span>
              <input className="input" type="number" min={1} max={2000} defaultValue={kg} autoFocus aria-label={L("Kilograms per unit", "كيلوغرام لكل وحدة")}
                onBlur={(e) => { const v = Number(e.target.value); if (v > 0 && v <= 2000) setKg(v); setEdit(false); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEdit(false); }} />
            </label>
          ) : (
            <button type="button" className="ylo-unit" onClick={() => setEdit(true)} title={L("Change the weight of one unit", "غيّر وزن الوحدة")}>
              <span className="num">≈ {num(units, 0)} {unitText}</span><Pencil size={12} aria-hidden />
            </button>
          )}
        </div>
      </div>
      <div className="ylo-loads">
        <div className="ylo-art">
          <svg viewBox={`0 ${load.vTop} ${VB} ${104 - load.vTop}`} role="img" aria-label={L("One load per yield class, filled by its tonnes", "حمولة لكل فئة إنتاج، يمتلئ لونها بقدر أطنانها")}>
            <defs>
              <linearGradient id="g-burlap" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#C79C62" /><stop offset="0.35" stopColor="#DDB880" /><stop offset="0.75" stopColor="#C39A61" /><stop offset="1" stopColor="#9C7442" /></linearGradient>
              <linearGradient id="g-rhodes" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#C9AE5E" /><stop offset="0.45" stopColor="#DCC57E" /><stop offset="1" stopColor="#B4974A" /></linearGradient>
              <linearGradient id="g-alfalfa" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#7F9A4E" /><stop offset="0.45" stopColor="#97B064" /><stop offset="1" stopColor="#6A8440" /></linearGradient>
              <linearGradient id="g-wood" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#B07E4A" /><stop offset="0.5" stopColor="#C79763" /><stop offset="1" stopColor="#9A6C3C" /></linearGradient>
              <linearGradient id="g-carton" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#CDAE80" /><stop offset="0.6" stopColor="#D9BD92" /><stop offset="1" stopColor="#B8976A" /></linearGradient>
              <pattern id="t-weave" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 0.5 H3 M0.5 0 V3" stroke="#6E5230" strokeWidth="0.35" opacity="0.45" /></pattern>
              <pattern id="t-straw" width="6" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(8)"><path d="M0 1 H6 M0 4 H4" stroke="#8C7434" strokeWidth="0.5" opacity="0.4" /></pattern>
              <pattern id="t-leaf" width="7" height="6" patternUnits="userSpaceOnUse"><path d="M1 1.5 q1.2 -1.2 2.4 0 q-1.2 1.2 -2.4 0 Z M4.5 4.5 q1.2 -1.2 2.4 0 q-1.2 1.2 -2.4 0 Z" fill="#3E5524" opacity="0.5" /><path d="M0 3 H7" stroke="#C9B36A" strokeWidth="0.4" opacity="0.5" /></pattern>
              <pattern id="t-grain" width="10" height="4" patternUnits="userSpaceOnUse"><path d="M0 2 Q5 0.8 10 2" fill="none" stroke="#6E4A26" strokeWidth="0.4" opacity="0.45" /></pattern>
              <pattern id="t-none" width="4" height="4" patternUnits="userSpaceOnUse" />
              {items.map((it) => <clipPath key={it.c.k} id={`ylo-fill-${it.c.k}`}><path d={load.body} transform={`translate(${it.left.toFixed(1)} 26)`} /></clipPath>)}
            </defs>
            {items.map((it) => {
              const tf = `translate(${it.left.toFixed(1)} 26)`;
              return (
                <g key={it.c.k} opacity={(!ks.length || ks.includes(it.c.k)) ? 1 : 0.28}>
                  <ellipse cx={it.cx} cy="97" rx="26" ry="3.5" fill="#000" opacity="0.35" />
                  <path d={load.body} transform={tf} fill={`url(#${load.base})`} />
                  <rect x={it.left} y={it.fillY} width={Wd} height={it.fillH} fill={pal[it.c.k - 1]} opacity="0.86" clipPath={`url(#ylo-fill-${it.c.k})`} />
                  <rect x={it.left} y={it.fillY} width={Wd} height="1.6" fill="#fff" opacity="0.55" clipPath={`url(#ylo-fill-${it.c.k})`} />
                  <path d={load.body} transform={tf} fill={`url(#${load.texture})`} />
                  <g transform={tf}>
                    {load.decor.map((p, i) => (
                      <path key={i} d={p.d} fill={p.fill} stroke={p.stroke} strokeWidth={p.sw} strokeDasharray={p.dash} strokeLinecap="round" strokeLinejoin="round" opacity={p.op} />
                    ))}
                    <path d={load.body} fill="none" stroke={load.outline} strokeWidth="1.3" strokeLinejoin="round" />
                  </g>
                </g>
              );
            })}
          </svg>
          <div className="ylo-art-labels">
            {items.map((it) => (
              <span key={it.c.k} style={{ left: `${(it.cx / VB) * 100}%`, opacity: (!ks.length || ks.includes(it.c.k)) ? 1 : 0.4 }}>
                <b className="num">{num(it.c.total_t, 0)}</b><small className="num">{Math.round((it.c.total_t / totT) * 100)}%</small>
              </span>
            ))}
          </div>
        </div>
        <div className="ylo-tons" role="group" aria-label={L("Where the harvest came from", "من أين جاء الحصاد")}>
          {order.map((c) => (
            <button key={c.k} type="button" aria-pressed={ks.includes(c.k)} onClick={() => pick(c.k)} style={{ opacity: (!ks.length || ks.includes(c.k)) ? 1 : 0.55 }}>
              <i style={{ background: pal[c.k - 1] }} aria-hidden />
              <span className="num">{rangeOf(c)}</span>
              <b className="num">{num(c.total_t, 0)} {L("t", "طن")}</b>
              <small className="num">{Math.round((c.total_t / totT) * 100)}%</small>
            </button>
          ))}
        </div>
      </div>
      <p className="ylo-text">
        {cur ? L(`${Math.round((cur.total_t / totT) * 100)}% of the harvest came from ${Math.round(cur.pct)}% of the area.`,
          `${Math.round((cur.total_t / totT) * 100)}% من الحصاد جاء من ${Math.round(cur.pct)}% من المساحة.`)
          : L("Each yield class has a load, filled with its colour by its tonnes (the biggest is full). The load follows the field's crop. Tap a class to see where it is.",
            "لكل فئة إنتاج حمولة يمتلئ لونها بقدر أطنانها (الأكبر ممتلئة). الشكل يتبع محصول الحقل. اضغط فئة لترى مكانها.")}
      </p>
    </section>
  );
}
