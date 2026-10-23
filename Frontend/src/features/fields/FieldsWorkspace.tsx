import { ChevronLeft, PenLine, Plus, Search, Upload } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Empty, Field, Input, Modal, Spinner, useToast } from "@/design-system/components";
import { GisMap } from "@/gis/GisMap";
import { api, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha, ndviColor, num, thumbPath } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { FieldDetail } from "./FieldDetail";
import { emptyLayers, Workspace, type MapLayers } from "./workspace";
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

  const seasons = useApi<Season[]>("/seasons");
  const fields = useApi<FieldT[]>(`/fields${seasonId ? `?season_id=${seasonId}` : ""}`);
  const list = useMemo(() => {
    const items = (fields.data ?? []).filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
    return items.sort((a, b) => sort === "area" ? b.area_ha - a.area_ha : sort === "ndvi" ? (b.latest_ndvi ?? -1) - (a.latest_ndvi ?? -1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [fields.data, q, sort]);
  const selected = fields.data?.find((f) => f.id === fieldId) ?? null;
  const total = (fields.data ?? []).reduce((s, f) => s + f.area_ha, 0);
  const season = seasons.data?.find((s) => s.id === seasonId);

  const setLayers = useCallback((patch: Partial<MapLayers>) => setLayersState((l) => ({ ...l, ...patch })), []);
  const ctx = useMemo(() => ({
    layers, setLayers, refreshFields: fields.reload,
    pickPoint: (cb: (l: [number, number]) => void) => { pickCb.current = cb; setPicking(true); },
  }), [layers, setLayers, fields.reload]);

  const select = (id: string) => { setLayersState(emptyLayers); nav(`/fields/${id}`); };

  return (
    <Workspace.Provider value={ctx}>
      <div className={`ws ${selected ? "ws-has-detail" : ""}`}>
        <aside className="ws-list">
          <header className="ws-list-head">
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
            <div className="ws-search">
              <Search size={15} />
              <input placeholder="Search field" value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
                <option value="name">Name</option><option value="area">Area</option><option value="ndvi">NDVI</option>
              </select>
            </div>
          </header>
          <div className="ws-items">
            {fields.loading && !fields.data && <Spinner />}
            {fields.data && !list.length && (
              <Empty icon={<PenLine size={28} />} title={fields.data.length ? "No matches" : "No fields yet"}
                text={fields.data.length ? "Try a different search." : "Draw a field boundary on the map or import GeoJSON / Shapefile."}
                action={can("fields:write") && !fields.data.length ? <Button variant="primary" onClick={() => setDrawing(true)}>Draw first field</Button> : undefined} />
            )}
            {list.map((f) => (
              <button key={f.id} className={`ws-item ${f.id === fieldId ? "active" : ""}`} onClick={() => select(f.id)}>
                <FieldThumb field={f} />
                <span className="grow" style={{ textAlign: "left" }}>
                  <span className="ws-item-name truncate">{f.name}</span>
                  <span className="subtle num">{ha(f.area_ha)}{f.crops[0] ? ` · ${f.crops[0].crop}` : ""}</span>
                </span>
                {f.latest_ndvi != null && <span className="ndvi-pill num" style={{ background: ndviColor(f.latest_ndvi) }}>{num(f.latest_ndvi)}</span>}
              </button>
            ))}
          </div>
        </aside>

        <section className="ws-map">
          <GisMap
            fields={fields.data ?? []}
            selectedId={fieldId}
            onSelect={select}
            overlay={layers.overlay}
            zones={layers.zones}
            points={layers.points}
            notes={layers.notes}
            drawing={drawing}
            onDrawComplete={(g) => { setDrawing(false); setNewGeom(g); }}
            onDrawCancel={() => setDrawing(false)}
            onMapClick={(l) => { if (picking && pickCb.current) { pickCb.current(l); pickCb.current = null; setPicking(false); } }}
            fitTo={selected ? selected.bbox : null}
          />
          {picking && <div className="gis-drawbar"><span>Click on the map to place the note</span><button onClick={() => { setPicking(false); pickCb.current = null; }}>Cancel</button></div>}
          {layers.legend && (
            <div className="gis-legend">
              <strong>{layers.legend.title}</strong>
              {layers.legend.ramp && <div className="ramp" style={{ background: layers.legend.ramp }} />}
              {layers.legend.labels && <div className="row between subtle" style={{ color: "#a9b8d0" }}><span>{layers.legend.labels[0]}</span><span>{layers.legend.labels[1]}</span></div>}
              {layers.legend.items?.map((it) => <div key={it.label} className="row" style={{ marginTop: 4 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: it.color }} />{it.label}</div>)}
            </div>
          )}
        </section>

        {selected && (
          <aside className="ws-detail">
            <button className="ws-back" onClick={() => { setLayersState(emptyLayers); nav("/fields"); }}><ChevronLeft size={16} /> Fields</button>
            <FieldDetail key={selected.id} field={selected} seasons={seasons.data ?? []} onDeleted={() => { fields.reload(); nav("/fields"); }} onChanged={fields.reload} />
          </aside>
        )}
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
