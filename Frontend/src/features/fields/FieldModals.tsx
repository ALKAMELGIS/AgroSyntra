import { AlertTriangle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Field, Input, Modal, Select, useToast } from "@/design-system/components";
import { api, type Farm, type FieldGroup, type FieldStatus, type FieldT, type Season } from "@/lib/api";
import { ha } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { CropSelect } from "./crops";

export const CROPS = ["Wheat, winter", "Wheat, spring", "Barley", "Corn, grain", "Corn, silage", "Sorghum", "Rice", "Soybean", "Sunflower",
  "Rapeseed, winter", "Cotton", "Potato", "Sugar beet", "Alfalfa", "Rhodes grass", "Date palm", "Tomato", "Onion", "Fallow"];
export const IRRIGATION = [
  { value: "", label: "Not set" }, { value: "rainfed", label: "Rainfed" }, { value: "pivot", label: "Centre pivot" },
  { value: "drip", label: "Drip" }, { value: "sprinkler", label: "Sprinkler" }, { value: "flood", label: "Flood / furrow" },
  { value: "subsurface", label: "Subsurface drip" },
];
export const SOILS = ["", "Sand", "Loamy sand", "Sandy loam", "Loam", "Silt loam", "Silt", "Sandy clay loam", "Clay loam", "Silty clay loam",
  "Sandy clay", "Silty clay", "Clay"];
export const STATUS_LABEL: Record<FieldStatus, string> = { active: "Active", fallow: "Fallow", archived: "Archived" };

