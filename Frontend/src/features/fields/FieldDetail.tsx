import { FileDown, Map, MoreVertical, Pencil, Sprout, Trash2, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, Input, Modal, Select, Tabs, useToast } from "@/design-system/components";
import { api, download, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { CompareTab } from "./tabs/CompareTab";
import { NotesTab } from "./tabs/NotesTab";
import { OperationsTab } from "./tabs/OperationsTab";
import { PrescriptionsTab } from "./tabs/PrescriptionsTab";
import { SamplingTab } from "./tabs/SamplingTab";
import { StatusTab } from "./tabs/StatusTab";
import { TimeSeriesTab } from "./tabs/TimeSeriesTab";
import { WeatherTab } from "./tabs/WeatherTab";
import { ZonesTab } from "./tabs/ZonesTab";
import { useWorkspace } from "./workspace";

export type FieldDetailTab = "status" | "report" | "rx" | "data" | "yield" | "zones" | "sampling" | "weather" | "operations" | "notes";

const REF_TABS: { id: FieldDetailTab; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "rx", label: "Prescription map" },
  { id: "sampling", label: "Soil sampling map" },
  { id: "data", label: "Data" },
  { id: "yield", label: "Yield Analysis" },
];

function normalizeStartTab(t?: FieldDetailTab | "timeseries" | "compare" | "zones"): FieldDetailTab {
  if (t === "timeseries") return "data";
  if (t === "compare") return "yield";
  if (t === "zones") return "zones";
  return t ?? "status";
}

export function FieldDetail({
  field,
  seasons,
  startTab,
  onClose,
  onDeleted,
  onChanged,
}: {
  field: FieldT;
  seasons: Season[];
  startTab?: FieldDetailTab | "timeseries" | "compare" | "zones";
  onClose: () => void;
  onDeleted: () => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<FieldDetailTab>(normalizeStartTab(startTab));
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState<"name" | "crop" | null>(null);
  const [busy, setBusy] = useState(false);
  const { can } = useAuth();
  const toast = useToast();
  const { setFieldPanel } = useWorkspace();
  const crop = field.crops[0];
  useEffect(() => {
    if (startTab) setTab(normalizeStartTab(startTab));
  }, [field.id, startTab]);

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
      <div className="fd-scroll">
        <header className="fd-ref-head">
          <div className="fd-ref-title-row">
            <div className="grow" style={{ minWidth: 0 }}>
              <h1 className="fd-ref-title truncate">{field.name}</h1>
              <p className="fd-ref-sub num">
                {ha(field.area_ha)} ha.{crop ? ` ${crop.crop}${crop.variety ? ` · ${crop.variety}` : ""}.` : " No crop."}
              </p>
            </div>
            <div className="fd-ref-head-actions">
              {can("reports:create") && (
                <button type="button" className="fd-ref-icon-btn" title="Field report (PDF)" disabled={busy} onClick={() => void report()}>
                  <FileDown size={18} />
                </button>
              )}
              <button type="button" className="fd-ref-icon-btn" title="Show on map" onClick={() => setFieldPanel("minimized")}><Map size={18} /></button>
              {can("fields:write") && (
                <div style={{ position: "relative" }}>
                  <button type="button" className="fd-ref-icon-btn" aria-label="More actions" onClick={() => setMenu(!menu)}><MoreVertical size={18} /></button>
                  {menu && (
                    <div className="fd-ref-menu card" onMouseLeave={() => setMenu(false)}>
                      <button type="button" onClick={() => { setEditing("name"); setMenu(false); }}><Pencil size={14} /> Rename</button>
                      <button type="button" onClick={() => { setEditing("crop"); setMenu(false); }}><Sprout size={14} /> Set crop</button>
                      <button type="button" className="danger" onClick={remove}><Trash2 size={14} /> Delete</button>
                    </div>
                  )}
                </div>
              )}
              <button type="button" className="fd-ref-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
            </div>
          </div>
          <div className="fd-quick fd-quick-ref">
            <button type="button" className="fd-quick-chip" onClick={() => setTab("data")}><Upload size={14} /> Upload data</button>
          </div>
        </header>

        <div className="fd-tabs fd-tabs-ref">
          <Tabs
            tabs={tab === "zones" || tab === "weather" || tab === "operations" || tab === "notes" || tab === "report"
              ? [...REF_TABS, { id: tab, label: tab === "zones" ? "Productivity" : tab === "report" ? "Field report" : tab }]
              : REF_TABS}
            value={tab}
            onChange={setTab}
          />
        </div>
        <div className="fd-body fd-body-ref">
          {tab === "status" && (
            <StatusTab
              field={field}
              onAddCrop={() => setEditing("crop")}
              onAddPlanting={() => setEditing("crop")}
            />
          )}
          {tab === "report" && (
            <div className="card-flat col gap-3">
              <h3>Field report</h3>
              <p className="subtle">PDF summary with latest indices, zones and recommendations for this field.</p>
              {can("reports:create") ? (
                <Button variant="primary" icon={<FileDown size={15} />} loading={busy} onClick={report}>Download report (2 credits)</Button>
              ) : (
                <p className="subtle">Your role cannot generate reports.</p>
              )}
            </div>
          )}
          {tab === "data" && <TimeSeriesTab field={field} />}
          {tab === "yield" && <CompareTab field={field} />}
          {tab === "zones" && <ZonesTab field={field} />}
          {tab === "rx" && <PrescriptionsTab field={field} />}
          {tab === "sampling" && <SamplingTab field={field} />}
          {tab === "weather" && <WeatherTab field={field} />}
          {tab === "operations" && <OperationsTab field={field} seasons={seasons} />}
          {tab === "notes" && <NotesTab field={field} />}
        </div>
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
