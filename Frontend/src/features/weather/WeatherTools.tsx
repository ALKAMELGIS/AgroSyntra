import type { Map as MlMap } from "maplibre-gl";
import { Cloud, X, Gauge, CloudRain, CloudSun, Droplet, Droplets, Leaf, Snowflake, SprayCan, Thermometer, ThermometerSun, Wind, type LucideIcon } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type { FieldT } from "@/lib/api";
import { DEFAULT_STYLE, LAYERS, layerOf, scaleColor, type LayerDef, type LayerId, type Style } from "./layers";
import { forecast, isLimitError, LIMIT, limitText, MODELS, savedModel, type ModelId, type Place } from "./openMeteo";
import { L } from "./WeatherCards";
import { WeatherLayer, type LayerState } from "./WeatherLayer";
import { useFreeColumn } from "./freeColumn";
import { PointPopup } from "./PointPopup";
import { inPolygon } from "./regions";
import "./weather-tools.css";
const WeatherAnalysis = lazy(() => import("./WeatherAnalysis").then((m) => ({ default: m.WeatherAnalysis })));

const KEY = "ags.wx.tools";
type Saved = { layer: LayerId; style: Style; on?: boolean };
function load(): Saved {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s?.layer && LAYERS.some((l) => l.id === s.layer)) return { layer: s.layer, style: { ...DEFAULT_STYLE, ...s.style }, on: !!s.on }; } catch { /* none */ }
  return { layer: "temperature", style: DEFAULT_STYLE };
}
/** each layer's button in the rail: its icon on its own colours (the legend's), so the column reads at a glance */
const ICON: Record<LayerId, LucideIcon> = { temperature: Thermometer, wind: Wind, rain: CloudRain, clouds: Cloud, humidity: Droplet, pressure: Gauge, et0: Droplets, heat: ThermometerSun, frost: Snowflake, disease: Leaf, spray: SprayCan };
/** each layer's own hue: the icon's colour in the rail, its fill when chosen */
const HUE: Record<LayerId, string> = { temperature: "#E4572E", wind: "#7B5EA7", rain: "#2E7FC0", clouds: "#7D8790", humidity: "#2B9FB5", pressure: "#5B4FB8", et0: "#C98A04", heat: "#D9480F", frost: "#3B82C4", disease: "#3E8E41", spray: "#C2410C" };
/** the key's bar: low at the bottom, high at the top */
function keyRamp(d: LayerDef, lo?: number, hi?: number, dir = "0deg"): string {
  if (d.stops) { // the part of the fixed scale the view spans, so the key's colours are the map's
    const a = lo ?? d.stops[0][0], b = hi ?? d.stops[d.stops.length - 1][0];
    const c = Array.from({ length: 7 }, (_, i) => `rgb(${scaleColor(d.stops!, a + ((b - a) * i) / 6).join(",")})`);
    return `linear-gradient(${dir}, ${c.join(", ")})`;
  }
  if (d.pair) return `linear-gradient(${dir}, ${d.pair[1]}, #F2F2EE 50%, ${d.pair[0]})`;
  const c = d.legend.map(([x]) => x).filter((x) => x !== "transparent");
  return `linear-gradient(${dir}, ${(c.length > 1 ? c : ["#F2F4F2", ...c]).join(", ")})`;
}
/** The point tool's own mark: a map pin with a small sun beside it — "the weather here". */
const PinWeatherIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M10 21s-6-5.6-6-10.5A6 6 0 0116 10.5C16 15.4 10 21 10 21z" /><circle cx="10" cy="10.5" r="2.2" />
    <circle cx="19" cy="5" r="2" /><path d="M19 1.2v.8M22.8 5H22M21.7 2.3l-.6.6" />
  </svg>
);
/** The analysis tool's own mark: a dashed frame (this view) with three bars in it (its numbers). */
const AreaChartIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
    <path d="M3 8V5a2 2 0 012-2h3M16 3h3a2 2 0 012 2v3M21 16v3a2 2 0 01-2 2h-3M8 21H5a2 2 0 01-2-2v-3" />
    <path d="M8 16v-3M12 16V8M16 16v-5" strokeWidth="2.2" />
  </svg>
);
/** Is a point inside a field's boundary (bbox first, then each polygon, holes counted). */
const inField = (f: FieldT, lon: number, lat: number) =>
  lon >= f.bbox[0] && lon <= f.bbox[2] && lat >= f.bbox[1] && lat <= f.bbox[3]
  && (f.geometry?.coordinates ?? []).some((poly) => inPolygon(lon, lat, poly as [number, number][][]));

