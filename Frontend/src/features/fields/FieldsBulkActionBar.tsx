import { ChevronsUpDown, Combine, Download, FolderInput, Grid3x3, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Field, Input, Modal, Select, useToast } from "@/design-system/components";
import { api, type Farm, type FieldGroup, type FieldStatus, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { FieldExportLayersMenu } from "./FieldExportLayersMenu";
import { ConfirmDialog, STATUS_LABEL } from "./FieldModals";

type Props = {
  fields: FieldT[];
  seasons: Season[];
  farms: Farm[];
  groups: FieldGroup[];
  onMerged: (f: FieldT) => void;
  onClear: () => void;
  onRefresh: () => void;
  /** After delete: refresh list + clear route if needed — must not refit/zoom the map. */
  onFieldsDeleted: (deletedIds: string[]) => void;
  onCreateVra: (fieldId: string) => void;
};

export function FieldsBulkActionBar({ fields, seasons, farms, groups, onClear, onRefresh, onFieldsDeleted, onCreateVra, onMerged }: Props) {
  const { can } = useAuth();
  const toast = useToast();
  const [exportOpen, setExportOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const totalHa = fields.reduce((s, f) => s + f.area_ha, 0);

  useEffect(() => {
    if (!exportOpen) return;
    const close = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [exportOpen]);

  const del = async () => {
    const deletedIds = fields.map((f) => f.id);
    await Promise.all(deletedIds.map((id) => api(`/fields/${id}`, { method: "DELETE" })));
    toast(`${deletedIds.length} field(s) deleted`);
    onClear();
    onFieldsDeleted(deletedIds);
  };

  const vra = () => {
    if (fields.length !== 1) {
      toast("Select exactly one field to create a VRA map", true);
      return;
    }
    onCreateVra(fields[0].id);
  };

  // phone: the field list covers the map, so the bar leaves the map and sits over everything at the bottom
  const [phone, setPhone] = useState(() => window.matchMedia("(max-width: 860px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const bar = (
      <div className={`ws-bulk-bar fd-chart-toolbar${phone ? " ws-bulk-bar--phone" : ""}`} role="toolbar" aria-label="Selected fields">
        <button type="button" className="ws-bulk-icon fd-chart-period" onClick={onClear} aria-label="Clear selection">
          <X size={14} strokeWidth={2} />
        </button>
        <div className="ws-bulk-summary fd-chart-period fd-chart-period-active" aria-live="polite">
          <span className="ws-bulk-title">Selected</span>
          <span className="ws-bulk-ha num">{ha(totalHa)}</span>
        </div>
        {can("fields:write") && (
          <>
            <button type="button" className="ws-bulk-action fd-chart-period" onClick={() => setMoveOpen(true)}>
              <FolderInput size={14} strokeWidth={2} />
              <span>Assign</span>
            </button>
            {fields.length >= 2 && (
              <button type="button" className="ws-bulk-action fd-chart-period" onClick={() => setMergeOpen(true)}>
                <Combine size={14} strokeWidth={2} />
                <span>Merge</span>
              </button>
            )}
            <button type="button" className="ws-bulk-action fd-chart-period ws-bulk-danger" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={14} strokeWidth={2} />
              <span>Delete</span>
            </button>
          </>
        )}
        <div className="ws-bulk-export" ref={exportRef}>
          {exportOpen && (
            <FieldExportLayersMenu fields={fields} onDone={() => setExportOpen(false)} />
          )}
          <button
            type="button"
            className={`ws-bulk-action fd-chart-period ws-bulk-export-btn ${exportOpen ? "fd-chart-period-active is-open" : ""}`}
            aria-expanded={exportOpen}
            onClick={() => setExportOpen((o) => !o)}
          >
            <Download size={14} strokeWidth={2} />
            <span>Export data</span>
            <ChevronsUpDown size={12} className="ws-bulk-chev" aria-hidden />
          </button>
        </div>
        {can("analysis:run") && (
          <button type="button" className="ws-bulk-action fd-chart-period ws-bulk-vra" onClick={vra}>
            <Grid3x3 size={14} strokeWidth={2} />
            <span>Create VRA map</span>
          </button>
        )}
      </div>
  );

  return (
    <>
      {phone ? createPortal(bar, document.body) : bar}
      {moveOpen && (
        <AssignFieldsModal
          fields={fields}
          seasons={seasons}
          farms={farms}
          groups={groups}
          onClose={() => setMoveOpen(false)}
          onDone={() => { setMoveOpen(false); onRefresh(); toast("Fields updated"); }}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog title={`Delete ${fields.length} field(s)?`} onClose={() => setConfirmDelete(false)} onConfirm={del}>
          <p>{fields.map((f) => f.name).join(", ")} ({ha(totalHa)}) and every analysis, zone map, prescription and note on them will be deleted. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {mergeOpen && <MergeModal fields={fields} onClose={() => setMergeOpen(false)} onMerged={(f) => { setMergeOpen(false); toast(`Merged into “${f.name}” · ${ha(f.area_ha)}`); onMerged(f); }} />}
    </>
  );
}

function MergeModal({ fields, onClose, onMerged }: { fields: FieldT[]; onClose: () => void; onMerged: (f: FieldT) => void }) {
  const toast = useToast();
  const [name, setName] = useState(fields[0].name);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { onMerged(await api<FieldT>("/fields/merge", { body: { field_ids: fields.map((f) => f.id), name: name.trim() } })); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Merge ${fields.length} fields`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={go}>Merge</Button></>}>
      <p className="muted">The boundaries are combined into <b>{fields[0].name}</b>, which keeps its history. The other fields ({fields.slice(1).map((f) => f.name).join(", ")}) and their analyses are deleted. Satellite statistics are recomputed for the new boundary.</p>
      <Field label="Name of the merged field"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>
  );
}

function AssignFieldsModal({ fields, seasons, farms, groups, onClose, onDone }: {
  fields: FieldT[]; seasons: Season[]; farms: Farm[]; groups: FieldGroup[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const KEEP = "__keep";
  const [farmId, setFarmId] = useState(KEEP);
  const [groupId, setGroupId] = useState(KEEP);
  const [status, setStatus] = useState(KEEP);
  const [seasonId, setSeasonId] = useState("");
  const [crop, setCrop] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const patch: Record<string, unknown> = {};
      if (farmId !== KEEP) patch.farm_id = farmId || null;
      if (groupId !== KEEP) patch.group_id = groupId || null;
      if (status !== KEEP) patch.status = status;
      await Promise.all(fields.map(async (f) => {
        if (Object.keys(patch).length) await api(`/fields/${f.id}`, { method: "PATCH", body: patch });
        if (seasonId) {
          await api(`/fields/${f.id}/crops`, { method: "PUT", body: {
            season_id: seasonId, crop: crop.trim() || f.crops[0]?.crop || "Unassigned", variety: f.crops[0]?.variety ?? "", sowing_date: f.crops[0]?.sowing_date ?? null,
          } });
        }
      }));
      onDone();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  };
  const keep = { value: KEEP, label: "Keep as is" };
  return (
    <Modal title={`Assign ${fields.length} field(s)`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Apply</Button></>}>
      <div className="grid grid-3">
        <Field label="Farm"><Select value={farmId} onChange={(e) => setFarmId(e.target.value)} options={[keep, { value: "", label: "No farm" }, ...farms.map((f) => ({ value: f.id, label: f.name }))]} /></Field>
        <Field label="Group"><Select value={groupId} onChange={(e) => setGroupId(e.target.value)} options={[keep, { value: "", label: "No group" }, ...groups.map((g) => ({ value: g.id, label: g.name }))]} /></Field>
        <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={[keep, ...(Object.keys(STATUS_LABEL) as FieldStatus[]).map((k) => ({ value: k, label: STATUS_LABEL[k] }))]} /></Field>
      </div>
      <div className="grid grid-2">
        <Field label="Season"><Select value={seasonId} onChange={(e) => setSeasonId(e.target.value)} options={[{ value: "", label: "Keep as is" }, ...seasons.map((s) => ({ value: s.id, label: s.name }))]} /></Field>
        <Field label="Crop for that season"><input className="input" value={crop} disabled={!seasonId} onChange={(e) => setCrop(e.target.value)} placeholder="Keep existing if empty" /></Field>
      </div>
    </Modal>
  );
}
