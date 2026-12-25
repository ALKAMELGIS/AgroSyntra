import { Check, ChevronDown, Cloud, Loader2, BookmarkPlus, Lock, Sparkles, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/design-system/components";
import { Floating } from "@/design-system/Floating";
import { api, imageUrl, releaseImageUrl, type FieldT, type Job, type Observation, type Scene } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { currentLang } from "@/lib/i18n";
import { dateShort, daysAgo, iso, num, thumbPath } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { ClassDetailToggle, ClassFilterChip, IndexScale } from "@/gis/IndexScale";
import { useClassFilter } from "@/gis/classFilter";
import { contrastRange } from "@/lib/live";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexColor, indexChipCss, indexPosition, featureOf, observationImage, observationMapReady, type FieldIndex } from "./indices";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import { PlayButton } from "./IndexPlayer";
import { analyse, analysing, prefetchAnalyses, warmImage } from "./analyse";
import { fmtReading, useIndexMeans } from "./useIndexMeans";
import { COMPOSITES, compositeOf, mapLayerForIndex, useWorkspace, type Composite, type ImageRes } from "./workspace";

/** A date in the strip: an analysed observation and/or a catalogue scene not analysed yet for this index. */
type Card = { key: string; date: string; sceneId: string; obs: Observation | null; cloud: number | null };

const CLEAR = 0.3;
/** field:index → when its strip was last back-filled in this browser session (re-tried after a while if images are
 *  still missing, e.g. dates analysed for statistics only by the Status tab). */
const filled = new Map<string, number>();
const REFILL_MS = 3 * 60_000;
/** Dates on each side of the selected one analysed ahead, so stepping through the strip is instant. */
const AHEAD = 2;

function CardThumb({ field, ix, o, contrast }: { field: FieldT; ix: FieldIndex; o: Observation | null; contrast: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);
  const [broken, setBroken] = useState(false); // an unreadable stored image falls back to the coloured outline
  const path = o && observationMapReady(o) ? observationImage(o, contrast) : null;
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    setBroken(false);
    if (!path || !seen) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => undefined);
    return () => { live = false; releaseImageUrl(path); };
  }, [path, seen]);
  const cloudy = o != null && o.valid_fraction < CLEAR;
  return (
    <span ref={ref} className="ixd-thumb">
      {src && !cloudy && !broken ? <img src={src} alt="" draggable={false} decoding="async" onError={() => setBroken(true)} /> : (
        <svg viewBox="0 0 64 64" aria-hidden>
          <path d={thumbPath(field.geometry, 64, 4)} fill={cloudy ? "#D0D5DD" : o?.mean != null ? indexColor(ix, o.mean) : "rgba(255,255,255,.08)"}
            stroke={o ? "none" : "rgba(255,255,255,.45)"} strokeDasharray={o ? undefined : "3 3"} strokeWidth={1.2} />
        </svg>
      )}
      {cloudy && <Cloud className="ixd-thumb-cloud" size={18} />}
    </span>
  );
}

/**
 * OneSoil-style index dock on the map: a strip of date cards (thumbnail · date · value · change), and under it the
 * index selector ("Contrasted NDVI ▾") with a horizontal legend. Works on the existing workspace map only.
 */