/** Styled replacement for window.confirm — says exactly what will happen. */
export function ConfirmDialog({ title, children, confirmLabel = "Delete", danger = true, onConfirm, onClose }: {
  title: string; children: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const go = async () => {
    setBusy(true);
    try { await onConfirm(); onClose(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={danger ? "danger" : "primary"} loading={busy} onClick={go}>{confirmLabel}</Button></>}>
      <div className="confirm-body">
        {danger && <span className="confirm-icon"><AlertTriangle size={18} /></span>}
        <div className="col">{children}</div>
      </div>
    </Modal>
  );
}

export function FarmModal({ farm, onClose, onSaved, onDelete }: { farm?: Farm | null; onClose: () => void; onSaved: (f: Farm) => void; onDelete?: () => void }) {
  const [name, setName] = useState(farm?.name ?? "");
  const [description, setDescription] = useState(farm?.description ?? "");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await api<Farm>(farm ? `/farms/${farm.id}` : "/farms", { method: farm ? "PATCH" : "POST", body: { name: name.trim(), description } }));
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={farm ? "Edit farm" : "New farm"} onClose={onClose}
      footer={<>{onDelete && <Button variant="ghost" className="btn-danger-text" onClick={onDelete}>Delete farm</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>{farm ? "Save" : "Create farm"}</Button></>}>
      <Field label="Farm name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Al Ain North" onKeyDown={(e) => e.key === "Enter" && name.trim() && save()} /></Field>
      <Field label="Description (optional)"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
    </Modal>
  );
}

export function NewFieldModal({ geometry, farms, defaultFarmId, onClose, onCreated }: {
  geometry: GeoJSON.Polygon; farms: Farm[]; defaultFarmId?: string; onClose: () => void; onCreated: (f: FieldT) => void;
}) {
  const [name, setName] = useState("");
  const [farmId, setFarmId] = useState(defaultFarmId ?? "");
  const [irrigation, setIrrigation] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr("");
    try { onCreated(await api<FieldT>("/fields", { body: { name: name.trim() || "New field", geometry, farm_id: farmId || null, irrigation } })); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New field" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save field</Button></>}>
      {err && <div className="alert alert-error">{err}</div>}
      <Field label="Field name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pivot 7" onKeyDown={(e) => e.key === "Enter" && save()} /></Field>
      <div className="grid grid-2">
        <Field label="Farm"><Select value={farmId} onChange={(e) => setFarmId(e.target.value)} options={[{ value: "", label: "No farm" }, ...farms.map((f) => ({ value: f.id, label: f.name }))]} /></Field>
        <Field label="Irrigation"><Select value={irrigation} onChange={(e) => setIrrigation(e.target.value)} options={IRRIGATION} /></Field>
      </div>
      <p className="subtle">The area is computed on the server from the WGS84 boundary (geodesic).</p>
    </Modal>
  );
}

export function ImportModal({ farms, defaultFarmId, onClose, onDone }: { farms: Farm[]; defaultFarmId?: string; onClose: () => void; onDone: (n: number) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [farmId, setFarmId] = useState(defaultFarmId ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!file) return;
    setBusy(true); setErr("");
    const form = new FormData();
    form.append("file", file);
    try { onDone((await api<FieldT[]>(`/fields/import${farmId ? `?farm_id=${farmId}` : ""}`, { form })).length); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Import field boundaries" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!file} loading={busy} onClick={go}>Import</Button></>}>
      {err && <div className="alert alert-error">{err}</div>}
      <p className="muted">GeoJSON (.geojson/.json) or a zipped ESRI Shapefile (.zip with .shp, .shx, .dbf and .prj — any projection is converted to WGS84). A <code>name</code> attribute becomes the field name.</p>
      <label className={`dropzone ${file ? "has-file" : ""}`}>
        <input type="file" accept=".geojson,.json,.zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <span>{file ? file.name : "Choose a file or drop it here"}</span>
      </label>
      <Field label="Add to farm"><Select value={farmId} onChange={(e) => setFarmId(e.target.value)} options={[{ value: "", label: "No farm" }, ...farms.map((f) => ({ value: f.id, label: f.name }))]} /></Field>
    </Modal>
  );
}

export function FieldAttributesModal({ field, farms, groups, onClose, onSaved, onGroupsChanged }: {
  field: FieldT; farms: Farm[]; groups: FieldGroup[]; onClose: () => void; onSaved: (f: FieldT) => void; onGroupsChanged: () => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    name: field.name, farm_id: field.farm_id ?? "", group_id: field.group_id ?? "", status: field.status,
    irrigation: field.irrigation, soil_type: field.soil_type, notes: field.notes,
  });
  const [newGroup, setNewGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      let group_id = f.group_id || null;
      if (newGroup.trim()) {
        group_id = (await api<FieldGroup>("/field-groups", { body: { name: newGroup.trim() } })).id;
        onGroupsChanged();
      }
      onSaved(await api<FieldT>(`/fields/${field.id}`, { method: "PATCH", body: { ...f, name: f.name.trim(), farm_id: f.farm_id || null, group_id } }));
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Field details" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!f.name.trim()} onClick={save}>Save</Button></>}>
      <Field label="Name"><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid grid-2">
        <Field label="Farm"><Select value={f.farm_id} onChange={(e) => setF({ ...f, farm_id: e.target.value })} options={[{ value: "", label: "No farm" }, ...farms.map((x) => ({ value: x.id, label: x.name }))]} /></Field>
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as FieldStatus })} options={(Object.keys(STATUS_LABEL) as FieldStatus[]).map((k) => ({ value: k, label: STATUS_LABEL[k] }))} /></Field>
        <Field label="Irrigation"><Select value={f.irrigation} onChange={(e) => setF({ ...f, irrigation: e.target.value })} options={IRRIGATION} /></Field>
        <Field label="Soil texture"><Select value={f.soil_type} onChange={(e) => setF({ ...f, soil_type: e.target.value })} options={SOILS.map((s) => ({ value: s, label: s || "Not set" }))} /></Field>
      </div>
      <div className="grid grid-2">
        <Field label="Group"><Select value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })} options={[{ value: "", label: "No group" }, ...groups.map((g) => ({ value: g.id, label: g.name }))]} /></Field>
        <Field label="…or new group"><Input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="e.g. Pivots" /></Field>
      </div>
      <Field label="Notes"><textarea className="textarea" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <p className="subtle">Area {ha(field.area_ha)} — change it by editing the boundary on the map.</p>
    </Modal>
  );
}

