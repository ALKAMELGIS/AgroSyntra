import { Check, Layers3, Leaf, Map as MapIcon, MoreHorizontal, Pencil, Plus, RefreshCw, ScanLine, Sprout, Trash2, TriangleAlert, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Button, Field, Input, Select, useToast } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { api, type Farm, type FieldGroup, type FieldStatus, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { type RotCrop, type RotData, type RotNote, type RotSeason } from "./CropRotation";
import { CropSelect } from "./crops";
import { IRRIGATION, SOILS, STATUS_LABEL } from "./FieldModals";
import { RotPage } from "./RotPage";
import "./rotation.css";

type Row = { season: RotSeason; out: boolean; crops: RotCrop[] };
const blank = (): RotCrop => ({ crop: "", variety: "", sowing_date: null, harvest_date: null, expected_yield_t_ha: null, actual_yield_t_ha: null });
const same = (a: Row, b: Row) => a.out === b.out && JSON.stringify(a.crops.filter((c) => c.crop.trim())) === JSON.stringify(b.crops.filter((c) => c.crop.trim()));

/**
 * The crop rotation of one field: every season, newest first, with its crop(s), variety, planting / harvest dates and yield,
 * edited in one place and saved together. Rotation warnings update while you type (nothing is saved until Save).
 */
export function FieldRotationPage({ field, focusSeason, onClose, onSaved, onNewSeason, onEditBoundary, backLabel }: {
  field: FieldT; focusSeason?: string | null; onClose: () => void; onSaved: () => void; onNewSeason: () => void; onEditBoundary: () => void; backLabel?: string;
}) {
  const [sec, setSec] = useState<"rotation" | "soil" | "health">("rotation");
  const toast = useToast();
  const { can } = useAuth();
  const write = can("fields:write");
  const rot = useApi<RotData>("/rotation", []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [orig, setOrig] = useState<Row[]>([]);
  const [notes, setNotes] = useState<Record<string, RotNote[]>>({});
  const [busy, setBusy] = useState(false);
  const reloadAfterSave = useRef(false);
  const farms = useApi<Farm[]>("/farms", []);
  const groups = useApi<FieldGroup[]>("/field-groups", []);
  // the field itself: name and details (these belong to the field, in every season)
  const initial = { name: field.name, farm_id: field.farm_id ?? "", group_id: field.group_id ?? "", status: field.status, irrigation: field.irrigation, soil_type: field.soil_type, notes: field.notes };
  const [meta, setMeta] = useState(initial);
  const metaChanged = JSON.stringify(meta) !== JSON.stringify(initial);
  const today = new Date().toISOString().slice(0, 10);

  // rows from the server, keeping what the user already edited (e.g. after adding a season)
  useEffect(() => {
    if (!rot.data) return;
    const cells = new Map(rot.data.cells.filter((c) => c.field_id === field.id).map((c) => [c.season_id, c.crops]));
    const fresh = [...rot.data.seasons].sort((a, b) => b.start_date.localeCompare(a.start_date)).map((s) => ({
      season: s, out: s.excluded_fields.includes(field.id), crops: (cells.get(s.id) ?? []).map((c) => ({ ...blank(), ...c })),
    }));
    setOrig(fresh.map((r) => ({ ...r, crops: r.crops.map((c) => ({ ...c })) })));
    const takeSaved = reloadAfterSave.current; // just saved: show exactly what the server kept
    reloadAfterSave.current = false;
    setRows((prev) => fresh.map((r) => (!takeSaved && prev?.find((p) => p.season.id === r.season.id)) || (r.crops.length || r.out ? { ...r, crops: r.crops.map((c) => ({ ...c })) } : { ...r, crops: [blank()] })));
    setNotes(rot.data.notes[field.id] ?? {});
  }, [rot.data, field.id]);

  // opened from a cell: bring that season into view
  const focused = useRef(false);
  useEffect(() => {
    if (!rows || !focusSeason || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => {
      // scroll only the page's own column (scrollIntoView would also move the app shell)
      const el = document.getElementById(`fr-${focusSeason}`);
      const box = el?.closest(".rpg") as HTMLElement | null;
      if (el && box) box.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight / 3), behavior: "smooth" });
    });
  }, [rows, focusSeason]);

  // live rotation warnings for what is on screen
  const key = useMemo(() => JSON.stringify(rows?.map((r) => [r.season.id, r.out ? [] : r.crops.map((c) => c.crop.trim()).filter(Boolean)])), [rows]);
  const first = useRef(true);
  useEffect(() => {
    if (!rows) return;
    if (first.current) { first.current = false; return; }
    const t = window.setTimeout(() => {
      void api<{ notes: Record<string, RotNote[]> }>("/rotation/check", { body: { field_id: field.id, seasons: Object.fromEntries(JSON.parse(key) as [string, string[]][]) } })
        .then((r) => setNotes(r.notes)).catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (si: number, ci: number, p: Partial<RotCrop>) => setRows((rs) => rs!.map((r, i) => (i !== si ? r : { ...r, crops: r.crops.map((c, j) => (j === ci ? { ...c, ...p } : c)) })));
  const changed = rows ? rows.filter((r) => { const o = orig.find((x) => x.season.id === r.season.id); return !o || !same(r, o); }) : [];
  const bad = rows?.some((r) => r.crops.some((c) => c.sowing_date && c.harvest_date && c.harvest_date < c.sowing_date));
  const save = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      if (metaChanged) await api(`/fields/${field.id}`, { method: "PATCH", body: { ...meta, name: meta.name.trim(), farm_id: meta.farm_id || null, group_id: meta.group_id || null } });
      for (const r of changed) {
        const o = orig.find((x) => x.season.id === r.season.id);
        if (r.out !== (o?.out ?? false)) await api(`/rotation/seasons/${r.season.id}/fields/${field.id}`, { method: "PUT", body: { included: !r.out } });
        if (!r.out) await api(`/rotation/cells/${field.id}/${r.season.id}`, { method: "PUT", body: { crops: r.crops.filter((c) => c.crop.trim()).map((c) => ({ ...c, variety: c.variety ?? "" })) } });
      }
      toast(changed.length || metaChanged ? `${meta.name.trim() || field.name} saved` : "Nothing changed");
      onSaved(); // the page stays open with the saved values
      reloadAfterSave.current = true;
      rot.reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  /** Cancel: put back what is saved, stay on the page */
  const discard = () => {
    setMeta(initial);
    setRows(orig.map((r) => ({ ...r, crops: r.crops.length || r.out ? r.crops.map((c) => ({ ...c })) : [blank()] })));
  };
  const yieldIn = (v: string) => (v === "" ? null : Math.max(0, Number(v)));
  const curIdx = rows ? rows.findIndex((r) => r.season.start_date <= today && r.season.end_date >= today) : -1;
  const cur = curIdx >= 0 ? rows![curIdx] : null;
  const toggleOut = (si: number) => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, out: !x.out, crops: x.out ? (x.crops.length ? x.crops : [blank()]) : x.crops })));

  return (
    <RotPage title={meta.name.trim() || field.name} kicker="Field editing" backLabel={backLabel ?? "Field"} onClose={onClose} wide
      titleNode={
        <label className="fe-name" title="Field name: click to rename">
          <input value={meta.name} disabled={!write} onChange={(e) => setMeta({ ...meta, name: e.target.value })} aria-label="Field name" maxLength={200} />
          {write && <Pencil size={16} aria-hidden className="fe-name-pen" />}
        </label>
      }
      footer={write ? <>
      {cur && <MoreMenu items={[cur.out
        ? { label: `Add field to ${cur.season.name}`, icon: <Plus size={15} />, onClick: () => toggleOut(curIdx) }
        : { label: `Remove field from ${cur.season.name}`, icon: <Trash2 size={15} />, danger: true, onClick: () => toggleOut(curIdx) }]} />}
      <Button icon={<X size={15} />} disabled={busy || (!changed.length && !metaChanged)} onClick={discard}>Cancel</Button>
      <Button variant="primary" icon={<Check size={15} />} loading={busy} disabled={!rows || bad || !meta.name.trim() || (!changed.length && !metaChanged)} onClick={() => void save()}>Save</Button>
    </> : <Button onClick={onClose}>Close</Button>}>
      <div className="fe-top">
        <div className="fe-map">
          <FieldScenePreview field={field} label="" overlayUrl={null} corners={null} />
          <span className="fe-area num">{num(field.area_ha, 1)} ha</span>
          {write && <button type="button" className="fe-edit-border" onClick={onEditBoundary} title="Edit the boundary on the map; satellite statistics are recomputed for the new shape"><Pencil size={14} aria-hidden /> Edit boundary</button>}
        </div>
        <div className="fe-side">
          <section className="fe-sec fe-sec--first">
        <h2 title="These details belong to the field in every season">Field details</h2>
        <div className="fe-grid">
          <Field label="Irrigation"><Select value={meta.irrigation} disabled={!write} onChange={(e) => setMeta({ ...meta, irrigation: e.target.value })} options={IRRIGATION} /></Field>
          <Field label="Soil texture"><Select value={meta.soil_type} disabled={!write} onChange={(e) => setMeta({ ...meta, soil_type: e.target.value })} options={SOILS.map((x) => ({ value: x, label: x || "Not set" }))} /></Field>
          <Field label="Farm"><Select value={meta.farm_id} disabled={!write} onChange={(e) => setMeta({ ...meta, farm_id: e.target.value })} options={[{ value: "", label: "No farm" }, ...(farms.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} /></Field>
          <Field label="Group"><Select value={meta.group_id} disabled={!write} onChange={(e) => setMeta({ ...meta, group_id: e.target.value })} options={[{ value: "", label: "No group" }, ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name }))]} /></Field>
          <Field label="Status"><Select value={meta.status} disabled={!write} onChange={(e) => setMeta({ ...meta, status: e.target.value as FieldStatus })} options={(Object.keys(STATUS_LABEL) as FieldStatus[]).map((k) => ({ value: k, label: STATUS_LABEL[k] }))} /></Field>
        </div>
        <Field label="Notes"><textarea className="textarea" value={meta.notes} disabled={!write} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} rows={2} /></Field>
      </section>

        </div>
      </div>

      <div className="fe-tabs" role="tablist" aria-label="Field records">
        {([["rotation", "Crop rotation", <Sprout key="r" size={15} />], ["soil", "Soil and environment", <Layers3 key="s" size={15} />], ["health", "Plant health", <ScanLine key="h" size={15} />]] as const).map(([k, label, ic]) => (
          <button key={k} type="button" role="tab" aria-selected={sec === k} className={sec === k ? "on" : ""} onClick={() => setSec(k)}>{ic}<span>{label}</span></button>
        ))}
      </div>
      {sec === "rotation" && <>
      <p className="fe-tab-note subtle">Each season keeps its own crops, dates and yield, newest first. Rotation warnings update as you type.</p>
      {rot.error && <Alert tone="error">{errorMessage(rot.error)}</Alert>}
      {!rows ? <div className="cr-loading" style={{ minHeight: 180, margin: 0 }} /> : !rows.length ? (
        <div className="fp-empty"><h3>No seasons yet</h3><p>Create a season (e.g. 2026 or 2025/26) to record what grows on this field.</p>
          {write && <Button variant="primary" icon={<Plus size={15} />} onClick={onNewSeason}>New season</Button>}</div>
      ) : (
        <div className="fr">
          <div className="fr-head" aria-hidden><span>Crop</span><span>Variety / hybrid</span><span>Planting date</span><span>Harvest date</span><span>Average yield</span><span /></div>
          {rows.map((r, si) => [r, si] as const).sort((a, b) => b[0].season.start_date.localeCompare(a[0].season.start_date)).map(([r, si]) => {
            const n = notes[r.season.id] ?? [];
            const cur = r.season.start_date <= today && r.season.end_date >= today;
            return (
              <section key={r.season.id} id={`fr-${r.season.id}`} className={`fr-season ${cur ? "is-current" : ""} ${r.out ? "is-out" : ""} ${focusSeason === r.season.id ? "is-focus" : ""}`} aria-label={r.season.name}>
                <div className="fr-season-top">
                  <b>{r.season.name}</b>
                  <small className="subtle">{date(r.season.start_date)} – {date(r.season.end_date)}</small>
                  {cur && <span className="fr-now">Current</span>}
                  <span className="grow" />
                  {write && (
                    <button type="button" className="fr-link" onClick={() => toggleOut(si)}>
                      {r.out ? "Add to this season" : "Not in this season"}
                    </button>
                  )}
                </div>
                {r.out ? <p className="fr-outnote">The field is not in this season</p> : <>
                  {r.crops.map((c, ci) => (
                    <div key={ci} className="fr-row">
                      <CropSelect value={c.crop} onChange={(v) => set(si, ci, { crop: v })} placeholder={ci ? "Second crop" : "Select a crop"} allowClear compact />
                      <Input aria-label="Variety / hybrid" placeholder="Not selected" value={c.variety ?? ""} disabled={!write} onChange={(e) => set(si, ci, { variety: e.target.value })} />
                      <DateInput aria-label="Planting date" placeholder="Select date" value={c.sowing_date} onChange={(v) => set(si, ci, { sowing_date: v || null })} />
                      <DateInput aria-label="Harvest date" placeholder="Select date" value={c.harvest_date} min={c.sowing_date ?? undefined} onChange={(v) => set(si, ci, { harvest_date: v || null })}
                        className={c.sowing_date && c.harvest_date && c.harvest_date < c.sowing_date ? "is-invalid" : undefined} />
                      <label className="cr-al-area fr-yield"><Input type="number" min={0} step="0.1" inputMode="decimal" aria-label="Average yield (t/ha)" placeholder="—"
                        value={c.actual_yield_t_ha ?? ""} disabled={!write} onChange={(e) => set(si, ci, { actual_yield_t_ha: yieldIn(e.target.value) })} /><span>t/ha</span></label>
                      {write && (ci === r.crops.length - 1 && r.crops.length < 3 && c.crop
                        ? <button type="button" className="fr-icon" aria-label={`Add another crop in ${r.season.name}`} title="Add another crop this season" onClick={() => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, crops: [...x.crops, blank()] })))}><Plus size={15} /></button>
                        : (r.crops.length > 1 || c.crop) ? <button type="button" className="fr-icon" aria-label={`Remove ${c.crop || "crop"}`} onClick={() => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, crops: x.crops.length > 1 ? x.crops.filter((_, j) => j !== ci) : [blank()] })))}><Trash2 size={14} /></button>
                          : <span />)}
                    </div>
                  ))}
                  {!!n.length && (
                    <ul className="fr-notes">
                      {n.map((x, i) => <li key={i} className={`cr-ed-note cr-ed-note--${x.level}`}>{x.level === "good" ? <Leaf size={13} /> : <TriangleAlert size={13} />}<span>{x.message}</span></li>)}
                    </ul>
                  )}
                </>}
              </section>
            );
          })}
          {write && <Button className="fe-newseason" icon={<Plus size={15} />} onClick={onNewSeason}>New season</Button>}
        </div>
      )}
      </>}
      {sec === "soil" && <SoilMaps fieldId={field.id} />}
      {sec === "health" && <PlantHealth fieldId={field.id} />}
    </RotPage>
  );
}

