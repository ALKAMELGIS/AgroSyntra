import { ChevronsUpDown, Download, FolderInput, Grid3x3, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Field, Modal, Select, useToast } from "@/design-system/components";
import { api, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { FieldExportLayersMenu } from "./FieldExportLayersMenu";

type Props = {
  fields: FieldT[];
  seasons: Season[];
  onClear: () => void;
  onRefresh: () => void;
  /** After delete: refresh list + clear route if needed — must not refit/zoom the map. */
  onFieldsDeleted: (deletedIds: string[]) => void;
  onCreateVra: (fieldId: string) => void;
};

export function FieldsBulkActionBar({ fields, seasons, onClear, onRefresh, onFieldsDeleted, onCreateVra }: Props) {
  const { can } = useAuth();
  const toast = useToast();
  const [exportOpen, setExportOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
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
    if (!can("fields:write")) return;
    if (!confirm(`Delete ${fields.length} field(s) and all related analyses? This cannot be undone.`)) return;
    const deletedIds = fields.map((f) => f.id);
    try {
      await Promise.all(deletedIds.map((id) => api(`/fields/${id}`, { method: "DELETE" })));
      toast(`${deletedIds.length} field(s) deleted`);
      onClear();
      onFieldsDeleted(deletedIds);
    } catch (e) {
      toast(errorMessage(e), true);
    }
  };

  const vra = () => {
    if (fields.length !== 1) {
      toast("Select exactly one field to create a VRA map", true);
      return;
    }
    onCreateVra(fields[0].id);
  };

  return (
    <>
      <div className="ws-bulk-bar fd-chart-toolbar" role="toolbar" aria-label="Selected fields">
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
              <span>Move</span>
            </button>
            <button type="button" className="ws-bulk-action fd-chart-period ws-bulk-danger" onClick={del}>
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
      {moveOpen && (
        <MoveFieldsModal
          fields={fields}
          seasons={seasons}
          onClose={() => setMoveOpen(false)}
          onDone={() => { setMoveOpen(false); onRefresh(); toast("Fields updated"); }}
        />
      )}
    </>
  );
}

function MoveFieldsModal({
  fields,
  seasons,
  onClose,
  onDone,
}: {
  fields: FieldT[];
  seasons: Season[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [seasonId, setSeasonId] = useState(seasons[0]?.id ?? "");
  const [crop, setCrop] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!seasonId) {
      toast("Choose a season", true);
      return;
    }
    setBusy(true);
    try {
      await Promise.all(
        fields.map((f) =>
          api(`/fields/${f.id}/crops`, {
            method: "PUT",
            body: {
              season_id: seasonId,
              crop: crop.trim() || f.crops[0]?.crop || "Unassigned",
              variety: f.crops[0]?.variety ?? "",
              sowing_date: f.crops[0]?.sowing_date ?? null,
            },
          }),
        ),
      );
      onDone();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Move ${fields.length} field(s)`}
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Move</Button></>}
    >
      <p className="subtle">Assign the selected fields to a season (crop assignment).</p>
      <Field label="Season">
        <Select
          value={seasonId}
          onChange={(e) => setSeasonId(e.target.value)}
          options={seasons.length ? seasons.map((s) => ({ value: s.id, label: s.name })) : [{ value: "", label: "No seasons" }]}
        />
      </Field>
      <Field label="Crop (optional)">
        <input className="input" value={crop} onChange={(e) => setCrop(e.target.value)} placeholder="Keep existing if empty" />
      </Field>
    </Modal>
  );
}
