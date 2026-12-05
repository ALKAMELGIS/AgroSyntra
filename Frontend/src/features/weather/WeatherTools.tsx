import type { Map as MlMap } from "maplibre-gl";
import { ChevronDown, Cloud, CloudRain, CloudSun, Droplet, Droplets, Leaf, LocateFixed, RefreshCw, SlidersHorizontal, Snowflake, SprayCan, Thermometer, ThermometerSun, Wind, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type { FieldT } from "@/lib/api";
import { DEFAULT_STYLE, LAYERS, layerOf, type LayerDef, type LayerId, type Style } from "./layers";
import { forecast, MODELS, savedModel, saveModel, type ModelId, type Place } from "./openMeteo";
import { diseaseFor } from "./rules";
import { clock, DaysRows, fmtNum, HoursRow, L, ltrText, mm, NowBlock, rainNext, riskWord, risks3, sprayText, waterToday } from "./WeatherCards";
import { WeatherLayer, type LayerState } from "./WeatherLayer";
import { useFreeColumn } from "./freeColumn";
import { usePlaceName } from "@/lib/places";
import "./weather-tools.css";

const KEY = "ags.wx.tools";
type Saved = { layer: LayerId; style: Style; on?: boolean };
function load(): Saved {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s?.layer && LAYERS.some((l) => l.id === s.layer)) return { layer: s.layer, style: { ...DEFAULT_STYLE, ...s.style }, on: !!s.on }; } catch { /* none */ }
  return { layer: "temperature", style: DEFAULT_STYLE };
}
/** each layer's button in the rail: its icon on its own colours (the legend's), so the column reads at a glance */
const ICON: Record<LayerId, LucideIcon> = { temperature: Thermometer, wind: Wind, rain: CloudRain, clouds: Cloud, humidity: Droplet, et0: Droplets, heat: ThermometerSun, frost: Snowflake, disease: Leaf, spray: SprayCan };
/** each layer's own hue: the icon's colour in the rail, its fill when chosen */
const HUE: Record<LayerId, string> = { temperature: "#E4572E", wind: "#7B5EA7", rain: "#2E7FC0", clouds: "#7D8790", humidity: "#2B9FB5", et0: "#C98A04", heat: "#D9480F", frost: "#3B82C4", disease: "#3E8E41", spray: "#C2410C" };
/** the key's bar: low at the bottom, high at the top */
function keyRamp(d: LayerDef): string {
  if (d.pair) return `linear-gradient(0deg, ${d.pair[1]}, #F2F2EE 50%, ${d.pair[0]})`;
  const c = d.legend.map(([x]) => x).filter((x) => x !== "transparent");
  return `linear-gradient(0deg, ${(c.length > 1 ? c : ["#F2F4F2", ...c]).join(", ")})`;
}
const timeNow = (at?: number) => (at ? new Date(at).toLocaleTimeString(L("en-GB", "ar"), { hour: "2-digit", minute: "2-digit" }) : "");
const SCALE_NOTE = () => L("Air values come from the weather model's cell (a few km): neighbouring fields share them.", "قيم الهواء من خلية نموذج الطقس (بضعة كيلومترات): الحقول المتجاورة تتشارك القيم نفسها.");

type Pin = { id: number; lon: number; lat: number; place?: Place; error?: string };

/**
 * Weather tools of the map tool column: live weather on the fields (card for the selected field over the map, a weather
 * layer with wind streaks, legend) and weather at a point (crosshair; each click drops a pin and opens its card).
 * The layer, the field card and the point card all use the same model, so their numbers agree.
 */
