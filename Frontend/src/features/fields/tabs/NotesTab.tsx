import { Bug, Camera, MapPin, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Empty, Field, Modal, Select, Spinner, useToast } from "@/design-system/components";
import { api, imageUrl, releaseImageUrl, type FieldT, type Note } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, titleCase } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

const COLORS = ["#E5484D", "#F5A524", "#E9D23C", "#16B364", "#3BCB7F", "#3B82F6", "#6366F1", "#A855F7", "#EC4899"];
const CATEGORIES = ["pest", "disease", "weed", "water", "nutrient", "damage", "other"];

function Photo({ path }: { path: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let held = false;
    imageUrl(path).then((x) => { held = true; setSrc(x); }).catch(() => {});
    return () => { if (held) releaseImageUrl(path); };
  }, [path]);
  return src ? <img src={src} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10 }} /> : <div className="skeleton" style={{ width: 72, height: 72 }} />;
}

export function NotesTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers, pickPoint } = useWorkspace();
  const notes = useApi<Note[]>(`/notes?field_id=${field.id}`);
  const [draft, setDraft] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (!notes.data) return;
    setLayers({ notes: { type: "FeatureCollection", features: notes.data.map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: { color: n.color } })) } });
    return () => setLayers({ notes: null });
  }, [notes.data, setLayers]);

  const del = async (n: Note) => {
    if (!confirm("Delete this note?")) return;
    try { await api(`/notes/${n.id}`, { method: "DELETE" }); notes.reload(); } catch (e) { toast(errorMessage(e), true); }
  };

  if (notes.loading) return <Spinner />;
  return (
    <>
      <div className="row between">
        <h3>Scouting notes</h3>
        {can("notes:write") && <Button size="sm" variant="primary" icon={<MapPin size={15} />} onClick={() => pickPoint?.((l) => setDraft(l))}>Add note</Button>}
      </div>
      {!notes.data?.length && <Empty icon={<Bug size={28} />} title="No notes" text="Pin observations — pests, disease, weeds, waterlogging — with photos. Notes from the mobile app appear here too." />}
      {notes.data?.map((n) => (
        <div key={n.id} className="rx-card">
          <div className="row between">
            <span className="row"><span style={{ width: 12, height: 12, borderRadius: 99, background: n.color }} /><b>{titleCase(n.category)}</b>{n.subcategory && <span className="muted">· {n.subcategory}</span>}</span>
            <span className="row"><Badge>{date(n.created_at)}</Badge>{can("notes:write") && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => del(n)} aria-label="Delete note" />}</span>
          </div>
          {n.text && <p>{n.text}</p>}
          {n.photos.length > 0 && <div className="row wrap">{n.photos.map((p) => <Photo key={p} path={p} />)}</div>}
        </div>
      ))}
      {draft && <NoteModal field={field} at={draft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); notes.reload(); }} />}
    </>
  );
}

function NoteModal({ field, at, onClose, onSaved }: { field: FieldT; at: [number, number]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [color, setColor] = useState(COLORS[0]);
  const [category, setCategory] = useState("pest");
  const [sub, setSub] = useState("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const n = await api<Note>("/notes", { body: { field_id: field.id, lon: at[0], lat: at[1], color, category, subcategory: sub, text } });
      for (const f of files) {
        const form = new FormData();
        form.append("file", f);
        await api(`/notes/${n.id}/photos`, { form });
      }
      onSaved();
    } catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New note" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Add</Button></>}>
      <div className="row">{COLORS.map((c) => <button key={c} aria-label={c} onClick={() => setColor(c)} style={{ width: 26, height: 26, borderRadius: 99, background: c, border: color === c ? "3px solid var(--text)" : "2px solid var(--surface)", cursor: "pointer" }} />)}</div>
      <div className="grid grid-2">
        <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORIES.map((c) => ({ value: c, label: titleCase(c) }))} /></Field>
        <Field label="Detail"><input className="input" value={sub} onChange={(e) => setSub(e.target.value)} placeholder="e.g. Stink bugs" /></Field>
      </div>
      <Field label="Note"><textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder="What did you observe? Severity, extent, next steps…" /></Field>
      <label className="btn btn-secondary" style={{ alignSelf: "flex-start" }}><Camera size={15} /> {files.length ? `${files.length} photo(s)` : "Add photos"}<input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 10))} /></label>
      <p className="subtle mono">{at[1].toFixed(6)}, {at[0].toFixed(6)}</p>
    </Modal>
  );
}