/** The page's less common actions (remove the field from this season) behind one quiet ⋯ button beside Save. */
function MoreMenu({ items }: { items: { label: string; icon: ReactNode; danger?: boolean; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", off);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", off); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return (
    <span className="fe-more" ref={box}>
      <button type="button" className="btn fe-more-btn" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><MoreHorizontal size={16} /></button>
      {open && (
        <span className="fe-more-pop" role="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? "is-danger" : ""} onClick={() => { setOpen(false); it.onClick(); }}>{it.icon}{it.label}</button>
          ))}
        </span>
      )}
    </span>
  );
}

type Diagnosis = { id: string; crop: string; condition: string; confidence: number; status: string; taken_at: string; advice: { kind: string } };

/** The field's plant-health record: every plant-camera diagnosis saved on it, newest first. */
function PlantHealth({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const list = useApi<Diagnosis[]>(`/plant/detections?field_id=${fieldId}&limit=12`, [fieldId]);
  const items = list.data ?? [];
  const sick = items.filter((d) => d.condition.toLowerCase() !== "healthy").length;
  return (
    <section className="fe-sec fe-health">
      <div className="fe-health-h">
        <div>
          <p className="subtle">Diagnoses from the plant camera (on-device AI), with their photo and advice. Confirm in the field before treating.</p></div>
        <Button icon={<ScanLine size={15} />} onClick={() => nav("/assistant/camera")}>Plant camera</Button>
      </div>
      {list.error ? <Alert tone="error">{errorMessage(list.error)}</Alert> : !list.data ? null : !items.length ? (
        <p className="fe-health-empty">No diagnoses yet. Photograph a leaf in this field with the plant camera and save it here.</p>
      ) : <>
        <p className="fe-health-sum" data-no-i18n>{sick ? `${sick} / ${items.length}` : `${items.length}`} <span>{sick ? "with a problem" : "all healthy"}</span></p>
        <ul className="fe-health-list">
          {items.map((d) => (
            <li key={d.id}>
              <i className={d.condition.toLowerCase() === "healthy" ? "ok" : d.advice?.kind === "viral" ? "bad" : ""} />
              <span className="fe-h-txt"><b data-no-i18n>{d.crop} · {d.condition}</b><small>{date(d.taken_at)} · {Math.round(d.confidence * 100)}%{d.status === "confirmed" ? " · confirmed" : ""}</small></span>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}

type Stat = { mean: number; min: number; max: number; pixels: number };
type Cls = { value: number; label: string; shares?: { value: number; share: number; label?: string }[] };
type OlmProfile = {
  status: string; error: string | null; fetched_at: string | null; soil: Record<string, Partial<Record<"ph" | "soc" | "sand" | "bulkdens" | "water33", Stat>>>;
  texture: Record<string, Cls>; landcover: (Cls & { year: number })[]; elevation: Stat | null; rainfall: Record<string, number>; rainfall_annual_mm?: number;
  resolution: Record<string, string>; errors?: string[];
};
const DEPTHS = ["b0cm", "b10cm", "b30cm", "b60cm", "b100cm", "b200cm"];
const dl = (d: string) => d.replace(/^b(\d+)cm$/, "$1 cm");
const f1 = (v?: number | null, d = 1) => (v == null ? "—" : num(v, d));

/** Soil, land cover, terrain and rainfall of the field from OpenLandMap's open global maps. */
function SoilMaps({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const q = useApi<{ profile: OlmProfile | null; attribution: string }>(`/fields/${fieldId}/openlandmap`, [fieldId]);
  const [busy, setBusy] = useState(false);
  const p = q.data?.profile;
  const refresh = async () => {
    setBusy(true);
    try { await api(`/fields/${fieldId}/openlandmap/refresh`, { method: "POST" }); await q.reload(); toast("Updated from OpenLandMap"); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const showOnMap = async (layer: string, depth?: string) => {
    try {
      await api("/gis/layers/openlandmap", { method: "POST", body: { layer, depth } });
      nav(`/fields/${fieldId}`);
    } catch (e) { toast(errorMessage(e), true); }
  };
  const top = p?.soil?.b0cm ?? {};
  const tex = p?.texture?.b0cm;
  const lc = p?.landcover ?? [];
  const now = lc[lc.length - 1];
  return (
    <section className="fe-sec fe-olm">
      <div className="fe-health-h">
        <div>
          <p className="subtle">From OpenLandMap open global maps: soil by depth (250 m), land cover since 1990 (30 m), terrain and long-term rainfall. Model estimates — confirm with a soil sample.</p></div>
        <span className="fe-olm-act">
          {p && <Button icon={<MapIcon size={15} />} onClick={() => void showOnMap("ph", "b0cm")}>Show on map</Button>}
          <Button variant={p ? "secondary" : "primary"} icon={<RefreshCw size={15} />} loading={busy} onClick={() => void refresh()}>{p ? "Update" : "Read from OpenLandMap"}</Button>
        </span>
      </div>
      {q.error ? <Alert tone="error">{errorMessage(q.error)}</Alert> : !q.data ? <div className="cr-loading" style={{ minHeight: 120, margin: 0 }} /> : !p ? (
        <p className="fe-health-empty"><Layers3 size={15} /> Not read yet. One click reads this field's soil, land cover, elevation and rainfall from the official OpenLandMap files (about 15 seconds).</p>
      ) : <>
        {p.status === "error" && <Alert tone="warning">{p.error}</Alert>}
        <div className="fe-olm-kpis" data-no-i18n>
          <Kpi label="Topsoil pH" value={f1(top.ph?.mean)} sub={top.ph ? (top.ph.mean > 8.2 ? "alkaline" : top.ph.mean < 5.5 ? "acidic" : "neutral") : ""} warn={!!top.ph && (top.ph.mean > 8.2 || top.ph.mean < 5.5)} />
          <Kpi label="Organic carbon" value={f1(top.soc?.mean)} unit="g/kg" sub={top.soc && top.soc.mean < 6 ? "low" : ""} warn={!!top.soc && top.soc.mean < 6} />
          <Kpi label="Sand" value={f1(top.sand?.mean, 0)} unit="%" />
          <Kpi label="Texture" value={tex?.label ?? "—"} />
          <Kpi label="Elevation" value={f1(p.elevation?.mean, 0)} unit="m" />
          <Kpi label="Rainfall" value={p.rainfall_annual_mm != null ? num(p.rainfall_annual_mm, 0) : "—"} unit="mm/yr" />
        </div>
        <details className="fe-olm-depth">
        <summary>Soil by depth <span className="subtle" data-no-i18n>· 0–200 cm</span></summary>
        <div className="fe-olm-table" role="table" aria-label="Soil by depth">
          <div role="row" className="fe-olm-tr fe-olm-th">
            <span role="columnheader">Depth</span><span role="columnheader" className="num">pH</span><span role="columnheader" className="num">Organic C (g/kg)</span><span role="columnheader" className="num">Sand (%)</span>
            <span role="columnheader" className="num">Bulk density (kg/m³)</span><span role="columnheader" className="num">Field capacity (% vol)</span><span role="columnheader">Texture</span>
          </div>
          {DEPTHS.filter((d) => p.soil?.[d] || p.texture?.[d]).map((d) => {
            const r = p.soil?.[d] ?? {};
            return (
              <div role="row" key={d} className="fe-olm-tr" data-no-i18n>
                <span role="cell"><b>{dl(d)}</b></span><span role="cell" className="num">{f1(r.ph?.mean)}</span><span role="cell" className="num">{f1(r.soc?.mean)}</span>
                <span role="cell" className="num">{f1(r.sand?.mean, 0)}</span><span role="cell" className="num">{f1(r.bulkdens?.mean, 0)}</span>
                <span role="cell" className="num">{f1(r.water33?.mean, 0)}</span><span role="cell">{p.texture?.[d]?.label ?? "—"}</span>
              </div>
            );
          })}
        </div>
        </details>
        {lc.length > 0 && (
          <div className="fe-olm-lc">
            <h3>Land cover over the years</h3>
            <ol data-no-i18n>
              {lc.map((x) => (
                <li key={x.year} className={x === now ? "is-now" : ""} title={`${x.label} · ${Math.round((x.shares?.[0]?.share ?? 1) * 100)}%`}>
                  <i aria-hidden /><b>{x.year}</b><span>{x.label.replace(/\s*\(\d+\)$/, "")}</span><small>{Math.round((x.shares?.[0]?.share ?? 1) * 100)}%</small>
                </li>
              ))}
            </ol>
          </div>
        )}
        <p className="fe-olm-src" data-no-i18n>{q.data.attribution} · CC-BY-SA 4.0 / CC-BY 4.0 · {p.fetched_at ? date(p.fetched_at) : ""}{p.errors?.length ? ` · ${p.errors.length} layer(s) unavailable` : ""}</p>
      </>}
    </section>
  );
}

function Kpi({ label, value, unit, sub, warn }: { label: string; value: string; unit?: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`fe-olm-kpi ${warn ? "is-warn" : ""}`}>
      <small>{label}</small>
      <b>{value}{unit && value !== "—" ? <em> {unit}</em> : null}</b>
      {sub && <span>{sub}</span>}
    </div>
  );
}