export function WeatherTools({ map, fields, selected, pickRef }: {
  map: MlMap | null; fields: FieldT[]; selected: FieldT | null;
  /** set while the point tool is on: the map's click goes here first */
  pickRef: MutableRefObject<((lngLat: [number, number]) => boolean) | null>;
}) {
  const [saved, setSaved] = useState<Saved>(load);
  // the weather stays on (and is remembered) until it is turned off: closing the rail, other tools or a reload keep it
  const live = !!saved.on;
  const [rail, setRail] = useState(false);
  const [point, setPoint] = useState(false);
  const [model, setModelState] = useState<ModelId>(savedModel);
  const setModel = (m: ModelId) => { saveModel(m); setModelState(m); };
  const save = (s: Saved) => { setSaved(s); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private */ } };
  const setLive = (on: boolean) => save({ ...saved, on });
  /** a layer of the rail: on (and drawn), or off when it is the one already on */
  const pickLayer = (id: LayerId) => save({ ...saved, layer: id, on: !(live && saved.layer === id) });

  // one request for every field (centroids), refreshed every 10 minutes while the tool is on
  const [fieldWx, setFieldWx] = useState<{ places?: Place[]; ids?: string[]; at?: number; error?: string; loading?: boolean }>({});
  const [tick, setTick] = useState(0);
  const ids = useMemo(() => fields.map((f) => f.id).join(","), [fields]);
  useEffect(() => {
    if (!live || !fields.length) return;
    const ctl = new AbortController();
    setFieldWx((s) => ({ ...s, loading: true, error: undefined }));
    const list = fields.slice(0, 1000);
    forecast(list.map((f) => f.centroid), model, { pastDays: 1, days: 4, signal: ctl.signal, maxAgeMs: 10 * 60_000 })
      .then((places) => setFieldWx({ places, ids: list.map((f) => f.id), at: Date.now() }))
      .catch((e) => { if (!ctl.signal.aborted) setFieldWx((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })); });
    const t = window.setInterval(() => setTick((x) => x + 1), 10 * 60_000);
    return () => { ctl.abort(); window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, ids, model, tick]);

  const [layerState, setLayerState] = useState<LayerState>({ status: "idle" });
  const [settings, setSettings] = useState(false);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(false);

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
      .catch((e) => setPins((ps) => ps.map((p) => (p.id === id ? { ...p, error: e instanceof Error ? e.message : String(e) } : p))));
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
  const sel = selected && fieldWx.places && fieldWx.ids ? fieldWx.places[fieldWx.ids.indexOf(selected.id)] : undefined;
  const pin = pins.find((p) => p.id === activePin);

  const buttons = (
    <>
      <span className="wt-rail-anchor">
        <button type="button" aria-pressed={live} aria-expanded={rail} className={`wt-live-btn${live || rail ? " active" : ""}`}
          onClick={() => { if (!rail && !live) setLive(true); setRail((r) => !r); }}
          aria-label={L("Live weather on the fields", "الطقس المباشر على الحقول")} title={L("Weather layers", "طبقات الطقس")}>
          <CloudSun size={16} />{live && <i className="wt-on-dot" aria-hidden />}
        </button>
        {live && (() => {
          const d = layerOf(saved.layer);
          const ex = layerState.extremes ?? [];
          const hi = ex.find((e) => e.hi)?.v, lo = ex.find((e) => !e.hi)?.v;
          const dec = d.unit === "mm/h" ? 1 : 0;
          const u = d.unit === "°C" ? "°" : "";
          const top = hi != null ? `${hi.toFixed(dec)}${u}` : L(...(d.legend[d.legend.length - 1].slice(1) as [string, string]));
          const bottom = lo != null ? `${lo.toFixed(dec)}${u}` : "";
          return (
            <span className={`wt-key${rail ? " is-beside-rail" : ""}`} data-testid="wt-legend" data-layer={d.id} title={`${L(d.en, d.ar)} — ${L(d.ruleEn, d.ruleAr)}`} data-no-i18n>
              <span className="wt-key-labels num" dir="ltr"><b>{top}</b>{d.unit && <small>{d.unit}</small>}<b>{bottom}</b></span>
              <i className="wt-key-bar" style={{ background: keyRamp(d) }} />
            </span>
          );
        })()}
        {rail && (
          <span className="wt-rail" role="radiogroup" aria-label={L("Weather layer", "طبقة الطقس")} data-no-i18n>
            {(["weather", "risk"] as const).map((g, gi) => (
              <span key={g} className="wt-rail-group">
                {gi > 0 && <i className="wt-rail-sep" aria-hidden />}
                {LAYERS.filter((l) => l.group === g).map((l) => { const Icon = ICON[l.id]; const on = live && saved.layer === l.id; return (
                  <button key={l.id} type="button" role="radio" aria-checked={on} className={`wt-rail-btn${on ? " is-on" : ""}`} data-testid={`wt-layer-${l.id}`}
                    style={{ ["--hue" as string]: HUE[l.id] }} onClick={() => pickLayer(l.id)} aria-label={L(l.en, l.ar)} title={L(l.en, l.ar)}>
                    <Icon size={15} strokeWidth={2} aria-hidden />
                  </button>); })}
              </span>
            ))}
            <i className="wt-rail-sep" aria-hidden />
            {/* phones keep the map's column short: the point tool lives here there */}
            <button type="button" className={`wt-rail-btn wt-rail-set wt-rail-point${point ? " is-on" : ""}`} aria-pressed={point}
              onClick={() => { setPoint((v) => !v); if (point) { setPins([]); setActivePin(null); } else setRail(false); }}
              aria-label={L("Weather at a point", "الطقس في نقطة")} title={L("Weather at a point", "الطقس في نقطة")}><LocateFixed size={15} aria-hidden /></button>
            <button type="button" className={`wt-rail-btn wt-rail-set${settings ? " is-on" : ""}`} aria-expanded={settings} aria-label={L("Model and style", "النموذج والنمط")} title={L("Model and style", "النموذج والنمط")}
              onClick={() => { if (!live) setLive(true); setSettings((v) => !v); }}><SlidersHorizontal size={15} aria-hidden /></button>
          </span>
        )}
      </span>
      <button type="button" aria-pressed={point} className={`wt-point-btn${point ? " active" : ""}`} onClick={() => { setPoint((v) => !v); if (point) { setPins([]); setActivePin(null); } }}
        aria-label={L("Weather at a point", "الطقس في نقطة")} title={L("Weather at a point: click the map (Esc clears)", "الطقس في نقطة: انقر على الخريطة (Esc للمسح)")}><LocateFixed size={16} /></button>
    </>
  );
  if (!host) return buttons;

  return (
    <>
      {buttons}
      {createPortal(
        <div className="wt-root" data-no-i18n>
          {live && map && <WeatherLayer key={reload} map={map} layer={saved.layer} model={model} style={saved.style} onState={setLayerState} />}
          {pins.map((p) => { const q = map!.project([p.lon, p.lat]); return (
            <button key={p.id} type="button" className={`wt-pin ${p.id === activePin ? "is-active" : ""}`} style={{ left: q.x, top: q.y }} onClick={() => setActivePin(p.id)}
              aria-label={L("Weather at this point", "الطقس في هذه النقطة")} />); })}

          <div className="wt-cards" ref={colRef}>
            {live && (settings || layerState.status === "error") && (
              <div className="wt-bar" role="group" aria-label={L("Weather layer", "طبقة الطقس")}>
                {settings && (
                  <div className="wt-style">
                    <select aria-label={L("Weather model", "نموذج الطقس")} value={model} onChange={(e) => setModel(e.target.value as ModelId)} data-testid="wt-model-select">
                      {MODELS.map((m) => <option key={m.id} value={m.id}>{L(m.en, m.ar)}</option>)}
                    </select>
                    <label>{L("Opacity", "الشفافية")}<input type="range" min={0.2} max={1} step={0.05} value={saved.style.opacity} onChange={(e) => save({ ...saved, style: { ...saved.style, opacity: Number(e.target.value) } })} /></label>
                    <label>{L("Colour strength", "شدة اللون")}<input type="range" min={0.4} max={2} step={0.1} value={saved.style.strength} onChange={(e) => save({ ...saved, style: { ...saved.style, strength: Number(e.target.value) } })} /></label>
                    <label className="wt-check"><input type="checkbox" checked={saved.style.edges} onChange={(e) => save({ ...saved, style: { ...saved.style, edges: e.target.checked } })} />{L("Model cell edges", "حدود خلايا النموذج")}</label>
                    <label className="wt-check"><input type="checkbox" checked={saved.style.streaks} onChange={(e) => save({ ...saved, style: { ...saved.style, streaks: e.target.checked } })} />{L("Wind streaks", "خطوط الرياح")}</label>
                  </div>
                )}
                {layerState.status === "error" && <small className="wt-status">{L("Layer could not be loaded", "تعذّر تحميل الطبقة")} <button type="button" className="wt-link" onClick={() => setReload((x) => x + 1)}>{L("Retry", "إعادة")}</button></small>}
              </div>
            )}
            {point && pin && (
              <section className="wt-card" aria-label={L("Weather at a point", "الطقس في نقطة")} data-testid="wt-point-card">
                <header className="wt-card-head">
                  <CardTitle lon={pin.lon} lat={pin.lat} field={fields.find((f) => pin.lon >= f.bbox[0] && pin.lon <= f.bbox[2] && pin.lat >= f.bbox[1] && pin.lat <= f.bbox[3])?.name} />
                  {pin.place && <small className="subtle num">{L("Updated", "حُدّث")} {clock(pin.place, pin.place.current.time)}</small>}
                  <button type="button" className="wt-x" aria-label={L("Close", "إغلاق")} onClick={() => { setPins((ps) => ps.filter((x) => x.id !== pin.id)); setActivePin(null); }}><X size={15} /></button>
                </header>
                {pin.error ? <p className="wt-err">{L("Weather could not be loaded:", "تعذّر تحميل الطقس:")} {pin.error}</p>
                  : !pin.place ? <div className="wt-skel" /> : <>
                    <NowBlock p={pin.place} />
                    <HoursRow p={pin.place} n={6} />
                    <DaysRows p={pin.place} n={4} />
                    <FieldWork p={pin.place} />
                    <footer className="wt-src num"><span dir="ltr">{pin.lat.toFixed(4)}, {pin.lon.toFixed(4)}</span><span>Open-Meteo · {L(MODELS.find((m) => m.id === model)!.en, MODELS.find((m) => m.id === model)!.ar)}</span></footer>
                  </>}
              </section>
            )}
            {live && !(point && pin) && (
              selected ? (
                <section className={`wt-card ${expanded ? "is-open" : ""}`} aria-label={L("Weather of the field", "طقس الحقل")} data-testid="wt-field-card">
                  <header className="wt-card-head">
                    <CardTitle lon={(selected.bbox[0] + selected.bbox[2]) / 2} lat={(selected.bbox[1] + selected.bbox[3]) / 2} field={selected.name} />
                    <small className="subtle num" title={SCALE_NOTE()}>{fieldWx.at ? `${L("Updated", "حُدّث")} ${timeNow(fieldWx.at)}` : ""}</small>
                    <button type="button" className="wt-x" aria-expanded={expanded} aria-label={expanded ? L("Fewer details", "تفاصيل أقل") : L("Next hours and days", "الساعات والأيام القادمة")} onClick={() => setExpanded((v) => !v)}>
                      <ChevronDown size={16} style={{ transform: expanded ? "rotate(180deg)" : undefined }} /></button>
                  </header>
                  {fieldWx.error && !sel ? <p className="wt-err">{L("Weather could not be loaded:", "تعذّر تحميل الطقس:")} {fieldWx.error} <button type="button" className="wt-link" onClick={() => setTick((x) => x + 1)}><RefreshCw size={12} /> {L("Retry", "إعادة المحاولة")}</button></p>
                    : !sel ? <div className="wt-skel" />
                    : <>
                      <FieldBody p={sel} field={selected} expanded={expanded} />
                      <footer className="wt-src num"><span dir="ltr">{((selected.bbox[1] + selected.bbox[3]) / 2).toFixed(4)}, {((selected.bbox[0] + selected.bbox[2]) / 2).toFixed(4)}</span><span>Open-Meteo · {L(MODELS.find((m) => m.id === model)!.en, MODELS.find((m) => m.id === model)!.ar)}</span></footer>
                    </>}
                </section>
              ) : null
            )}
          </div>

        </div>,
        host,
      )}
    </>
  );
}