export function IndexDock({ field, onSaveLayer, savingLayer, onPlay }: {
  field: FieldT; onSaveLayer?: () => void; savingLayer?: boolean;
  /** play the clear dates on the map (shown when there are two or more) */
  onPlay?: { count: number; preparing: boolean; start: () => void };
}) {
  const { can, has } = useAuth();
  const toast = useToast();
  const { activeIndex: ix, setIndexLayerVisible, activeObservation, setActiveObservation, contrast, mapLayer, detail, setDetail } = useWorkspace();
  const comp = compositeOf(mapLayer);
  const obs = useFieldIndexObservations(field.id);
  const scenes = useApi<Scene[]>(`/fields/${field.id}/scenes?start=${daysAgo(180)}&end=${iso(new Date())}&max_cloud=60`, [field.id]);
  const [busy, setBusy] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const info = INDEX_INFO[ix];
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId, () => { setJobId(null); void obs.all.reloadSilent(); }, 1500);
  useEffect(() => { if (jobId && job?.status === "running") void obs.all.reloadSilent(); }, [jobId, job?.progress]); // eslint-disable-line react-hooks/exhaustive-deps

  const cards = useMemo<Card[]>(() => {
    const byScene = new Map<string, Observation>();
    for (const o of obs.pick(ix).data ?? []) byScene.set(o.scene_id, o);
    const out = new Map<string, Card>();
    for (const s of scenes.data ?? []) out.set(s.id, { key: s.id, date: s.date, sceneId: s.id, obs: byScene.get(s.id) ?? null, cloud: s.cloud_cover });
    for (const o of byScene.values()) if (!out.has(o.scene_id)) out.set(o.scene_id, { key: o.scene_id, date: o.date, sceneId: o.scene_id, obs: o, cloud: o.cloud_cover });
    // one card per day (S2A/S2B or two tiles on one date): prefer the analysed one, then the clearer one
    const perDay = new Map<string, Card>();
    for (const c of out.values()) {
      const cur = perDay.get(c.date);
      const score = (x: Card) => (x.obs ? 2 : 0) + (x.obs ? x.obs.valid_fraction : 1 - (x.cloud ?? 100) / 100);
      if (!cur || score(c) > score(cur)) perDay.set(c.date, c);
    }
    return [...perDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [obs, ix, scenes.data]);

  const deltas = useMemo(() => {
    const d = new Map<string, number | null>();
    let prev: number | null = null;
    for (const c of cards) {
      const v = c.obs && c.obs.valid_fraction >= CLEAR ? c.obs.mean : null;
      d.set(c.key, v != null && prev != null ? v - prev : null);
      if (v != null) prev = v;
    }
    return d;
  }, [cards]);

  // OneSoil shows every date with its picture: fill the strip in one background job (stats + images, all dates)
  useEffect(() => {
    const key = `${field.id}:${ix}`;
    if (jobId || Date.now() - (filled.get(key) ?? 0) < REFILL_MS || !can("analysis:run") || !has("timeseries") || scenes.loading || obs.all.loading || !cards.length) return;
    const missing = cards.filter((c) => !c.obs || (!observationMapReady(c.obs) && c.obs.valid_fraction >= CLEAR)).length;
    if (missing < 2) return;
    filled.set(key, Date.now());
    api<Job>(`/fields/${field.id}/timeseries`, { body: { start: daysAgo(180), end: iso(new Date()), indices: [ix], max_cloud: 60, max_scenes: 40, images: true } })
      .then((j) => setJobId(j.id))
      .catch(() => undefined); // plan without time series / no credits: cards still analyse one by one on click
  }, [field.id, ix, cards, scenes.loading, obs.all.loading, jobId, can, has]);

  const activeKey = activeObservation && activeObservation.index === ix ? activeObservation.scene_id : null;
  // keep the selected date in view (newest on first open)
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const on = el.querySelector<HTMLElement>(".ixd-card.is-on");
    // scroll only the strip itself (scrollIntoView would also scroll the page sideways on phones)
    if (on) {
      const a = on.getBoundingClientRect(), b = el.getBoundingClientRect();
      el.scrollTo({ left: el.scrollLeft + (a.left + a.width / 2) - (b.left + b.width / 2), behavior: "smooth" });
    }
    else el.scrollLeft = el.scrollWidth;
  }, [activeKey, cards.length]);

  // read ahead around the selected date: neighbours' images into the cache, unanalysed neighbours computed in the
  // background (two at a time, dropped when the selection moves on) — the next click shows at once
  useEffect(() => {
    if (!cards.length) return;
    let at = activeKey ? cards.findIndex((c) => c.sceneId === activeKey) : cards.length - 1;
    if (at < 0) at = cards.length - 1;
    const near: Card[] = [];
    for (let d = 1; d <= AHEAD; d++) for (const i of [at - d, at + d]) if (cards[i]) near.push(cards[i]);
    const todo: string[] = [];
    for (const c of [cards[at], ...near]) {
      if (c.obs && observationMapReady(c.obs)) warmImage(c.obs, contrast);
      else if (can("analysis:run") && !jobId && (!c.obs || c.obs.valid_fraction >= CLEAR) && (c.cloud == null || c.cloud < 60)) todo.push(c.sceneId);
    }
    const t = window.setTimeout(() => prefetchAnalyses(field.id, ix, todo), 250); // let the click's own work go first
    return () => window.clearTimeout(t);
  }, [activeKey, cards, ix, contrast, jobId, field.id, can]);

  const open = async (c: Card) => {
    setIndexLayerVisible(true);
    if (c.obs && observationMapReady(c.obs)) { setActiveObservation(c.obs); return; }
    if (c.obs && c.obs.valid_fraction < CLEAR) { toast(`${dateShort(c.date)}: the field was covered by clouds`); }
    // live tiles render this date immediately; statistics follow from the analysis below
    setActiveObservation(c.obs ?? { id: `live:${c.sceneId}`, scene_id: c.sceneId, date: c.date, index: ix, mean: null, median: null, std: null, p10: null, p90: null,
      min: null, max: null, valid_fraction: 1, cloud_cover: c.cloud, corners: null, image_url: null });
    if (!can("analysis:run")) return;
    setBusy(c.key);
    try {
      const fresh = await analyse(field.id, c.sceneId, ix);
      // only take over the map if the user is still on this date
      setActiveObservation((cur) => (!cur || cur.scene_id === c.sceneId ? fresh : cur));
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy((b) => (b === c.key ? null : b)); }
  };

  // Contrast: the values its colours span on this image (p10–p90 padded, as the tiles stretch), not "Min / Max"
  const cRange = !contrast || activeObservation?.index !== ix ? null
    : activeObservation.range_contrast ?? (activeObservation.p10 != null && activeObservation.p90 != null ? contrastRange(ix, activeObservation.p10, activeObservation.p90) : null);
  const legendLabels: [string, string] = cRange ? [cRange[0].toFixed(2), cRange[1].toFixed(2)] : contrast ? ["Min", "Max"] : info.range;
  const nav = useNavigate();
  const phShares = activeObservation?.index === ix ? activeObservation.class_shares : null;
  const phHa = phShares && phShares.length === (indexClasses(ix) ?? []).length ? phShares.map((x) => x * field.area_ha) : null;
  // Contrast spreads the classes over this image's own range: their hectares come from the image's pixels, asked for
  // once a class is chosen
  const cf = useClassFilter();
  const ao = activeObservation && activeObservation.index === ix && activeObservation.p10 != null && activeObservation.p90 != null && activeObservation.p90 > activeObservation.p10 ? activeObservation : null;
  const cr = ao ? contrastRange(ix, ao.p10!, ao.p90!) : null;
  const contrastHa = useApi<{ classes_ha: number[] }>(contrast && ao && cr && cf.ix === ix && cf.colors.length ? `/fields/${field.id}/class-areas/${encodeURIComponent(ao.scene_id)}/${ix}?lo=${cr[0]}&hi=${cr[1]}` : null, [field.id, ao?.scene_id, ix, cr?.[0], cr?.[1], contrast, cf.colors.length > 0], { cache: true });
  const loading = (scenes.loading || obs.all.loading) && !cards.length;

  return (
    <div className="ixd" role="region" aria-label={`${info.label} by date`}>
      {/* phones: the dock is the top of the field's sheet — its name first, then dates, index and hectares */}
      <div className="ixd-ph-head">
        <span className="ixd-ph-grip" aria-hidden />
        <b className="truncate">{field.name}</b>
        <span className="ixd-ph-sub truncate num">{field.crops?.[0]?.crop ?? (currentLang() === "ar" ? "بلا محصول" : "No crop")} · {field.area_ha.toFixed(1)} {currentLang() === "ar" ? "هـ" : "ha"}</span>
        <button type="button" className="ixd-ph-close" aria-label={currentLang() === "ar" ? "إغلاق الحقل" : "Close the field"} onClick={() => nav("/fields")}><X size={18} /></button>
      </div>
      <div className="ixd-strip" ref={strip} role="listbox" aria-label="Satellite dates">
        {onPlay && !comp && onPlay.count > 1 && <PlayButton onClick={onPlay.start} disabled={onPlay.preparing} />}
        {loading && Array.from({ length: 5 }, (_, i) => <span key={i} className="ixd-card ixd-card--ghost" />)}
        {!loading && !cards.length && (
          <span className="ixd-empty">{scenes.error ? "Satellite catalogue unavailable — try again shortly" : "No Sentinel-2 dates in the last 6 months"}</span>
        )}
        {cards.map((c) => {
          const o = c.obs;
          const cloudy = o != null && o.valid_fraction < CLEAR;
          const d = deltas.get(c.key) ?? null;
          const on = activeKey === c.sceneId;
          return (
            <button key={c.key} type="button" role="option" aria-selected={on} className={`ixd-card ${on ? "is-on" : ""} ${!o ? "is-new" : ""}`}
              onClick={() => void open(c)} aria-busy={busy === c.key || analysing(field.id, c.sceneId, ix)}
              title={o ? `${info.label} ${num(o.mean)} · ${Math.round(o.valid_fraction * 100)}% clear` : `Not analysed yet · ${c.cloud != null ? `${Math.round(c.cloud)}% cloud in the tile` : ""}`}>
              <CardThumb field={field} ix={ix} o={o} contrast={contrast} />
              {busy === c.key && <Loader2 className="ixd-spin" size={18} />}
              <span className="ixd-date">{dateShort(c.date)}</span>
              <span className="ixd-val">
                {cloudy ? <span className="ixd-cloudy">Clouds</span> : o?.mean != null ? <b className="num">{num(o.mean)}</b> : <span className="ixd-cloudy">{c.cloud != null ? `☁ ${Math.round(c.cloud)}%` : "—"}</span>}
                {d != null && <span className={`ixd-delta num ${d < 0 ? "is-down" : "is-up"}`}>{d >= 0 ? "+" : "−"}{num(Math.abs(d))}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="ixd-bar">
        <IndexPicker fieldId={field.id} sceneId={activeObservation?.scene_id} />
        <ResolutionToggle />
        {comp ? (
          <div className="ixd-legend"><span className="num">{COMPOSITES.find((c) => c.id === comp)!.bands}</span><span className="subtle">{COMPOSITES.find((c) => c.id === comp)!.desc}</span></div>
        ) : (
          <div className="ixd-legend" dir="ltr" aria-label={`Colour scale ${legendLabels[0]} to ${legendLabels[1]}`}>
            <span className="num">{legendLabels[0]}</span>
            <IndexScale ix={ix} contrast={contrast} className="ixd-ramp" interactive detail={detail} />
            <span className="num">{legendLabels[1]}</span>
            {!contrast && <ClassDetailToggle value={detail} onChange={setDetail} />}
            <ClassFilterChip ix={ix} contrast={contrast} shares={!contrast && activeObservation && activeObservation.index === ix ? activeObservation.class_shares : null} classHa={contrast ? contrastHa.data?.classes_ha ?? null : null} areaHa={field.area_ha} inline />
          </div>
        )}
        {jobId ? <span className="ixd-loading num"><Loader2 size={13} className="ixd-spin-inline" /> {Math.round((job?.progress ?? 0) * 100)}%</span>
          : <span className="ixd-clouds"><i /> Clouds</span>}
        {!comp && (
          <div className="ixd-ha" dir="ltr">
            {!contrast && detail === 5 && phHa
              ? (indexClasses(ix) ?? []).map((c, i) => <span key={c.color} title={`${currentLang() === "ar" ? c.ar : c.en}`}><b className="num">{fmtHa(phHa[i])}</b><small>{currentLang() === "ar" ? "هـ" : "ha"}</small></span>)
              : [0, 0.25, 0.5, 0.75, 1].map((t, i) => <span key={i} className="num ixd-ha-tick">{contrast ? (cRange ? (cRange[0] + (cRange[1] - cRange[0]) * t).toFixed(2) : i === 0 ? "Min" : i === 4 ? "Max" : "") : (Number(info.range[0]) + (Number(info.range[1]) - Number(info.range[0])) * t).toFixed(2).replace(/\.?0+$/, "") || "0"}</span>)}
          </div>
        )}
        {onSaveLayer && (
          <button type="button" className="ixd-save" onClick={onSaveLayer} disabled={savingLayer} title="Save this map as a layer (Layers panel)">
            {savingLayer ? <Loader2 size={14} className="ixd-spin-inline" /> : <BookmarkPlus size={14} />}<span>Save layer</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** 10 m (Sentinel-2's own pixels), 5 m or 2.5 m (the default) from the CESBIO super-resolution models, marked as
 *  AI-enhanced. Layers that need red edge or SWIR come at 5 m when 2.5 is chosen. Shown only when the server has the
 *  models; each date's enhanced image costs credits once and is kept. */
export function ResolutionToggle() {
  const { imageRes, setImageRes } = useWorkspace();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const info = useApi<{ available: boolean; credits: number; models: Record<string, { name: string; bands: string[] }> }>("/superres/info", []);
  if (!info.data?.available || !can("analysis:run")) return null;
  const ar = currentLang() === "ar";
  const n = info.data.credits;
  const m = (r: string) => info.data!.models?.[r]?.name ?? "";
  const tip = (r: 5 | 2.5) => ar
    ? `صورة ${r === 5 ? "5" : "2.5"} م محسّنة بالذكاء الاصطناعي (${m(r === 5 ? "5" : "2.5")}). التفاصيل يقدّرها النموذج ولا تقيسها.${r === 2.5 ? " المؤشرات التي تحتاج الحافة الحمراء أو SWIR تأتي بدقة 5 م." : ""} ${n} رصيد لكل تاريخ، ومجاناً عند فتحها مرة أخرى.`
    : `AI-enhanced ${r} m image (${m(r === 5 ? "5" : "2.5")}). The detail is estimated by the model, not measured.${r === 2.5 ? " Layers that need red edge or SWIR come at 5 m." : ""} ${n} credits per date, free when opened again.`;
  const label = (r: ImageRes) => `${r === 2.5 ? "2.5" : r} ${ar ? "م" : "m"}`;
  const sub = (r: ImageRes) => r === 10
    ? (ar ? "بكسلات Sentinel-2 الأصلية" : "Sentinel-2's own pixels")
    : r === 5 ? (ar ? "محسّنة · كل النطاقات" : "AI-enhanced · all bands")
    : (ar ? "محسّنة · الأوضح (RGB و NIR)" : "AI-enhanced · sharpest (RGB, NIR)");
  const pick = (r: ImageRes) => { setImageRes(r); setOpen(false); };
  return (
    <div className="ixd-res" ref={ref} data-no-i18n>
      <button type="button" className="ixd-res-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        title={imageRes === 10 ? undefined : tip(imageRes)} aria-label={`${ar ? "دقة الصورة" : "Image resolution"}: ${label(imageRes)}`}>
        {imageRes !== 10 && <Sparkles size={12} aria-hidden />}<span className="num">{label(imageRes)}</span><ChevronDown size={14} aria-hidden />
      </button>
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} className="ixd-res-menu" label={ar ? "دقة الصورة" : "Image resolution"}>
        <p className="ixd-menu-title">{ar ? "دقة الصورة" : "Image resolution"}</p>
        {([2.5, 5, 10] as ImageRes[]).map((r) => (
          <button key={r} type="button" role="menuitemradio" aria-checked={imageRes === r} onClick={() => pick(r)} title={r === 10 ? undefined : tip(r)}>
            <span className="ixd-res-ic">{r !== 10 ? <Sparkles size={14} aria-hidden /> : null}</span>
            <span className="ixd-menu-text"><b className="num">{label(r)}</b><small>{sub(r)}</small></span>
            {imageRes === r && <Check size={15} aria-hidden />}
          </button>
        ))}
        <p className="ixd-res-note">{ar ? `التفاصيل في 5 و 2.5 م يقدّرها النموذج. ${n} رصيد لكل تاريخ، مرة واحدة.` : `5 and 2.5 m detail is estimated by the model. ${n} credits per date, once.`}</p>
      </Floating>
    </div>
  );
}

/** "Contrasted NDVI ▾" — indices and band combinations, plus the colour scale; shared by the map dock and the field page
 *  previews. A band combination (natural colour, colour infrared, agriculture, SWIR) shows the picked date as a picture. */
/** The index list. With a field and an image, every row shows the field's reading in that index and where it falls
 *  on the index's scale, under one line on what the index is for (the scales alone look alike). */
export function IndexPicker({ variant = "light", up = true, fieldId, sceneId }: { variant?: "light" | "dark"; up?: boolean; fieldId?: string | null; sceneId?: string | null }) {
  const { activeIndex: ix, setActiveIndex, mapLayer, setMapLayer, setIndexLayerVisible, contrast, setContrast } = useWorkspace();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const means = useIndexMeans(fieldId, sceneId, menu);
  const comp = compositeOf(mapLayer);
  const compInfo = comp ? COMPOSITES.find((c) => c.id === comp)! : null;
  const { has } = useAuth();
  const toast = useToast();
  const locked = (k: FieldIndex) => !has(featureOf(k));
  const pick = (k: FieldIndex) => {
    if (locked(k)) { toast(`${INDEX_INFO[k].label} is included in the Basic plan and above — see Billing to upgrade`); setMenu(false); return; }
    setActiveIndex(k); setMapLayer(mapLayerForIndex(k)); setIndexLayerVisible(true); setMenu(false);
  };
  const pickComposite = (c: Composite) => { setMapLayer({ kind: "satellite", composite: c }); setIndexLayerVisible(true); setMenu(false); };
  const group = INDEX_GROUPS.find((g) => g.id === INDEX_INFO[ix].group)!;
  return (
    <div className={`ixd-pick ixd-pick--${variant}`} ref={ref}>
      <button type="button" className="ixd-pick-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
        {compInfo ? <b>{compInfo.label}</b> : <>
          {variant === "dark" ? <span className="ixd-pick-mode">{group.label}</span> : contrast && <span className="ixd-pick-mode">Contrast</span>}
          <b>{INDEX_INFO[ix].label}</b>
        </>}
        <ChevronDown size={14} />
      </button>
      <Floating anchor={ref} open={menu} onClose={() => setMenu(false)} className={`ixd-menu ${up ? "" : "ixd-menu--down"}`} label="Indices and band combinations">
          <p className="ixd-menu-title">Indices and band combinations</p>
          <div className="ixd-mode" role="group" aria-label="Colour scale">
            <button type="button" aria-pressed={!contrast} disabled={!!comp} onClick={() => setContrast(false)}>Classes</button>
            <button type="button" aria-pressed={contrast} disabled={!!comp} onClick={() => setContrast(true)}>Contrast</button>
          </div>
          {INDEX_GROUPS.map((g) => (
            <div key={g.id} className="ixd-menu-group">
              <p>{g.label}</p>
              {g.indices.map((k) => (
                <button key={k} type="button" role="menuitemradio" aria-checked={!comp && k === ix} aria-disabled={locked(k) || undefined} className={locked(k) ? "is-locked" : undefined} onClick={() => pick(k)}>
                  <span className="ixd-menu-text" title={INDEX_INFO[k].formula}><b>{INDEX_INFO[k].label}</b><small>{INDEX_INFO[k].desc}</small></span>
                  <Reading ix={k} v={means?.[k]} />
                  {locked(k) ? <Lock size={13} aria-label="Not in your plan" /> : !comp && k === ix && <Check size={15} />}
                </button>
              ))}
            </div>
          ))}
          <div className="ixd-menu-group">
            <p>Band combinations</p>
            {COMPOSITES.map((c) => (
              <button key={c.id} type="button" role="menuitemradio" aria-checked={comp === c.id} onClick={() => pickComposite(c.id)}>
                <span className="ixd-menu-ramp" style={{ background: c.swatch }} />
                <span className="ixd-menu-text" title={c.desc}><b>{c.label}</b><small className="num">{c.bands}</small></span>
                {comp === c.id && <Check size={15} />}
              </button>
            ))}
          </div>
      </Floating>
    </div>
  );
}

/** One index's reading on the open image: the value, and a mark where it falls on the index's own scale. */
function Reading({ ix, v }: { ix: FieldIndex; v: number | undefined }) {
  const has = v != null && Number.isFinite(v);
  return (
    <span className="ixd-read" dir="ltr">
      {has && <em className="num">{fmtReading(v!)}</em>}
      <i className="ixd-read-bar" style={{ background: indexChipCss(ix) }}>{has && <u style={{ left: `${indexPosition(ix, v!) * 100}%` }} />}</i>
    </span>
  );
}

const fmtHa = (v: number) => (v >= 100 ? Math.round(v).toString() : v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ""));
