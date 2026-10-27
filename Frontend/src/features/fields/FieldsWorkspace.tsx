import { Check, PanelLeftClose, PanelLeftOpen, PenLine, Plus, Search, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Empty, Field, Input, Modal, Spinner, useToast } from "@/design-system/components";
import { GisMap } from "@/gis/GisMap";
import { api, type FieldT, type Observation, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha, ndviColor, num, thumbPath } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { FieldDetail } from "./FieldDetail";
import { FieldMapLayer } from "./FieldMapLayer";
import { FieldsBulkActionBar } from "./FieldsBulkActionBar";
import { fieldAttributeLabel, fieldMapLabelText } from "./fieldMapLabels";
import { MapLayerPicker } from "./MapLayerPicker";
import type { FieldIndex } from "./indices";
import { emptyLayers, Workspace, type FieldMapLabel, type FieldPanelMode, type MapLayerSelection, type MapLayers } from "./workspace";
import "./fields.css";

type Sort = "name" | "area" | "ndvi";

export function FieldThumb({ field, size = 44 }: { field: FieldT; size?: number }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="field-thumb" aria-hidden>
      <path d={thumbPath(field.geometry, size, 5)} fill={ndviColor(field.latest_ndvi)} stroke="#0A1628" strokeWidth={1} strokeLinejoin="round" />
    </svg>
  );
}