function FieldWork({ p }: { p: Place }) {
  const s = sprayText(p);
  return (
    <dl className="wt-facts wt-facts--row">
      <div><dt>{L("Spray window", "نافذة الرش")}</dt><dd className={`wt-spray s${s.score * 2}`} data-testid="wt-spray">{s.text}</dd></div>
      <div><dt>{L("Rain, 3 days", "المطر خلال 3 أيام")}</dt><dd className="num">{mm(rainNext(p, 72))}</dd></div>
      <div><dt>ET₀ {L("today", "اليوم")}</dt><dd className="num">{mm(waterToday(p, null, 0).et0)}</dd></div>
    </dl>
  );
}

function FieldBody({ p, field, expanded }: { p: Place; field: FieldT; expanded: boolean }) {
  const crop = field.crops?.[0]?.crop ?? null;
  const model = diseaseFor(crop);
  const risks = risks3(p, crop);
  const w = waterToday(p, field.latest_ndvi, field.area_ha);
  return (
    <>
      <NowBlock p={p} />
      <HoursRow p={p} n={6} />
      <DaysRows p={p} n={4} />
      <FieldWork p={p} />
      {expanded && <>
        <div className="wt-risks">
          <h4>{L("Risks, next 3 days", "المخاطر، الأيام الثلاثة القادمة")}</h4>
          {risks.length ? (
            <ul>{risks.map((r, i) => <li key={i} title={r.rule} className={`wt-risk k-${r.kind}`}><i data-level={Math.round(r.v * 4)} /><span>{r.text}</span><small>{r.day} · {riskWord(r.v)}</small></li>)}</ul>
          ) : <p className="subtle">{L("No heat, frost, heavy rain or disease risk.", "لا خطر حرارة أو صقيع أو مطر غزير أو أمراض.")}</p>}
        </div>
        <dl className="wt-facts" data-testid="wt-water">
          <div title={w.kc != null ? L(`ET₀ × Kc from the NDVI of ${field.latest_ndvi_date ?? ""} (Kc = 1.25 · NDVI + 0.1, 0.15–1.2)`, `ET₀ × Kc من NDVI بتاريخ ${field.latest_ndvi_date ?? ""} (Kc = 1.25 · NDVI + 0.1، بين 0.15 و1.2)`) : undefined}>
            <dt><Droplets size={13} aria-hidden /> {L("Crop water use today", "استهلاك المحصول للماء اليوم")}</dt>
            <dd className="num">{w.mm != null ? <>{mm(w.mm)} · {ltrText(`${fmtNum(w.m3!, 0)} m³`)} <small className="subtle">Kc {fmtNum(w.kc!, 2)}</small></> : <span className="subtle">{L(`ET₀ ${fmtNum(w.et0, 1)} mm; no clear NDVI yet for Kc`, `ET₀ ‏${fmtNum(w.et0, 1)} مم؛ لا يوجد NDVI صافٍ بعد لحساب Kc`)}</span>}</dd>
          </div>
          <div title={L(model.ruleEn, model.ruleAr)}><dt>{L("Disease model", "نموذج المرض")}</dt><dd>{L(model.en, model.ar)}{crop ? <small className="subtle"> · {crop}</small> : null}</dd></div>
        </dl>
        <p className="wt-note">{SCALE_NOTE()}</p>
      </>}
    </>
  );
}

/** The card's title as a weather app gives it: the place ("Habshan, Abu Dhabi Emirate"); over a field, the field's name
 *  with the place under it. */
function CardTitle({ lon, lat, field }: { lon: number; lat: number; field?: string }) {
  const place = usePlaceName(lon, lat);
  return (
    <span className="wt-card-title" data-testid="wt-place">
      <b>{field ?? place ?? L("This point", "هذه النقطة")}</b>
      {field && place && <small>{place}</small>}
    </span>
  );
}
