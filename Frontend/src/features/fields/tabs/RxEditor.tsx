import { AlertTriangle, ArrowLeft, Check, Download, Droplets, FlaskConical, Layers, Pencil, Plus, RotateCcw, Sprout, SprayCan, Trash2, Wheat } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Spinner, Switch, useToast } from "@/design-system/components";
import { zoneColor } from "@/gis/mapStyle";
import { api, download, RATE_UNITS, type FieldT, type Prescription, type Product, type RxSummary, type TrialConfig, type ZoneMapT } from "@/lib/api";
import { ha, num } from "@/lib/format";
import { errorMessage, useApi, useDebounced, useJob } from "@/lib/hooks";
import { CropSelect } from "../crops";
import { Dropdown } from "../Dropdown";
import { INDEX_INFO, type FieldIndex } from "../indices";
import { useWorkspace, type SourceSpec } from "../workspace";
import { SendRxModal } from "./SendRxModal";

export const KINDS = [
  { id: "planting", label: "Seeding", icon: Sprout, unit: "seeds/ha", rate: 80000, product: "Seed" },
  { id: "fertilizer", label: "Fertilization", icon: Wheat, unit: "kg/ha", rate: 150, product: "Urea 46% N" },
  { id: "crop_protection", label: "Spraying", icon: SprayCan, unit: "l/ha", rate: 1.5, product: "Product" },
  { id: "irrigation", label: "Irrigation", icon: Droplets, unit: "mm", rate: 25, product: "Water" },
  { id: "multiple", label: "Multiple inputs", icon: Plus, unit: "kg/ha", rate: 100, product: "Input" },
] as const;
export type RxKind = (typeof KINDS)[number]["id"];

/** Crops sown by weight (kg/ha), not by seed count: alfalfa, clovers, grasses, small grains, rice, sesame. */
const SOWN_BY_WEIGHT = /alfalfa|lucerne|berseem|clover|rhodes|grass|wheat|barley|oat|rice|sesame|millet|برسيم|حجازي|قمح|شعير|شوفان|أرز|رز|سمسم|دخن|حشيش|ثيل/i;
export const RATE_RAMP = ["#F3E8FF", "#E4C9F5", "#D0A3EC", "#B87BE0", "#9A4FD1", "#7A2EB8", "#5A1A94"];
export function rateColorFor(v: number, lo: number, hi: number): string {
  if (!(hi > lo)) return RATE_RAMP[3];
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return RATE_RAMP[Math.round(t * (RATE_RAMP.length - 1))];
}

/** Graduated zone colour: light for the lowest class, dark for the highest, evenly spaced on one hue so 3, 5 or 7
 *  zones stay easy to tell apart. */
