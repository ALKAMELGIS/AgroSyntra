import { Combine, Download, FolderInput, Grid3x3, MoreVertical, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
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

  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) { setMenu(false); setExportOpen(false); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  // phones pick fields in the full-screen list: the chip then sits at the top of that list, where the ticks are
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const find = () => {
      const body = mq.matches ? document.querySelector<HTMLElement>(".wx-explorer:not(.is-collapsed) .wx-explorer-body") : null;
      if (!body) { setListHost(null); return; }
      let host = body.querySelector<HTMLElement>(":scope > .ws-sel-host");
      if (!host) { host = document.createElement("div"); host.className = "ws-sel-host"; body.prepend(host); }
      setListHost(host);
    };
    find();
    const mo = new MutationObserver(find);
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
    mq.addEventListener("change", find);
    return () => { mo.disconnect(); mq.removeEventListener("change", find); document.querySelectorAll(".ws-sel-host").forEach((h) => h.remove()); };
  }, []);
  const item = (icon: ReactNode, label: string, run: () => void, danger = false) => (
    <button type="button" role="menuitem" className={danger ? "is-danger" : undefined} onClick={() => { setMenu(false); run(); }}>{icon}<span>{label}</span></button>
  );

  // the selection on the map: a small chip next to the layer pill — ✕ · count · area · ⋮ (every action is in the menu)
  const bar = (
    <div className={`fmc-chip ws-sel${listHost ? " ws-sel--list" : ""}`} ref={menuRef} role="toolbar" aria-label="Selected fields">
      <button type="button" className="ws-sel-x" onClick={onClear} aria-label="Clear selection" title="Clear selection"><X size={14} strokeWidth={2} /></button>
      <span className="ws-sel-sum num" aria-live="polite"><b>{fields.length}</b> · {ha(totalHa)}</span>
      <button type="button" className="ws-sel-more" aria-haspopup="menu" aria-expanded={menu} aria-label="Actions for the selected fields" title="Actions" onClick={() => setMenu((m) => !m)}><MoreVertical size={15} /></button>
      {menu && (
        <div className="ws-sel-menu" role="menu">
          {can("fields:write") && item(<FolderInput size={15} />, "Assign farm, group, season…", () => setMoveOpen(true))}
          {can("fields:write") && fields.length >= 2 && item(<Combine size={15} />, "Merge fields", () => setMergeOpen(true))}
          <button type="button" role="menuitem" aria-expanded={exportOpen} onClick={() => setExportOpen((o) => !o)}><Download size={15} /><span>Export</span></button>
          {exportOpen && <div className="ws-sel-sub"><FieldExportLayersMenu fields={fields} onDone={() => { setExportOpen(false); setMenu(false); }} /></div>}
          {can("analysis:run") && fields.length === 1 && item(<Grid3x3 size={15} />, "Create VRA map", vra)}
          {can("fields:write") && <><span className="ws-sel-sep" />{item(<Trash2 size={15} />, `Delete ${fields.length > 1 ? `${fields.length} fields` : "field"}`, () => setConfirmDelete(true), true)}</>}
        </div>
      )}
    </div>
  );

  return (
    <>
      {listHost ? createPortal(bar, listHost) : bar}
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