export default function FieldsWorkspace() {
  const { fieldId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [seasonId, setSeasonId] = useState<string>("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [drawing, setDrawing] = useState(false);
  const [newGeom, setNewGeom] = useState<GeoJSON.Polygon | null>(null);
  const [importing, setImporting] = useState(false);
  const [layers, setLayersState] = useState<MapLayers>(emptyLayers);
  const pickCb = useRef<((l: [number, number]) => void) | null>(null);
  const [picking, setPicking] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [fieldPanel, setFieldPanel] = useState<FieldPanelMode>("closed");
  const [activeIndex, setActiveIndex] = useState<FieldIndex>("ndvi");
  const [activeObservation, setActiveObservation] = useState<Observation | null>(null);
  const [indexLayerVisible, setIndexLayerVisible] = useState(true);
  const [mapLayer, setMapLayer] = useState<MapLayerSelection>({ kind: "crop" });
  const [fieldMapLabel, setFieldMapLabel] = useState<FieldMapLabel>("field_name");
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [detailStartTab, setDetailStartTab] = useState<"status" | "zones" | undefined>();

  const seasons = useApi<Season[]>("/seasons");
  const fields = useApi<FieldT[]>(`/fields${seasonId ? `?season_id=${seasonId}` : ""}`);
  const limits = useApi<{ max_area_ha: number | null; used_area_ha: number; remaining_ha: number | null; bypass: boolean }>("/orgs/current/limits");
  const list = useMemo(() => {
    const items = (fields.data ?? []).filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
    return items.sort((a, b) => sort === "area" ? b.area_ha - a.area_ha : sort === "ndvi" ? (b.latest_ndvi ?? -1) - (a.latest_ndvi ?? -1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [fields.data, q, sort]);
  const selected = fields.data?.find((f) => f.id === fieldId) ?? null;
  /** Keep every field in the current list in view when one is opened (not only the selected bbox). */
  const mapFitBbox = useMemo((): FieldT["bbox"] | null => {
    const all = fields.data ?? [];
    if (!all.length || !fieldId) return null;
    return all.reduce(
      (acc, f) => [
        Math.min(acc[0], f.bbox[0]),
        Math.min(acc[1], f.bbox[1]),
        Math.max(acc[2], f.bbox[2]),
        Math.max(acc[3], f.bbox[3]),
      ],
      [Infinity, Infinity, -Infinity, -Infinity] as FieldT["bbox"],
    );
  }, [fields.data, fieldId]);
  const total = (fields.data ?? []).reduce((s, f) => s + f.area_ha, 0);
  const season = seasons.data?.find((s) => s.id === seasonId);

  const setLayers = useCallback((patch: Partial<MapLayers>) => setLayersState((l) => ({ ...l, ...patch })), []);
  const closeField = useCallback(() => {
    setBulkSelected([]);
    setLayersState(emptyLayers);
    setFieldPanel("closed");
    nav("/fields");
  }, [nav]);

  useEffect(() => {
    if (!selected) {
      setFieldPanel("closed");
      setActiveObservation(null);
      setBulkSelected([]);
      return;
    }
    setActiveIndex("ndvi");
    setActiveObservation(null);
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeField(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, closeField]);

  const ctx = useMemo(() => ({
    layers, setLayers, refreshFields: fields.reload,
    pickPoint: (cb: (l: [number, number]) => void) => { pickCb.current = cb; setPicking(true); },
    fieldPanel: selected ? fieldPanel : "closed" as FieldPanelMode,
    setFieldPanel,
    activeIndex,
    setActiveIndex,
    activeObservation,
    setActiveObservation,
    indexLayerVisible,
    setIndexLayerVisible,
    mapLayer,
    setMapLayer,
    fieldMapLabel,
    setFieldMapLabel,
  }), [layers, setLayers, fields.reload, selected, fieldPanel, activeIndex, activeObservation, indexLayerVisible, mapLayer, fieldMapLabel]);

  /** Checkbox selection drives the bottom action bar (not row highlight alone). */
  const actionBarFields = useMemo(
    () => (fields.data ?? []).filter((f) => bulkSelected.includes(f.id)),
    [fields.data, bulkSelected],
  );

  const mapHighlightIds = useMemo(
    () => (bulkSelected.length ? bulkSelected : fieldId ? [fieldId] : []),
    [bulkSelected, fieldId],
  );

  const mapFieldLabels = useMemo(() => {
    const items = (fields.data ?? []).map((f) => {
      let text = fieldMapLabelText(f, fieldMapLabel);
      if (mapLayer.kind === "planting") text = fieldAttributeLabel(f, "planting");
      else if (mapLayer.kind === "harvest") text = fieldAttributeLabel(f, "harvest");
      else if (mapLayer.kind === "yield") text = fieldAttributeLabel(f, "yield");
      else if (fieldMapLabel === "none") text = "";
      return { id: f.id, text };
    });
    return items;
  }, [fields.data, fieldMapLabel, mapLayer]);

  const clearBulk = useCallback(() => setBulkSelected([]), []);

  const clearActionBar = useCallback(() => setBulkSelected([]), []);

  const handleBulkDeleted = useCallback(
    (deletedIds: string[]) => {
      void fields.reload();
      if (fieldId && deletedIds.includes(fieldId)) {
        setLayersState(emptyLayers);
        setActiveObservation(null);
        setFieldPanel("closed");
        nav("/fields", { replace: true });
      }
    },
    [fieldId, nav, fields],
  );

  const isFieldChecked = useCallback((id: string) => bulkSelected.includes(id), [bulkSelected]);

  const toggleFieldCheck = (id: string) => {
    const on = bulkSelected.includes(id);
    setBulkSelected(on ? bulkSelected.filter((x) => x !== id) : [...bulkSelected, id]);
    if (!on) {
      if (fieldId !== id) nav(`/fields/${id}`);
      setFieldPanel((p) => (p === "open" ? "open" : "minimized"));
    }
  };

  const openWorkspace = useCallback(
    (id: string) => {
      setLayersState(emptyLayers);
      setActiveObservation(null);
      setDetailStartTab(undefined);
      setFieldPanel("open");
      if (fieldId !== id) nav(`/fields/${id}`);
    },
    [fieldId, nav],
  );

  const focusFieldOnMap = (id: string) => {
    setLayersState(emptyLayers);
    setActiveObservation(null);
    setFieldPanel("minimized");
    nav(`/fields/${id}`);
  };

  const openVra = (id: string) => {
    setDetailStartTab("zones");
    setFieldPanel("open");
    if (fieldId !== id) nav(`/fields/${id}`);
    clearBulk();
  };

  return (
    <Workspace.Provider value={ctx}>
      <div className={`ws ${selected ? "ws-field-open" : ""} ${listOpen ? "" : "ws-list-collapsed"}`}>
        <aside id="ws-field-list" className="ws-list">
          <header className="ws-list-head">
            <div className="ws-list-top">
              {listOpen && (
                <>
                  <div className="ws-list-top-main">
                    <div className="row between">
                      <div>
                        <select className="season-select" value={seasonId} onChange={(e) => setSeasonId(e.target.value)} aria-label="Season">
                          <option value="">All fields</option>
                          {seasons.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                        <div className="subtle num">{ha(total, 0)} · {fields.data?.length ?? 0} fields{season ? ` · ${season.start_date.slice(0, 4)}–${season.end_date.slice(0, 4)}` : ""}</div>
                      </div>
                      {can("fields:write") && (
                        <div className="row">
                          <Button size="sm" variant="ghost" icon={<Upload size={15} />} onClick={() => setImporting(true)} title="Import" />
                          <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => { setDrawing(true); nav("/fields"); }}>Field</Button>
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ws-list-toggle"
                    aria-expanded
                    aria-controls="ws-field-list"
                    title="Hide field list"
                    onClick={() => setListOpen(false)}
                  >
                    <PanelLeftClose size={17} strokeWidth={1.75} aria-hidden />
                  </button>
                </>
              )}
              {!listOpen && (
                <button
                  type="button"
                  className="ws-list-toggle ws-list-toggle--solo"
                  aria-expanded={false}
                  aria-controls="ws-field-list"
                  title="Show field list"
                  onClick={() => setListOpen(true)}
                >
                  <PanelLeftOpen size={17} strokeWidth={1.75} aria-hidden />
                </button>
              )}
            </div>
            {listOpen && (
              <div className="ws-search">
                <Search size={15} />
                <input placeholder="Search field" value={q} onChange={(e) => setQ(e.target.value)} />
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
                  <option value="name">Name</option><option value="area">Area</option><option value="ndvi">NDVI</option>
                </select>
              </div>
            )}
          </header>
          {listOpen && <div className="ws-items">
            {fields.loading && !fields.data && <Spinner />}
            {fields.data && !list.length && (
              <Empty icon={<PenLine size={28} />} title={fields.data.length ? "No matches" : "No fields yet"}
                text={fields.data.length ? "Try a different search." : "Draw a field boundary on the map or import GeoJSON / Shapefile."}
                action={can("fields:write") && !fields.data.length ? <Button variant="primary" onClick={() => setDrawing(true)}>Draw first field</Button> : undefined} />
            )}
            {list.map((f) => {
              const checked = isFieldChecked(f.id);
              return (
                <div key={f.id} className={`ws-item ${f.id === fieldId ? "active" : ""} ${checked ? "ws-item-checked" : ""}`} data-checked={checked || undefined}>
                  <button
                    type="button"
                    className="ws-item-main"
                    title="Open workspace"
                    aria-label={`Open workspace for ${f.name}`}
                    onClick={() => openWorkspace(f.id)}
                  >
                    <FieldThumb field={f} size={44} />
                    <span className="grow" style={{ textAlign: "left" }}>
                      <span className="ws-item-name truncate">{f.name}</span>
                      <span className="subtle num">{ha(f.area_ha)}{f.crops[0] ? ` · ${f.crops[0].crop}` : ""}</span>
                    </span>
                    <span className="ws-item-badges">
                      {f.latest_ndvi != null && <span className="ndvi-pill num" style={{ background: ndviColor(f.latest_ndvi) }}>{num(f.latest_ndvi)}</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`ws-item-check ${checked ? "is-checked" : ""}`}
                    aria-label={checked ? `Deselect ${f.name}` : `Select ${f.name}`}
                    aria-pressed={checked}
                    onClick={() => toggleFieldCheck(f.id)}
                  >
                    {checked && <Check size={14} strokeWidth={2.5} aria-hidden />}
                  </button>
                </div>
              );
            })}
          </div>}
        </aside>

        <section className={`ws-map ${selected ? "ws-map-field-open" : ""} ${fieldPanel === "minimized" ? "ws-map-panel-minimized" : ""}`}>
          <div className="ws-map-canvas">
            <GisMap
              fields={fields.data ?? []}
              selectedId={fieldId}
              bulkSelectedIds={mapHighlightIds}
              onSelect={focusFieldOnMap}
              overlay={layers.overlay}
              zones={layers.zones}
              points={layers.points}
              notes={layers.notes}
              drawing={drawing}
              remainingHa={limits.data ? limits.data.remaining_ha : undefined}
              onDrawComplete={(g) => { setDrawing(false); setNewGeom(g); }}
              onDrawCancel={() => setDrawing(false)}
              onMapClick={(l) => { if (picking && pickCb.current) { pickCb.current(l); pickCb.current = null; setPicking(false); } }}
              fitTo={mapFitBbox}
              weatherField={selected ? { id: selected.id, name: selected.name } : null}
              fieldLabels={mapFieldLabels}
            />
            {selected && <MapLayerPicker field={selected} />}
          </div>
          {picking && <div className="gis-drawbar"><span>Click on the map to place the note</span><button onClick={() => { setPicking(false); pickCb.current = null; }}>Cancel</button></div>}
          {layers.legend && (
            <div className="gis-legend">
              <strong>{layers.legend.title}</strong>
              {layers.legend.ramp && <div className="ramp" style={{ background: layers.legend.ramp }} />}
              {layers.legend.labels && <div className="row between subtle" style={{ color: "#a9b8d0" }}><span>{layers.legend.labels[0]}</span><span>{layers.legend.labels[1]}</span></div>}
              {layers.legend.items?.map((it) => <div key={it.label} className="row" style={{ marginTop: 4 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: it.color }} />{it.label}</div>)}
            </div>
          )}
          {selected && <FieldMapLayer field={selected} />}
          {bulkSelected.length > 0 && actionBarFields.length > 0 && (
            <FieldsBulkActionBar
              fields={actionBarFields}
              seasons={seasons.data ?? []}
              onClear={clearActionBar}
              onRefresh={() => { void fields.reload(); }}
              onFieldsDeleted={handleBulkDeleted}
              onCreateVra={openVra}
            />
          )}
          {selected && fieldPanel === "open" && (
            <>
              <div className="ws-map-scrim" aria-hidden />
              <div className="ws-field-page">
                <FieldDetail
                  key={`${selected.id}-${detailStartTab ?? "default"}`}
                  field={selected}
                  seasons={seasons.data ?? []}
                  startTab={detailStartTab}
                  onClose={closeField}
                  onDeleted={() => { fields.reload(); closeField(); }}
                  onChanged={fields.reload}
                />
              </div>
            </>
          )}
        </section>
      </div>

      {newGeom && <NewFieldModal geometry={newGeom} onClose={() => setNewGeom(null)} onCreated={(f) => { setNewGeom(null); fields.reload(); toast(`Field “${f.name}” created · ${ha(f.area_ha)}`); nav(`/fields/${f.id}`); }} />}
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={(n) => { setImporting(false); fields.reload(); toast(`${n} field(s) imported`); }} />}
    </Workspace.Provider>
  );
}

function NewFieldModal({ geometry, onClose, onCreated }: { geometry: GeoJSON.Polygon; onClose: () => void; onCreated: (f: FieldT) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr("");
    try { onCreated(await api<FieldT>("/fields", { body: { name: name || "New field", geometry } })); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New field" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save field</Button></>}>
      {err && <div className="alert alert-error">{err}</div>}
      <Field label="Field name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 05kl North" onKeyDown={(e) => e.key === "Enter" && save()} /></Field>
      <p className="subtle">Area is computed on the server from the WGS84 boundary (geodesic).</p>
    </Modal>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: (n: number) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!file) return;
    setBusy(true); setErr("");
    const form = new FormData();
    form.append("file", file);
    try { onDone((await api<FieldT[]>("/fields/import", { form })).length); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Import field boundaries" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!file} loading={busy} onClick={go}>Import</Button></>}>
      {err && <div className="alert alert-error">{err}</div>}
      <p className="muted">GeoJSON (.geojson/.json) or a zipped ESRI Shapefile (.zip with .shp, .shx, .dbf and optional .prj). A <code>name</code> attribute is used as the field name.</p>
      <input type="file" accept=".geojson,.json,.zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
    </Modal>
  );
}
