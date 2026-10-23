import { FileDown, MoreVertical, Pencil, Sprout, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Field, Input, Modal, Select, Tabs, useToast } from "@/design-system/components";
import { api, download, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { FieldThumb } from "./FieldsWorkspace";
import { CompareTab } from "./tabs/CompareTab";
import { NotesTab } from "./tabs/NotesTab";
import { OperationsTab } from "./tabs/OperationsTab";
import { PrescriptionsTab } from "./tabs/PrescriptionsTab";
import { SamplingTab } from "./tabs/SamplingTab";
import { StatusTab } from "./tabs/StatusTab";
import { TimeSeriesTab } from "./tabs/TimeSeriesTab";
import { WeatherTab } from "./tabs/WeatherTab";
import { ZonesTab } from "./tabs/ZonesTab";

type Tab = "status" | "timeseries" | "compare" | "zones" | "rx" | "sampling" | "weather" | "operations" | "notes";
const TABS: { id: Tab; label: string }[] = [
  { id: "status", label: "Status" }, { id: "timeseries", label: "Time series" }, { id: "compare", label: "Compare" },
  { id: "zones", label: "Productivity" }, { id: "rx", label: "Prescriptions" }, { id: "sampling", label: "Soil sampling" },
  { id: "weather", label: "Weather" }, { id: "operations", label: "Operations" }, { id: "notes", label: "Notes" },
];

export function FieldDetail({ field, seasons, onDeleted, onChanged }: { field: FieldT; seasons: Season[]; onDeleted: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<Tab>("status");
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState<"name" | "crop" | null>(null);
  const [busy, setBusy] = useState(false);
  const { can } = useAuth();
  const toast = useToast();
  const crop = field.crops[0];

  const report = async () => {
    setBusy(true);
    try { await download(`/fields/${field.id}/report.pdf`, `${field.name}-report.pdf`); toast("Report generated (2 credits)"); }
    catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(`Delete field “${field.name}” and all its analyses? This cannot be undone.`)) return;
    try { await api(`/fields/${field.id}`, { method: "DELETE" }); toast("Field deleted"); onDeleted(); }
    catch (e) { toast(errorMessage(e), true); }
  };

  return (
    <>
      <div className="fd-head">
        <FieldThumb field={field} size={56} />
        <div className="grow">
          <h2 className="truncate">{field.name}</h2>
          <div className="row wrap" style={{ marginTop: 4 }}>
            <span className="muted num">{ha(field.area_ha)}</span>
            {crop ? <Badge tone="green"><Sprout size={12} /> {crop.crop}{crop.variety ? ` · ${crop.variety}` : ""}</Badge> : <Badge>No crop</Badge>}
          </div>
        </div>
        <div className="row" style={{ position: "relative" }}>
          {can("reports:create") && <Button size="sm" icon={<FileDown size={15} />} loading={busy} onClick={report} title="PDF report">Report</Button>}
          {can("fields:write") && <Button size="sm" variant="ghost" icon={<MoreVertical size={16} />} onClick={() => setMenu(!menu)} aria-label="Field actions" />}
          {menu && (
            <div className="card" style={{ position: "absolute", right: 0, top: 36, zIndex: 10, padding: 6, width: 190 }} onMouseLeave={() => setMenu(false)}>
              <Button variant="ghost" size="sm" className="grow" style={{ width: "100%", justifyContent: "flex-start" }} icon={<Pencil size={14} />} onClick={() => { setEditing("name"); setMenu(false); }}>Rename</Button>
              <Button variant="ghost" size="sm" style={{ width: "100%", justifyContent: "flex-start" }} icon={<Sprout size={14} />} onClick={() => { setEditing("crop"); setMenu(false); }}>Set crop for season</Button>
              <Button variant="ghost" size="sm" style={{ width: "100%", justifyContent: "flex-start", color: "var(--c-danger)" }} icon={<Trash2 size={14} />} onClick={remove}>Delete field</Button>
            </div>
          )}
        </div>
      </div>
      <div className="fd-tabs"><Tabs tabs={TABS} value={tab} onChange={setTab} /></div>
      <div className="fd-body">
        {tab === "status" && <StatusTab field={field} />}
        {tab === "timeseries" && <TimeSeriesTab field={field} />}
        {tab === "compare" && <CompareTab field={field} />}
        {tab === "zones" && <ZonesTab field={field} />}
        {tab === "rx" && <PrescriptionsTab field={field} />}
        {tab === "sampling" && <SamplingTab field={field} />}
        {tab === "weather" && <WeatherTab field={field} />}
        {tab === "operations" && <OperationsTab field={field} seasons={seasons} />}
        {tab === "notes" && <NotesTab field={field} />}
      </div>
      {editing === "name" && <RenameModal field={field} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
      {editing === "crop" && <CropModal field={field} seasons={seasons} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
    </>
  );
}

function RenameModal({ field, onClose, onSaved }: { field: FieldT; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(field.name);
  const toast = useToast();
  const save = async () => {
    try { await api(`/fields/${field.id}`, { method: "PATCH", body: { name } }); onSaved(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title="Rename field" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function CropModal({ field, seasons, onClose, onSaved }: { field: FieldT; seasons: Season[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [seasonId, setSeasonId] = useState(seasons[0]?.id ?? "");
  const [newSeason, setNewSeason] = useState(`Season '${String(new Date().getFullYear()).slice(2)}`);
  const [f, setF] = useState({ crop: field.crops[0]?.crop ?? "", variety: field.crops[0]?.variety ?? "", sowing_date: field.crops[0]?.sowing_date ?? "" });
  const save = async () => {
    try {
      let sid = seasonId;
      if (!sid) {
        const y = new Date().getFullYear();
        sid = (await api<Season>("/seasons", { body: { name: newSeason, start_date: `${y - 1}-09-01`, end_date: `${y}-08-31` } })).id;
      }
      await api(`/fields/${field.id}/crops`, { method: "PUT", body: { season_id: sid, crop: f.crop, variety: f.variety, sowing_date: f.sowing_date || null } });
      onSaved();
    } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title="Crop for season" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.crop} onClick={save}>Save</Button></>}>
      {seasons.length ? (
        <Field label="Season"><Select value={seasonId} onChange={(e) => setSeasonId(e.target.value)} options={seasons.map((s) => ({ value: s.id, label: s.name }))} /></Field>
      ) : (
        <Field label="New season" hint="Your first season (Sep 1 – Aug 31)"><Input value={newSeason} onChange={(e) => setNewSeason(e.target.value)} /></Field>
      )}
      <div className="grid grid-2">
        <Field label="Crop"><Input value={f.crop} onChange={(e) => setF({ ...f, crop: e.target.value })} placeholder="Corn, grain" list="crops" /></Field>
        <Field label="Variety / hybrid"><Input value={f.variety} onChange={(e) => setF({ ...f, variety: e.target.value })} /></Field>
      </div>
      <Field label="Sowing date"><Input type="date" value={f.sowing_date} onChange={(e) => setF({ ...f, sowing_date: e.target.value })} /></Field>
      <datalist id="crops">{["Corn, grain", "Wheat, winter", "Wheat, spring", "Sunflower", "Soybean", "Rapeseed, winter", "Barley, spring", "Sugar beet", "Potato", "Cotton", "Rice"].map((c) => <option key={c} value={c} />)}</datalist>
    </Modal>
  );
}