export function CropModal({ field, seasons, onClose, onSaved }: { field: FieldT; seasons: Season[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const current = field.crops[0];
  const [seasonId, setSeasonId] = useState(current?.season_id ?? seasons[0]?.id ?? "");
  const y = new Date().getFullYear();
  const [season, setSeason] = useState({ name: `Season ${y - 1}/${String(y).slice(2)}`, start_date: `${y - 1}-09-01`, end_date: `${y}-08-31` });
  const existing = field.crops.find((c) => c.season_id === seasonId);
  const [f, setF] = useState({
    crop: existing?.crop ?? current?.crop ?? "", variety: existing?.variety ?? "", sowing_date: existing?.sowing_date ?? "",
    harvest_date: existing?.harvest_date ?? "", expected_yield_t_ha: existing?.expected_yield_t_ha?.toString() ?? "",
    actual_yield_t_ha: existing?.actual_yield_t_ha?.toString() ?? "",
  });
  const [busy, setBusy] = useState(false);
  const pickSeason = (id: string) => {
    setSeasonId(id);
    const c = field.crops.find((x) => x.season_id === id);
    setF({ crop: c?.crop ?? "", variety: c?.variety ?? "", sowing_date: c?.sowing_date ?? "", harvest_date: c?.harvest_date ?? "",
      expected_yield_t_ha: c?.expected_yield_t_ha?.toString() ?? "", actual_yield_t_ha: c?.actual_yield_t_ha?.toString() ?? "" });
  };
  const save = async () => {
    setBusy(true);
    try {
      let sid = seasonId;
      if (!sid) sid = (await api<Season>("/seasons", { body: season })).id;
      const n = (v: string) => (v.trim() === "" ? null : Number(v));
      await api(`/fields/${field.id}/crops`, { method: "PUT", body: {
        season_id: sid, crop: f.crop.trim(), variety: f.variety, sowing_date: f.sowing_date || null, harvest_date: f.harvest_date || null,
        expected_yield_t_ha: n(f.expected_yield_t_ha), actual_yield_t_ha: n(f.actual_yield_t_ha),
      } });
      onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Crop & season" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!f.crop.trim()} onClick={save}>Save</Button></>}>
      {seasons.length ? (
        <Field label="Season"><Select value={seasonId} onChange={(e) => pickSeason(e.target.value)} options={seasons.map((s) => ({ value: s.id, label: s.name }))} /></Field>
      ) : (
        <div className="grid grid-3">
          <Field label="New season"><Input value={season.name} onChange={(e) => setSeason({ ...season, name: e.target.value })} /></Field>
          <Field label="Starts"><Input type="date" value={season.start_date} onChange={(e) => setSeason({ ...season, start_date: e.target.value })} /></Field>
          <Field label="Ends"><Input type="date" value={season.end_date} onChange={(e) => setSeason({ ...season, end_date: e.target.value })} /></Field>
        </div>
      )}
      <div className="grid grid-2">
        <Field label="Crop"><CropSelect value={f.crop} onChange={(v) => setF({ ...f, crop: v })} extra={CROPS} /></Field>
        <Field label="Variety / hybrid"><Input value={f.variety} onChange={(e) => setF({ ...f, variety: e.target.value })} /></Field>
        <Field label="Sowing / planting date"><Input type="date" value={f.sowing_date} onChange={(e) => setF({ ...f, sowing_date: e.target.value })} /></Field>
        <Field label="Harvest date (expected or actual)"><Input type="date" value={f.harvest_date} onChange={(e) => setF({ ...f, harvest_date: e.target.value })} /></Field>
        <Field label="Expected yield (t/ha)"><Input type="number" min={0} step="0.1" value={f.expected_yield_t_ha} onChange={(e) => setF({ ...f, expected_yield_t_ha: e.target.value })} /></Field>
        <Field label="Measured yield (t/ha)" hint="From a scale or yield monitor"><Input type="number" min={0} step="0.1" value={f.actual_yield_t_ha} onChange={(e) => setF({ ...f, actual_yield_t_ha: e.target.value })} /></Field>
      </div>
      <p className="subtle">Sowing and harvest dates also tell productivity analysis which months to read for this field.</p>
    </Modal>
  );
}
