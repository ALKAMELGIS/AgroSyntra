import { useState } from "react";
import { Button, Field, Input, Modal, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";

/** Merge the fields ticked in the list into the first one (from a field's ⋮ menu). */
export function MergeModal({ fields, onClose, onMerged }: { fields: FieldT[]; onClose: () => void; onMerged: (f: FieldT) => void }) {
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