export function classColor(cls: number, n: number): string {
  const t = n > 1 ? (Math.max(1, Math.min(n, cls)) - 1) / (n - 1) : 1;
  const x = (0.12 + 0.88 * t) * (RATE_RAMP.length - 1); // start past the near-white step: it vanishes on imagery
  const i = Math.min(RATE_RAMP.length - 2, Math.floor(x)), f = x - i;
  const rgb = (h: string) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const [a, b] = [rgb(RATE_RAMP[i]), rgb(RATE_RAMP[i + 1])];
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, "0")).join("")}`;
}

/** Colour of a zone on the prescription map: by its rate when the rates differ (more product = darker), otherwise
 *  (rates not entered yet, or flat) by its class, so the zones never all look the same. */
export function rxColor(cls: number, n: number, v: number, lo: number, hi: number): string {
  return hi > lo ? rateColorFor(v, lo, hi) : classColor(cls, n);
}
const fmtRate = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : num(v, v % 1 ? 2 : 0));

type ClassRow = { zone_class: number; name: string; area_ha: number; pct: number; rel_pct: number | null };
function zoneClasses(zm: ZoneMapT): ClassRow[] {
  const by = new Map<number, ClassRow & { w: number; wr: number }>();
  for (const z of zm.zones) {
    const r = by.get(z.zone_class) ?? { zone_class: z.zone_class, name: z.name ?? `Zone ${z.zone_class}`, area_ha: 0, pct: 0, rel_pct: null, w: 0, wr: 0 };
    r.area_ha += z.area_ha; r.pct += z.pct ?? 0;
    if (z.rel_pct != null) { r.w += z.area_ha; r.wr += z.rel_pct * z.area_ha; }
    by.set(z.zone_class, r);
  }
  return [...by.values()].map(({ w, wr, ...r }) => ({ ...r, rel_pct: w ? wr / w : null })).sort((a, b) => a.zone_class - b.zone_class);
}

/** Rate map FeatureCollection for the main map: each zone coloured by its rate for one product. */
function rateFC(zm: ZoneMapT, p: Product, geojson?: GeoJSON.FeatureCollection | null): GeoJSON.FeatureCollection {
  const src = geojson ?? zm.geojson ?? { type: "FeatureCollection", features: [] };
  const rateOf = (cls: number, role?: string) => (role === "control" ? p.standard_rate : p.rates[String(cls)] ?? p.standard_rate);
  const vals = src.features.map((f) => rateOf(Number(f.properties?.zone), f.properties?.role));
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return { type: "FeatureCollection", features: src.features.map((f, i) => ({ ...f, properties: {
    ...f.properties, zone_id: f.properties?.zone_id ?? `rx${i}`,
    color: f.properties?.role === "control" ? rateColorFor(vals[i], lo, hi) : rxColor(Number(f.properties?.zone), zm.n_zones, vals[i], lo, hi),
    label: `${fmtRate(vals[i])} ${p.unit}`, sublabel: f.properties?.role === "control" ? "Control strip" : (f.properties?.name as string | undefined),
  } })) };
}

const PRODUCTIVITY_RAMP = ["#B42318", "#F04438", "#FDB022", "#FEE08B", "#A6D96A", "#32D583", "#039855", "#05603A"];

/** Source pane for the split view: the zone map's own raster (productivity / vegetation index) or its coloured zones. */
function sourceSpecFor(zm: ZoneMapT, kindLabel: string): NonNullable<SourceSpec> {
  const ix = (zm.params?.index as FieldIndex | undefined) ?? "ndvi";
  const veg = zm.source === "vegetation";
  const ramp = zm.image_url ? (veg ? INDEX_INFO[ix]?.colors ?? null : PRODUCTIVITY_RAMP) : null;
  const zones: GeoJSON.FeatureCollection | null = zm.geojson ? { type: "FeatureCollection", features: zm.geojson.features.map((f) => ({
    ...f, properties: { ...f.properties, color: zoneColor(Number(f.properties?.zone), zm.n_zones) } })) } : null;
  return {
    key: `${zm.id}:${zm.image_url ?? ""}`, leftTitle: "VRA map", leftSubtitle: kindLabel, title: "Source data",
    subtitle: zm.source === "productivity" ? "Productivity map" : veg ? `Vegetation · ${INDEX_INFO[ix]?.label ?? ix.toUpperCase()}` : zm.source === "sampling" ? "Soil analysis zones" : zm.name,
    imagePath: zm.image_url, corners: zm.corners, ramp, rampLabels: ["Min", "Max"], zones,
    valueName: veg ? `${INDEX_INFO[ix]?.label ?? ix} (relative position on the scale)` : "Relative productivity (0 = min, 1 = max)",
  };
}

const kindOf = (id: string) => KINDS.find((k) => k.id === id) ?? KINDS[4];
const newProduct = (kind: RxKind, classes: ClassRow[], _n = 0): Product => {
  const k = kindOf(kind);
  return { name: "", unit: k.unit, standard_rate: 0, min_rate: null, max_rate: null, price_per_unit: null, currency: "USD", notes: "",
    rates: Object.fromEntries(classes.map((c) => [String(c.zone_class), 0])) };
};

export function RxEditor({ field, zoneMaps, existing, initialZoneMapId, initialKind, onClose, onSaved, onEditZones, onZoneMapsChanged }: {
  field: FieldT; zoneMaps: ZoneMapT[]; existing?: Prescription | null; initialZoneMapId?: string; initialKind?: RxKind; onClose: () => void; onSaved: (p: Prescription) => void; onEditZones?: () => void; onZoneMapsChanged?: () => void;
}) {
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const [zmId, setZmId] = useState(existing?.zone_map_id ?? initialZoneMapId ?? zoneMaps[0]?.id ?? "");
  const zmQ = useApi<ZoneMapT>(zmId ? `/zone-maps/${zmId}` : null, [zmId]);
  const zm = zmQ.data;
  const classes = useMemo(() => (zm ? zoneClasses(zm) : []), [zm]);
  const [kind, setKind] = useState<RxKind>((existing?.kind as RxKind) ?? initialKind ?? "fertilizer");
  const [products, setProducts] = useState<Product[]>(existing?.products ?? []);
  const [active, setActive] = useState(0);
  const [name, setName] = useState(existing?.name ?? "");
  const [appDate, setAppDate] = useState(existing?.application_date ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [zoneNotes, setZoneNotes] = useState<Record<string, string>>(existing?.zone_notes ?? {});
  const [trial, setTrial] = useState<TrialConfig>(existing?.trial ?? { enabled: false, direction_deg: 0, orientation: "parallel", n_strips: 4, control_width_m: 50 });
  const [scale, setScale] = useState(0);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ summary: RxSummary; trial_geojson: GeoJSON.FeatureCollection | null } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  // fresh products whenever the zone map changes (keep the user's values for classes that still exist)
  useEffect(() => {
    if (!zm) return;
    setProducts((cur) => {
      if (!cur.length) return [newProduct(kind, classes)];
      return cur.map((p) => ({ ...p, rates: Object.fromEntries(classes.map((c) => [String(c.zone_class), p.rates[String(c.zone_class)] ?? p.standard_rate])) }));
    });
  }, [zm?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeKind = (k: RxKind) => {
    setKind(k);
    if (!existing) { setProducts([newProduct(k, classes)]); setActive(0); }
  };

  const body = useMemo(() => ({
    zone_map_id: zmId, name: name.trim() || `${kindOf(kind).label} · ${field.name}`, kind, products: products.map((p) => ({
      ...p, min_rate: p.min_rate ?? null, max_rate: p.max_rate ?? null, price_per_unit: p.price_per_unit ?? null,
    })), application_date: appDate || null, trial, zone_notes: zoneNotes, notes,
  }), [zmId, name, kind, products, appDate, trial, zoneNotes, notes, field.name]);
  const dBody = useDebounced(body, 450);
  const localErrors = useMemo(() => {
    const e: string[] = [];
    products.forEach((p) => {
      if (!p.name.trim()) e.push("Every product needs a name.");
      const lo = p.min_rate ?? 0, hi = p.max_rate ?? Infinity;
      if (lo > hi) e.push(`${p.name}: minimum rate is above the maximum.`);
      for (const [k, v] of Object.entries({ standard: p.standard_rate, ...p.rates })) {
        if (!Number.isFinite(v) || v < 0) e.push(`${p.name}: rate for ${k === "standard" ? "standard" : `zone ${k}`} must be a number ≥ 0.`);
        else if (v < lo || v > hi) e.push(`${p.name}: ${fmtRate(v)} ${p.unit} (${k === "standard" ? "standard" : `zone ${k}`}) is outside ${fmtRate(lo)}–${hi === Infinity ? "∞" : fmtRate(hi)}.`);
      }
    });
    return [...new Set(e)];
  }, [products]);

  useEffect(() => {
    if (!dBody.zone_map_id || !dBody.products.length || localErrors.length) { setPreview(null); return; }
    let stop = false;
    api<{ summary: RxSummary; trial_geojson: GeoJSON.FeatureCollection | null }>("/prescriptions/preview", { body: dBody })
      .then((r) => { if (!stop) { setPreview(r); setPreviewErr(null); } })
      .catch((e) => { if (!stop) setPreviewErr(errorMessage(e)); });
    return () => { stop = true; };
  }, [dBody, localErrors.length]);

  // main map: rate map of the active product + trial strips
  const p = products[active];
  useEffect(() => {
    if (!zm?.geojson || !p) return;
    const fc = rateFC(zm, p);
    const vals = classes.map((c) => p.rates[String(c.zone_class)] ?? p.standard_rate);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    setLayers({ zones: { fc, n: zm.n_zones, colorBy: "rate" }, trialStrips: trial.enabled ? preview?.trial_geojson ?? null : null,
      legend: { title: `${p.name.trim() || kindOf(kind).label} · ${p.unit}`, subtitle: "Prescription preview", items: classes.map((c) => {
        const v = p.rates[String(c.zone_class)] ?? p.standard_rate;
        return { color: rxColor(c.zone_class, zm.n_zones, v, lo, hi), label: `${c.name} · ${fmtRate(v)}`, zone: c.zone_class as number | undefined };
      }).concat(trial.enabled ? [{ color: "#0E1210", label: `Control strips · ${fmtRate(p.standard_rate)}`, zone: undefined as number | undefined }] : []) } });
  }, [zm, p, kind, classes, trial.enabled, preview?.trial_geojson, setLayers]);
  useEffect(() => { if (zm) setLayers({ source: sourceSpecFor(zm, kindOf(kind).label) }); }, [zm, kind, setLayers]);
  useEffect(() => () => setLayers({ zones: null, trialStrips: null, legend: null, source: null }), [setLayers]);

  const upd = (patch: Partial<Product>) => setProducts(products.map((x, j) => (j === active ? { ...x, ...patch } : x)));
  const setRate = (cls: number, v: number) => upd({ rates: { ...p.rates, [String(cls)]: v } });
  const nOrNull = (s: string) => (s.trim() === "" ? null : Number(s));
  const invert = () => {
    const vals = classes.map((c) => p.rates[String(c.zone_class)] ?? p.standard_rate).reverse();
    upd({ rates: Object.fromEntries(classes.map((c, i) => [String(c.zone_class), vals[i]])) });
  };
  const applyScale = (k: number) => {
    setScale(k);
    const hasRel = classes.some((c) => c.rel_pct != null);
    upd({ rates: Object.fromEntries(classes.map((c, i) => {
      const rel = hasRel ? (c.rel_pct ?? 0) : ((i / Math.max(classes.length - 1, 1)) * 2 - 1) * 10;
      const r = p.standard_rate * (1 + (k / 100) * (rel / 10));
      const clamped = Math.min(p.max_rate ?? Infinity, Math.max(p.min_rate ?? 0, r));
      return [String(c.zone_class), Math.round(clamped * (p.standard_rate >= 100 ? 1 : 100)) / (p.standard_rate >= 100 ? 1 : 100)];
    })) });
  };

  const [saved, setSaved] = useState<Prescription | null>(existing ?? null);
  const [savedBody, setSavedBody] = useState<string>(existing ? "" : "");
  const [exportOpen, setExportOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  useEffect(() => {
    if (!exportOpen) return;
    const h = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as HTMLElement).closest(".vra-export")) setExportOpen(false);
    };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", h);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", h); };
  }, [exportOpen]);
  useEffect(() => { if (existing && !savedBody) setSavedBody(JSON.stringify(body)); }, [zm?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true);
    try {
      const out = await api<Prescription>(saved ? `/prescriptions/${saved.id}` : `/fields/${field.id}/prescriptions`, { method: saved ? "PUT" : "POST", body });
      setSaved(out);
      setSavedBody(JSON.stringify(body));
      toast(saved ? "Prescription updated" : "Prescription saved");
      onSaved(out);
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };

  const summary = preview?.summary;
  const serverErrors = summary?.errors ?? [];
  const blocked = localErrors.length > 0 || serverErrors.length > 0 || !zm || !products.length;

  // field-level validation (OneSoil shows these under each input)
  const isPlanting = kind === "planting";
  const fieldErr = {
    name: p && !p.name.trim() ? (isPlanting ? "Specify crop" : "Specify product") : null,
    variety: p && isPlanting && !(p.notes ?? "").trim() ? "Specify variety/hybrid" : null,
    rate: p && !(p.standard_rate > 0) ? "Value must be greater than 0" : null,
  };
  const fieldInvalid = Boolean(fieldErr.name || fieldErr.variety || fieldErr.rate);
  const listErrors = localErrors.filter((e) => !/needs a name/.test(e));

  // zone count: switch to (or build) the same source with 3 / 5 / 7 zones
  const [zoneJob, setZoneJob] = useState<string | null>(null);
  const zj = useJob(zoneJob, (j) => {
    setZoneJob(null);
    const id = (j.result as { zone_map_id?: string } | null)?.zone_map_id;
    if (j.status === "succeeded" && id) { onZoneMapsChanged?.(); setZmId(id); }
    else toast(`Zones failed: ${j.error ?? "unknown error"}`, true);
  }, 1500);
  const changeZones = async (n: number) => {
    if (!zm || n === zm.n_zones) return;
    const same = zoneMaps.filter((z) => z.source === zm.source && z.n_zones === n && !z.stale)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (same) { setZmId(same.id); return; }
    try {
      const prm = (zm.params ?? {}) as Record<string, unknown>;
      const common = { n_zones: n, method: (prm.method as string) ?? "quantile", class_names: null, custom_breaks: null };
      const j = zm.source === "vegetation" && prm.scene_id
        ? await api<{ id: string }>(`/fields/${field.id}/vegetation-zones`, { body: { ...common, name: `${zm.name.split(" · ")[0]} · ${n} zones`, scene_id: prm.scene_id, index: prm.index ?? "ndvi" } })
        : await api<{ id: string }>(`/fields/${field.id}/zone-maps`, { body: { ...prm, ...common, name: `Productivity zones · ${n}`, scene_ids: prm.scene_ids ?? null } });
      setZoneJob(j.id);
    } catch (e) { toast(errorMessage(e), true); }
  };
  const canRebuild = zm?.source === "productivity" || zm?.source === "vegetation";
  const zoneOptions = [3, 5, 7].map((n) => {
    const has = zoneMaps.some((z) => zm && z.source === zm.source && z.n_zones === n && !z.stale);
    return { value: String(n), label: `${n} zones`, hint: has || n === zm?.n_zones ? undefined : canRebuild ? "Built when selected" : "Not available for this source" };
  });

  const exp = async (fmtKey: "shp" | "geojson" | "csv" | "tif" | "isoxml" | "isoxml-zones") => {
    if (!saved) return;
    setExportOpen(false);
    const q = fmtKey === "tif" ? "format=tif&resolution_m=5" : fmtKey === "isoxml" ? "format=isoxml&isoxml_mode=grid&resolution_m=5"
      : fmtKey === "isoxml-zones" ? "format=isoxml&isoxml_mode=zones" : `format=${fmtKey}`;
    const ext = fmtKey === "shp" ? "zip" : fmtKey.startsWith("isoxml") ? "zip" : fmtKey;
    const base = fmtKey.startsWith("isoxml") ? `${saved.name}_ISOXML` : saved.name;
    try {
      await download(`/prescriptions/${saved.id}/export?${q}`, `${base}.${ext}`);
      toast("Task map exported");
    } catch (e) { toast(errorMessage(e), true); }
  };
  const k = kindOf(kind);
  const srcOptions = zoneMaps.map((z) => ({
    value: z.id,
    label: z.source === "productivity" ? "Productivity map" : z.source === "vegetation" ? z.name : z.source === "sampling" ? "Soil analysis results" : z.name,
    hint: `${z.n_zones} zones · ${new Date(z.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}${z.stale ? " · boundary changed" : ""}`,
  }));
  const dirty = !saved || JSON.stringify(body) !== savedBody;
  const unitOptions = RATE_UNITS.map((u) => ({ value: u, label: u }));

  return (
    <div className="vra">
      <header className="vra-top">
        <button type="button" className="vra-back" onClick={onClose}><ArrowLeft size={14} /> Back</button>
        <h2>VRA map</h2>
        <small className="num">{field.name}, {ha(field.area_ha, 2)}</small>
      </header>

      <div className="vra-scroll">
        <details className="vra-sec" open>
          <summary>Map settings</summary>
          <div className="vra-kinds">
            {KINDS.map((x) => (
              <button key={x.id} type="button" aria-pressed={kind === x.id} onClick={() => changeKind(x.id)}><x.icon size={17} /><span>{x.id === "planting" ? "Planting" : x.id === "fertilizer" ? "Fertilizer application" : x.id === "crop_protection" ? "Crop protection" : x.label}</span></button>
            ))}
          </div>
          <label className="vra-lbl">Source for prescription map:</label>
          <Dropdown className="dd--block" label="Source" icon={<Layers size={14} />} value={zmId} onChange={setZmId} options={srcOptions} />
          {zm && (
            <Dropdown className="dd--block" label="Number of zones" value={String(zm.n_zones)} onChange={(v) => void changeZones(Number(v))}
              options={zoneOptions.filter((o) => canRebuild || o.value === String(zm.n_zones) || zoneMaps.some((z) => z.source === zm.source && z.n_zones === Number(o.value)))} />
          )}
          {zoneJob && <div className="vra-building"><span className="spinner" /> Building {zj?.progress ? `${Math.round(zj.progress * 100)}%` : "zones"}…</div>}
          {onEditZones && <button type="button" className="vra-ghost vra-edit-zones" onClick={onEditZones}><Pencil size={13} /> Edit zones</button>}
          {zmQ.loading && <Spinner />}
          {zm?.stale && <Alert tone="warning"><AlertTriangle size={15} /> The field boundary changed after these zones were built.</Alert>}
        </details>

        {p && zm && (
          <details className="vra-sec" open>
            <summary>{k.id === "planting" ? "Planting" : k.id === "fertilizer" ? "Fertilizer application" : k.id === "crop_protection" ? "Crop protection" : k.label}</summary>
            {(products.length > 1 || kind === "multiple") && (
              <div className="vra-inputs">
                {products.map((x, i) => <button key={i} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>{x.name || `Input ${i + 1}`}</button>)}
                {products.length < 8 && <button type="button" aria-label="Add input" onClick={() => { setProducts([...products, newProduct(kind, classes, products.length)]); setActive(products.length); }}><Plus size={13} /></button>}
              </div>
            )}
            {kind === "planting"
              ? <CropSelect value={p.name} onChange={(v) => upd({ name: v, ...(p.unit === "seeds/ha" && SOWN_BY_WEIGHT.test(v) ? { unit: "kg/ha" } : {}) })} invalid={!!fieldErr.name} />
              : <input className={`input vra-in ${fieldErr.name ? "is-invalid" : ""}`} value={p.name} onChange={(e) => upd({ name: e.target.value })} placeholder="Product name" />}
            {fieldErr.name && <p className="vra-err">{fieldErr.name}</p>}
            {kind === "planting" && (
              <>
                <input className={`input vra-in ${fieldErr.variety ? "is-invalid" : ""}`} value={p.notes ?? ""} onChange={(e) => upd({ notes: e.target.value })} placeholder="Variety/hybrid" />
                {fieldErr.variety && <p className="vra-err">{fieldErr.variety}</p>}
              </>
            )}
            <label className="vra-lbl">{isPlanting ? "Standard rate" : "Input rate"}</label>
            <div className="vra-pair2">
              <input className={`input vra-in num ${fieldErr.rate ? "is-invalid" : ""}`} type="number" min={0} step="any" value={p.standard_rate || ""} onChange={(e) => {
                const nv = Number(e.target.value);
                // zones still on the old standard rate follow it (OneSoil behaviour); edited zones keep their value
                upd({ standard_rate: nv, rates: Object.fromEntries(Object.entries(p.rates).map(([z, r]) => [z, r === p.standard_rate ? nv : r])) });
              }} />
              <Dropdown className="dd--block" label="Unit" value={p.unit} onChange={(v) => upd({ unit: v })} options={unitOptions} />
            </div>
            {fieldErr.rate && <p className="vra-err">{fieldErr.rate}</p>}
            <div className="vra-table">
              <div className="vra-th"><span>{zm.source === "sampling" ? "Soil zone" : "Productivity zone"}</span><span>Rate, {p.unit}</span></div>
              {classes.map((c) => {
                const v = p.rates[String(c.zone_class)] ?? p.standard_rate;
                const vals = classes.map((x) => p.rates[String(x.zone_class)] ?? p.standard_rate);
                return (
                  <div key={c.zone_class} className="vra-tr">
                    <i className="vra-sw" style={{ background: rxColor(c.zone_class, zm.n_zones, v, Math.min(...vals), Math.max(...vals)) }} />
                    <span className="vra-zn"><b>Zone {c.zone_class}</b><small className="num">{num(c.area_ha, 2)} ha ({num(c.pct, 1)}%)</small></span>
                    <span className={`vra-rel num ${c.rel_pct != null && c.rel_pct < -0.5 ? "is-down" : c.rel_pct != null && Math.abs(c.rel_pct) <= 0.5 ? "is-mid" : ""}`} title={c.name}>
                      {c.rel_pct == null ? c.name : Math.abs(c.rel_pct) <= 0.5 ? "Medium potential" : `${c.rel_pct > 0 ? "+" : ""}${num(c.rel_pct, 0)}%`}
                    </span>
                    <input className="input vra-rate num" type="number" min={0} step="any" value={Number.isFinite(v) ? v : ""} aria-label={`Rate for zone ${c.zone_class}`}
                      onChange={(e) => setRate(c.zone_class, e.target.value === "" ? NaN : Number(e.target.value))} />
                  </div>
                );
              })}
              <div className="vra-row2 vra-end">
                <button type="button" className="vra-ghost" onClick={() => { setScale(0); upd({ rates: Object.fromEntries(classes.map((c) => [String(c.zone_class), p.standard_rate])) }); }}>Flat</button>
                <button type="button" className="vra-ghost" onClick={invert}>Invert rates <RotateCcw size={12} /></button>
              </div>
            </div>
            <details className="vra-more">
              <summary>More options</summary>
              <label className="vra-lbl">Shift by productivity <b className="num">{scale > 0 ? "+" : ""}{scale}%</b> per 10 % yield potential</label>
              <input type="range" min={-50} max={50} step={5} value={scale} onChange={(e) => applyScale(Number(e.target.value))} className="vra-range" />
              <div className="vra-pair2">
                <label><span className="vra-lbl">Min rate</span><input className="input vra-in num" type="number" min={0} step="any" value={p.min_rate ?? ""} onChange={(e) => upd({ min_rate: nOrNull(e.target.value) })} placeholder="0" /></label>
                <label><span className="vra-lbl">Max rate</span><input className="input vra-in num" type="number" min={0} step="any" value={p.max_rate ?? ""} onChange={(e) => upd({ max_rate: nOrNull(e.target.value) })} placeholder="no limit" /></label>
                <label><span className="vra-lbl">Price per {p.unit.split("/")[0]}</span><input className="input vra-in num" type="number" min={0} step="any" value={p.price_per_unit ?? ""} onChange={(e) => upd({ price_per_unit: nOrNull(e.target.value) })} placeholder="—" /></label>
                <label><span className="vra-lbl">Currency</span><input className="input vra-in" maxLength={3} value={p.currency ?? "USD"} onChange={(e) => upd({ currency: e.target.value.toUpperCase() })} /></label>
              </div>
              <label className="vra-lbl">Name</label>
              <input className="input vra-in" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${k.label} · ${field.name}`} />
              <label className="vra-lbl">Application date</label>
              <DateInput className="vra-in" value={appDate ?? ""} onChange={(v) => setAppDate(v)} aria-label="Application date" />
              <label className="vra-lbl">Notes</label>
              <input className="input vra-in" value={notes} onChange={(e) => setNotes(e.target.value)} />
              {classes.map((c) => (
                <input key={c.zone_class} className="input vra-in" placeholder={`Note for ${c.name}`} value={zoneNotes[String(c.zone_class)] ?? ""} onChange={(e) => setZoneNotes({ ...zoneNotes, [String(c.zone_class)]: e.target.value })} />
              ))}
              {products.length > 1 && <button type="button" className="vra-ghost vra-danger" onClick={() => { setProducts(products.filter((_, j) => j !== active)); setActive(0); }}><Trash2 size={13} /> Remove this input</button>}
            </details>
          </details>
        )}

        <div className="vra-trial">
          <div className="vra-trial-head"><FlaskConical size={15} /><b>Trial</b>
            <span className="vra-help" title="On-farm strip trial: control strips get the standard rate so you can compare the variable rate against it at harvest.">?</span><Switch checked={trial.enabled} onChange={(v) => setTrial({ ...trial, enabled: v })} /></div>
          {trial.enabled && (
            <div className="vra-pair2">
              <label><span className="vra-lbl">Direction (°)</span><input className="input vra-in num" type="number" min={0} max={359} value={trial.direction_deg} onChange={(e) => setTrial({ ...trial, direction_deg: ((Number(e.target.value) % 360) + 360) % 360 })} /></label>
              <label><span className="vra-lbl">Strips</span><select className="select vra-in" value={String(trial.n_strips)} onChange={(e) => setTrial({ ...trial, n_strips: Number(e.target.value) })}>{[2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n}>{n}</option>)}</select></label>
              <label><span className="vra-lbl">Run</span><select className="select vra-in" value={trial.orientation} onChange={(e) => setTrial({ ...trial, orientation: e.target.value as TrialConfig["orientation"] })}><option value="parallel">Along passes</option><option value="perpendicular">Across passes</option></select></label>
              <label><span className="vra-lbl">Width (m)</span><input className="input vra-in num" type="number" min={5} max={500} value={trial.control_width_m} onChange={(e) => setTrial({ ...trial, control_width_m: Number(e.target.value) })} /></label>
            </div>
          )}
        </div>

        {!fieldInvalid && (listErrors.length > 0 || previewErr || serverErrors.length > 0) && (
          <Alert tone="error"><ul className="zt-errors">{[...listErrors, ...(previewErr ? [previewErr] : []), ...serverErrors].map((e) => <li key={e}>{e}</li>)}</ul></Alert>
        )}
        {!!summary?.warnings.length && <Alert tone="warning"><ul className="zt-errors">{summary.warnings.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
        {summary && (
          <dl className="vra-sum num">
            {summary.products.map((x) => (
              <div key={x.name}><dt>{x.name}</dt><dd>{fmtRate(x.total)} {x.quantity_unit}</dd>
                <small className={x.difference >= 0 ? "wx-up" : "wx-down"}>{x.difference >= 0 ? "−" : "+"}{fmtRate(Math.abs(x.difference))} {x.quantity_unit} vs flat rate</small></div>
            ))}
          </dl>
        )}
      </div>

      <footer className="vra-foot2">
        <button type="button" className="vra-save" disabled={blocked || fieldInvalid || busy || !dirty} onClick={save}><Check size={15} /> {busy ? "Saving…" : saved && !dirty ? "Saved" : "Save"}</button>
        <div className="vra-export">
          <button type="button" className="vra-exp" disabled={!saved || dirty || summary?.valid === false || zm?.stale} title={!saved ? "Save first" : dirty ? "Save your changes first" : undefined} onClick={() => setExportOpen((o) => !o)}><Download size={15} /> Export</button>
          {exportOpen && (
            <div className="wx-pop vra-exp-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => void exp("shp")}>Shapefile (.zip)</button>
              <button type="button" role="menuitem" onClick={() => void exp("geojson")}>GeoJSON</button>
              <button type="button" role="menuitem" onClick={() => void exp("csv")}>CSV</button>
              <button type="button" role="menuitem" onClick={() => void exp("tif")}>GeoTIFF (5 m)</button>
              <p className="vra-exp-h">Tractor terminals (ISO 11783)</p>
              <button type="button" role="menuitem" onClick={() => void exp("isoxml")}><span>ISOXML · grid</span><small>Trimble, CNH, Raven, Topcon, Müller…</small></button>
              <button type="button" role="menuitem" onClick={() => void exp("isoxml-zones")}><span>ISOXML · zones</span><small>Older terminals without grid support</small></button>
              <p className="vra-exp-h">Send to machines</p>
              <button type="button" role="menuitem" onClick={() => { setExportOpen(false); setSendOpen(true); }}><span>John Deere Operations Center…</span><small>Wireless to the display, no USB</small></button>
            </div>
          )}
          {sendOpen && saved && <SendRxModal rxId={saved.id} rxName={saved.name} onClose={() => setSendOpen(false)} />}
        </div>
      </footer>
    </div>
  );
}