type Pin = { id: number; lon: number; lat: number; place?: Place; error?: string };

/**
 * Weather tools of the map tool column: live weather on the fields (a weather
 * layer with wind streaks, legend) and weather at a point (crosshair; each click drops a pin and opens its card).
 * The layer, the field card and the point card all use the same model, so their numbers agree.
 */
export function WeatherTools({ map, fields, pickRef }: {
  map: MlMap | null; fields: FieldT[]; selected?: FieldT | null;
  /** set while the point tool is on: the map's click goes here first */
  pickRef: MutableRefObject<((lngLat: [number, number]) => boolean) | null>;
}) {
  const [saved, setSaved] = useState<Saved>(load);
  // the weather stays on (and is remembered) until it is turned off: closing the rail, other tools or a reload keep it
  const live = !!saved.on;
  const [rail, setRail] = useState(false);
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 520px)").matches);
  useEffect(() => { const q = window.matchMedia("(max-width: 520px)"); const f = () => setPhone(q.matches); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, []);
  const [opa, setOpa] = useState(false); // the opacity slider, opened from its icon under the key
  const [point, setPoint] = useState(false);
  const [model] = useState<ModelId>(savedModel);
  const save = (s: Saved) => { setSaved(s); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private */ } };
  const setLive = (on: boolean) => save({ ...saved, on });
  /** a layer of the rail: on (and drawn), or off when it is the one already on */
  const pickLayer = (id: LayerId) => save({ ...saved, layer: id, on: !(live && saved.layer === id) });

  const [layerState, setLayerState] = useState<LayerState>({ status: "idle" });
  const [reload, setReload] = useState(0);
  const [analysisOpen, setAnalysisOpen] = useState(false);

  // ── point tool ──
  const [pins, setPins] = useState<Pin[]>([]);
  const [activePin, setActivePin] = useState<number | null>(null);
  const seq = useRef(0);
  const [, force] = useState(0);
  const pick = useCallback((ll: [number, number]) => {
    const id = ++seq.current;
    setPins((ps) => [...ps, { id, lon: ll[0], lat: ll[1] }]);
    setActivePin(id);
    forecast([ll], model, { pastDays: 1, days: 4 })
      .then(([place]) => setPins((ps) => ps.map((p) => (p.id === id ? { ...p, place } : p))))
      .catch((e) => setPins((ps) => ps.map((p) => (p.id === id ? { ...p, error: isLimitError(e) ? LIMIT : e instanceof Error ? e.message : String(e) } : p))));
    return true;
  }, [model]);
  useEffect(() => {
    pickRef.current = point ? pick : null;
    if (map) map.getCanvas().style.cursor = point ? "crosshair" : "";
    return () => { pickRef.current = null; if (map) map.getCanvas().style.cursor = ""; };
  }, [point, pick, map, pickRef]);
  useEffect(() => {
    if (!point) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setPoint(false); setPins([]); setActivePin(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [point]);
  // pins follow the map
  useEffect(() => {
    if (!map || !pins.length) return;
    const f = () => force((x) => x + 1);
    map.on("move", f);
    return () => { map.off("move", f); };
  }, [map, pins.length]);

  const host = map?.getContainer() ?? null;
  const colRef = useFreeColumn(host, live || point);
  const pin = pins.find((p) => p.id === activePin);
  // a pick inside a field gives that field's card (its crop's water use and risks); the field's status page opens from a
  // click on the field only while the point tool is off — the two never share a click
  const pinField = pin ? fields.find((f) => inField(f, pin.lon, pin.lat)) : undefined;


  // the layer's key (design B): a small pill at the bottom start, just above the map legend — never by the buttons
  const [keyHost, setKeyHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!host || !live) { setKeyHost(null); return; }
    const find = () => setKeyHost(host.closest(".ws-map-canvas")?.querySelector<HTMLElement>(":scope > .wx-legends") ?? null);
    find(); const t = window.setTimeout(find, 400);
    return () => window.clearTimeout(t);
  }, [host, live]);
  const keyPill = live ? (() => {
    const d = layerOf(saved.layer);
    const Icon = ICON[d.id];
    const ex = layerState.extremes ?? [];
    const hi = ex.find((e) => e.hi)?.v, lo = ex.find((e) => !e.hi)?.v;
    const dec = d.unit === "mm/h" ? 1 : 0;
    const u = d.unit === "°C" ? "°" : "";
    const right = hi != null ? `${hi.toFixed(dec)}${u}` : L(...(d.legend[d.legend.length - 1].slice(1) as [string, string]));
    const left = lo != null ? `${lo.toFixed(dec)}${u}` : "";
    return (
      <span className={`wt-keyb${opa ? " is-opa" : ""}${keyHost ? "" : " is-free"}`} data-testid="wt-legend" data-layer={d.id} title={`${L(d.en, d.ar)} — ${L(d.ruleEn, d.ruleAr)}`} data-no-i18n>
        <Icon size={14} strokeWidth={2} aria-hidden style={{ color: HUE[d.id] }} />
        <span className="wt-keyb-name">{L(d.en, d.ar)}</span>
        <span className="wt-keyb-scale" dir="ltr">
          {left && <span className="num">{left}</span>}
          <i className="wt-keyb-bar" style={{ background: keyRamp(d, lo, hi, "90deg") }} />
          <span className="num">{right}{d.unit && d.unit !== "°C" ? ` ${d.unit}` : d.unit === "°C" ? "C" : ""}</span>
        </span>
        {opa && (
          <input type="range" min={20} max={100} step={5} value={Math.round(saved.style.opacity * 100)} data-testid="wt-opacity" autoFocus className="wt-keyb-range"
            aria-label={L("Layer opacity", "شفافية الطبقة")} aria-valuetext={`${Math.round(saved.style.opacity * 100)} %`}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpa(false); } }}
            onChange={(e) => save({ ...saved, style: { ...saved.style, opacity: +e.target.value / 100 } })} />
        )}
        <button type="button" className="wt-keyb-btn" data-testid="wt-opacity-btn" aria-expanded={opa} onClick={() => setOpa((o) => !o)}
          aria-label={L("Layer opacity", "شفافية الطبقة")} title={`${L("Layer opacity", "شفافية الطبقة")} · ${Math.round(saved.style.opacity * 100)} %`}>
          <Droplet size={13} aria-hidden />
        </button>
      </span>
    );
  })() : null;

  const buttons = (
    <>
      <span className="wt-rail-anchor">
        <button type="button" aria-pressed={live} aria-expanded={rail} className={`wt-live-btn${live || rail ? " active" : ""}`}
          onClick={() => { if (!rail && !live) setLive(true); setRail((r) => !r); }}
          aria-label={L("Live weather on the fields", "الطقس المباشر على الحقول")} title={L("Weather layers", "طبقات الطقس")}>
          <CloudSun size={16} />{live && <i className="wt-on-dot" aria-hidden />}
        </button>
        {(() => {
          const sheet = (<>
        {rail && <button type="button" className="wt-rail-scrim" aria-label={L("Close weather layers", "إغلاق طبقات الطقس")} onClick={() => setRail(false)} />}
        {rail && (
          <span className="wt-rail" role="radiogroup" aria-label={L("Weather layer", "طبقة الطقس")} data-no-i18n>
            {/* phones: the rail is a bottom sheet — a title, then every layer as a named tile */}
            <span className="wt-rail-head"><b>{L("Weather on the map", "الطقس على الخريطة")}</b>
              <button type="button" className="wt-rail-close" onClick={() => setRail(false)} aria-label={L("Close", "إغلاق")}><X size={17} aria-hidden /></button></span>
            {(["weather", "risk"] as const).map((g, gi) => (
              <span key={g} className="wt-rail-group">
                {gi > 0 && <i className="wt-rail-sep" aria-hidden />}
                {LAYERS.filter((l) => l.group === g).map((l) => { const Icon = ICON[l.id]; const on = live && saved.layer === l.id; return (
                  <button key={l.id} type="button" role="radio" aria-checked={on} className={`wt-rail-btn${on ? " is-on" : ""}`} data-testid={`wt-layer-${l.id}`}
                    style={{ ["--hue" as string]: HUE[l.id] }} onClick={() => pickLayer(l.id)} aria-label={L(l.en, l.ar)} title={L(l.en, l.ar)}>
                    <Icon size={14} strokeWidth={2} aria-hidden /><span className="wt-rail-name">{L(l.en, l.ar)}</span>
                  </button>); })}
              </span>
            ))}
            <i className="wt-rail-sep" aria-hidden />
            {/* the two tools of the weather, square (layers are round): weather at a point, and the analysis of the view */}
            <button type="button" className={`wt-rail-btn wt-rail-tool wt-rail-point${point ? " is-on" : ""}`} aria-pressed={point} data-testid="wt-point-btn"
              onClick={() => { setPoint((v) => !v); if (point) { setPins([]); setActivePin(null); } else if (window.innerWidth < 521) setRail(false); }}
              aria-label={L("Weather at a point", "الطقس في نقطة")} title={L("Weather at a point: click the map (Esc stops)", "الطقس في نقطة: انقر على الخريطة (Esc للإيقاف)")}><PinWeatherIcon /><span className="wt-rail-name">{L("At a point", "في نقطة")}</span></button>
            <button type="button" className={`wt-rail-btn wt-rail-tool wt-rail-analysis${analysisOpen ? " is-on" : ""}`} aria-pressed={analysisOpen} data-testid="wt-analysis-btn"
              onClick={() => { if (!live) setLive(true); setAnalysisOpen((v) => !v); }}
              aria-label={L("Weather analysis of this view", "تحليل الطقس للمنطقة الظاهرة")} title={L("Weather analysis: where, when, how strong, what to watch", "تحليل الطقس: أين، متى، ما الشدة، ماذا نتابع")}><AreaChartIcon /><span className="wt-rail-name">{L("Analysis", "تحليل")}</span></button>
          </span>
        )}
          </>);
          // phones: the rail is a bottom sheet over the whole screen, above the field sheet — it lives on the page body
          return phone && rail ? createPortal(<div className="gis-controls wt-phone-host">{sheet}</div>, document.body) : sheet;
        })()}
      </span>
    </>
  );
  if (!host) return buttons;

  return (
    <>
      {buttons}
      {keyPill && keyHost && createPortal(keyPill, keyHost)}
      {createPortal(
        <div className="wt-root" data-no-i18n>
          {keyPill && !keyHost && keyPill}
          {live && map && <WeatherLayer key={reload} map={map} layer={saved.layer} model={model} style={saved.style} onState={setLayerState} />}
          {pins.map((p) => { const q = map!.project([p.lon, p.lat]); return (
            <button key={p.id} type="button" className={`wt-pin ${p.id === activePin ? "is-active" : ""}`} style={{ left: q.x, top: q.y }} onClick={() => setActivePin(p.id)}
              aria-label={L("Weather at this point", "الطقس في هذه النقطة")} />); })}

          {point && !pin && (
            <div className="wt-hint-pick" role="status">{L("Click the map: the weather of that spot opens here · Esc stops", "انقر على الخريطة: يظهر طقس ذلك المكان هنا · Esc للإيقاف")}</div>
          )}
          {!analysisOpen && point && pin && map && (
            <PointPopup map={map} lon={pin.lon} lat={pin.lat} place={pin.place} error={pin.error} field={pinField?.name}
              model={L(MODELS.find((m) => m.id === model)!.en, MODELS.find((m) => m.id === model)!.ar)}
              onClose={() => { setPins((ps) => ps.filter((x) => x.id !== pin.id)); setActivePin(null); }} />
          )}
          <div className="wt-cards" ref={colRef}>
            {live && layerState.status === "error" && (
              <div className="wt-bar" role="group" aria-label={L("Weather layer", "طبقة الطقس")}>
                {layerState.status === "error" && <small className="wt-status">{layerState.error === LIMIT ? limitText(L) : L("Layer could not be loaded", "تعذّر تحميل الطبقة")} <button type="button" className="wt-link" onClick={() => setReload((x) => x + 1)}>{L("Retry", "إعادة")}</button></small>}
              </div>
            )}
            {live && analysisOpen && layerState.inView && layerState.bounds && (
              <Suspense fallback={null}><WeatherAnalysis map={map} places={layerState.inView} bounds={layerState.bounds} model={model} at={layerState.at} onClose={() => setAnalysisOpen(false)} /></Suspense>
            )}
          </div>

        </div>,
        host,
      )}
    </>
  );
}



