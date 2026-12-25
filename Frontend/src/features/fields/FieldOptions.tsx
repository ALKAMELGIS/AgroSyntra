import { MergeModal } from "./MergeFieldsModal";
import { useNavigate } from "react-router-dom";
import { refreshFieldObservations } from "./useFieldIndexObservations";
import { Archive, ArchiveRestore, CheckSquare, ChevronRight, Copy, Download, Eye, EyeOff, FolderInput, MapPin, Palette, Pencil, Plus, RotateCcw, Shapes,
  Combine, SlidersHorizontal, Star, Trash2, Type, ZoomIn } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Modal, useToast } from "@/design-system/components";
import { api, download, type Farm, type FieldDisplay, type FieldGroup, type FieldT, type Season } from "@/lib/api";
import { ha, ndviColor } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { ConfirmDialog, FieldAttributesModal } from "./FieldModals";
import type { MapTool } from "./workspace";
import "./field-options.css";

export type FieldMenuReq = { kind: "field"; field: FieldT; at: DOMRect } | { kind: "group"; group: GroupInfo; at: DOMRect };
export type GroupInfo = { key: string; name: string; farm: Farm | null; ids: string[] };

const SWATCHES = ["#16B364", "#84CC16", "#EAB308", "#F97316", "#E11D48", "#A855F7", "#3B82F6", "#06B6D4", "#FFFFFF", "#111827"];
const EXPORTS: [string, string, string][] = [["geojson", "GeoJSON", "geojson"], ["kml", "KML (Google Earth)", "kml"], ["shp", "Shapefile (zip)", "zip"]];

type Ctx = {
  fields: FieldT[]; farms: Farm[]; groups: FieldGroup[]; seasons: Season[]; hidden: Set<string>; canWrite: boolean;
  onOpen: (id: string) => void; onZoom: (bbox: [number, number, number, number]) => void; onToggleHidden: (ids: string[], hide: boolean) => void;
  onToggleFavorite: (f: FieldT) => void; onChanged: () => void; onGroupsChanged: () => void; onDeleted: (id: string) => void;
  setTool: (t: MapTool | null) => void; onDrawField: (farmId?: string) => void; onEditFarm: (f: Farm) => void; onDeleteFarm: (f: Farm) => void;
  onSelect: (ids: string[]) => void; onPreview: (p: { id: string; display: FieldDisplay } | null) => void;
  /** fields ticked in the list: a ticked field's menu can merge them */ checked?: string[]; onMerged?: () => void;
};

/** The ⋮ menu of a field or a farm group in the fields list, plus the dialogs it opens. Every field keeps its own settings. */
export function FieldOptions({ req, onClose, ...c }: Ctx & { req: FieldMenuReq | null; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const [dlg, setDlg] = useState<{ kind: "rename" | "style" | "details" | "crop" | "delete"; field: FieldT } | null>(null);
  const [merge, setMerge] = useState<FieldT[] | null>(null);
  const run = (fn: () => Promise<unknown> | unknown, ok?: string) => { onClose(); Promise.resolve(fn()).then(() => ok && toast(ok)).catch((e) => toast(errorMessage(e), true)); };
  const bboxOf = (ids: string[]): [number, number, number, number] | null => {
    const fs = c.fields.filter((f) => ids.includes(f.id));
    if (!fs.length) return null;
    return fs.reduce<[number, number, number, number]>((a, f) => [Math.min(a[0], f.bbox[0]), Math.min(a[1], f.bbox[1]), Math.max(a[2], f.bbox[2]), Math.max(a[3], f.bbox[3])],
      [Infinity, Infinity, -Infinity, -Infinity]);
  };
  const editBoundary = (f: FieldT) => {
    onClose();
    c.setTool({
      kind: "edit", label: `Editing ${f.name}`, geometry: f.geometry, fieldId: f.id,
      onSave: async (g) => {
        try { await api(`/fields/${f.id}`, { method: "PATCH", body: { geometry: g } }); c.setTool(null); refreshFieldObservations(f.id); toast("Boundary saved — satellite statistics will be recomputed for the new shape"); c.onChanged(); }
        catch (e) { toast(errorMessage(e), true); }
      },
    });
  };

  return (
    <>
      {req?.kind === "field" && (
        <Menu at={req.at} label={`${req.field.name} options`} onClose={onClose} render={(sub, setSub) => {
          const f = req.field, w = c.canWrite, hidden = c.hidden.has(f.id);
          if (sub === "export") return (<>
            <Back label="Export field" onClick={() => setSub(null)} />
            {EXPORTS.map(([fmt, label, ext]) => <Item key={fmt} icon={<Download size={15} />} label={label}
              onClick={() => run(() => download(`/fields/${f.id}/export?format=${fmt}`, `${f.name}.${ext}`), `${f.name} exported`)} />)}
          </>);
          if (sub === "move") return (<>
            <Back label="Move to farm" onClick={() => setSub(null)} />
            {[{ id: "", name: "Without farm" } as Farm, ...c.farms].map((fm) => (
              <Item key={fm.id || "none"} icon={<FolderInput size={15} />} label={fm.name} on={(f.farm_id ?? "") === fm.id}
                onClick={() => run(async () => { await api(`/fields/${f.id}`, { method: "PATCH", body: { farm_id: fm.id || null } }); c.onChanged(); }, `${f.name} moved to ${fm.name}`)} />
            ))}
          </>);
          return (<>
            <Item icon={<MapPin size={15} />} label="Open field" onClick={() => { onClose(); c.onOpen(f.id); }} />
            <Item icon={<ZoomIn size={15} />} label="Zoom to field" onClick={() => { onClose(); c.onZoom(f.bbox); }} />
            <Item icon={hidden ? <Eye size={15} /> : <EyeOff size={15} />} label={hidden ? "Show on map" : "Hide on map"} onClick={() => { onClose(); c.onToggleHidden([f.id], !hidden); }} />
            <Item icon={<Star size={15} />} label={f.is_favorite ? "Remove from favourites" : "Add to favourites"} onClick={() => { onClose(); c.onToggleFavorite(f); }} />
            {w && <><hr />
              <Item icon={<Type size={15} />} label="Rename" onClick={() => { onClose(); setDlg({ kind: "rename", field: f }); }} />
              <Item icon={<Palette size={15} />} label="Change color" onClick={() => { onClose(); setDlg({ kind: "style", field: f }); }} />
              <Item icon={<SlidersHorizontal size={15} />} label="Transparency & outline" onClick={() => { onClose(); setDlg({ kind: "style", field: f }); }} />
              {f.display && Object.keys(f.display).length > 0 && <Item icon={<RotateCcw size={15} />} label="Reset style"
                onClick={() => run(async () => { await api(`/fields/${f.id}`, { method: "PATCH", body: { display: {} } }); c.onChanged(); }, "Default style restored")} />}
              <hr />
              <Item icon={<Pencil size={15} />} label="Field settings" onClick={() => { onClose(); nav(`/manage/${f.id}`, { state: { back: "/fields" } }); }} />
              <Item icon={<Shapes size={15} />} label="Edit boundary on map" onClick={() => editBoundary(f)} />
              <Item icon={<Copy size={15} />} label="Duplicate" onClick={() => run(async () => { const d = await api<FieldT>(`/fields/${f.id}/duplicate`, { method: "POST" }); c.onChanged(); return d; }, "Field duplicated")} />
              <Sub icon={<FolderInput size={15} />} label="Move to farm" onClick={() => setSub("move")} />
              {(c.checked?.length ?? 0) >= 2 && c.checked!.includes(f.id) && (
                <Item icon={<Combine size={15} />} label={`Merge ${c.checked!.length} selected fields`} onClick={() => { onClose(); setMerge([f, ...c.fields.filter((x) => x.id !== f.id && c.checked!.includes(x.id))]); }} />
              )}
            </>}
            <hr />
            <Sub icon={<Download size={15} />} label="Export field" onClick={() => setSub("export")} />
            {w && (f.status === "archived"
              ? <Item icon={<ArchiveRestore size={15} />} label="Restore from archive" onClick={() => run(async () => { await api(`/fields/${f.id}`, { method: "PATCH", body: { status: "active" } }); c.onChanged(); }, "Field restored")} />
              : <Item icon={<Archive size={15} />} label="Archive" onClick={() => run(async () => { await api(`/fields/${f.id}`, { method: "PATCH", body: { status: "archived" } }); c.onChanged(); }, "Field archived — find it with the Archived filter")} />)}
            {w && <><hr /><Item icon={<Trash2 size={15} />} label="Delete field" danger onClick={() => { onClose(); setDlg({ kind: "delete", field: f }); }} /></>}
          </>);
        }} />
      )}
      {merge && <MergeModal fields={merge} onClose={() => setMerge(null)} onMerged={(m) => { setMerge(null); toast(`Merged into “${m.name}”`); c.onMerged?.(); c.onChanged(); }} />}
      {req?.kind === "group" && (
        <Menu at={req.at} label={`${req.group.name} options`} onClose={onClose} render={(sub, setSub) => {
          const g = req.group, w = c.canWrite, allHidden = g.ids.length > 0 && g.ids.every((id) => c.hidden.has(id)), box = bboxOf(g.ids);
          if (sub === "export") return (<>
            <Back label={`Export ${g.ids.length} fields`} onClick={() => setSub(null)} />
            {EXPORTS.map(([fmt, label, ext]) => <Item key={fmt} icon={<Download size={15} />} label={label}
              onClick={() => run(() => download(`/fields/export?ids=${g.ids.join(",")}&format=${fmt}&name=${encodeURIComponent(g.name)}`, `${g.name}.${ext}`), `${g.name} exported`)} />)}
          </>);
          return (<>
            <Item icon={<ZoomIn size={15} />} label="Zoom to group" disabled={!box} onClick={() => { onClose(); if (box) c.onZoom(box); }} />
            <Item icon={allHidden ? <Eye size={15} /> : <EyeOff size={15} />} label={allHidden ? "Show all on map" : "Hide all on map"} disabled={!g.ids.length}
              onClick={() => { onClose(); c.onToggleHidden(g.ids, !allHidden); }} />
            <Item icon={<CheckSquare size={15} />} label="Select all fields" disabled={!g.ids.length} onClick={() => { onClose(); c.onSelect(g.ids); }} />
            <Sub icon={<Download size={15} />} label="Export group" disabled={!g.ids.length} onClick={() => setSub("export")} />
            {w && g.farm && <><hr />
              <Item icon={<Plus size={15} />} label="Add field to this farm" onClick={() => { onClose(); c.onDrawField(g.farm!.id); }} />
              <Item icon={<Pencil size={15} />} label="Rename farm" onClick={() => { onClose(); c.onEditFarm(g.farm!); }} />
              <hr /><Item icon={<Trash2 size={15} />} label="Delete farm" danger onClick={() => { onClose(); c.onDeleteFarm(g.farm!); }} />
            </>}
          </>);
        }} />
      )}

      {dlg?.kind === "rename" && <RenameDialog field={dlg.field} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); c.onChanged(); }} />}
      {dlg?.kind === "style" && <StyleDialog field={dlg.field} onPreview={c.onPreview} onClose={() => { c.onPreview(null); setDlg(null); }}
        onSaved={() => { setDlg(null); c.onChanged(); setTimeout(() => c.onPreview(null), 600); }} />}
      {dlg?.kind === "details" && <FieldAttributesModal field={dlg.field} farms={c.farms} groups={c.groups} onGroupsChanged={c.onGroupsChanged}
        onClose={() => setDlg(null)} onSaved={() => { setDlg(null); c.onChanged(); }} />}
      {dlg?.kind === "delete" && (
        <ConfirmDialog title={`Delete “${dlg.field.name}”?`} onClose={() => setDlg(null)}
          onConfirm={async () => { await api(`/fields/${dlg.field.id}`, { method: "DELETE" }); c.onDeleted(dlg.field.id); toast(`${dlg.field.name} deleted`); }}>
          <p>The field, its analyses, zones, prescriptions and history are deleted. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------- menu
function Menu({ at, label, onClose, render }: { at: DOMRect; label: string; onClose: () => void;
  render: (sub: string | null, setSub: (s: string | null) => void) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<string | null>(null);
  const [pos, setPos] = useState({ top: at.bottom + 4, left: Math.max(8, at.right - 240), ready: false });
  useEffect(() => {
    const out = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", esc, true); };
  }, [onClose]);
  // keep on screen: open upwards near the bottom, stay inside the window sideways (RTL: open towards the inside)
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const rtl = document.documentElement.dir === "rtl";
    const top = at.bottom + 4 + r.height > window.innerHeight - 8 ? Math.max(8, at.top - r.height - 4) : at.bottom + 4;
    const left = Math.min(Math.max(8, rtl ? at.left : at.right - r.width), window.innerWidth - r.width - 8);
    setPos({ top, left, ready: true });
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [at, sub]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return createPortal(
    <div ref={ref} className="fo-menu" role="menu" aria-label={label} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}
      style={{ top: pos.top, left: pos.left, visibility: pos.ready ? "visible" : "hidden" }}>
      {render(sub, setSub)}
    </div>, document.body);
}

function Item({ icon, label, onClick, danger, disabled, on, hidden }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean; disabled?: boolean; on?: boolean; hidden?: boolean }) {
  if (hidden) return null;
  return <button type="button" role="menuitem" className={`${danger ? "is-danger" : ""} ${on ? "is-on" : ""}`} disabled={disabled} onClick={onClick}>{icon}<span>{label}</span></button>;
}
function Sub({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" role="menuitem" aria-haspopup="menu" disabled={disabled} onClick={onClick}>{icon}<span>{label}</span><ChevronRight size={14} className="fo-chev" /></button>;
}
function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="fo-back" onClick={onClick}><ChevronRight size={14} className="fo-flip" /><span>{label}</span></button>;
}

// ---------------------------------------------------------------------------------------------------------------- dialogs
function RenameDialog({ field, onClose, onSaved }: { field: FieldT; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(field.name);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || name.trim() === field.name) { onClose(); return; }
    setBusy(true);
    try { await api(`/fields/${field.id}`, { method: "PATCH", body: { name: name.trim() } }); toast("Field renamed"); onSaved(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Rename field" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>Save</Button></>}>
      <label className="fo-label">Name<input className="input" autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} /></label>
    </Modal>
  );
}

function StyleDialog({ field, onPreview, onClose, onSaved }: { field: FieldT; onPreview: (p: { id: string; display: FieldDisplay } | null) => void; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const base = ndviColor(field.latest_ndvi);
  const [d, setD] = useState<FieldDisplay>({ ...field.display });
  const [busy, setBusy] = useState(false);
  useEffect(() => { onPreview({ id: field.id, display: d }); }, [d, field.id, onPreview]);
  const fill = d.color ?? base, op = d.opacity ?? 0.28, line = d.outline ?? "#FFFFFF", width = d.width ?? 1.3;
  const save = async () => {
    setBusy(true);
    try { await api(`/fields/${field.id}`, { method: "PATCH", body: { display: d } }); toast("Field style saved"); onSaved(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const path = (() => {
    const pts = field.geometry.coordinates.flat(2) as number[][];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), k = Math.cos(((Math.min(...ys) + Math.max(...ys)) / 2) * Math.PI / 180);
    const w = (Math.max(...xs) - Math.min(...xs)) * k || 1e-9, h = Math.max(...ys) - Math.min(...ys) || 1e-9, s = 96 / Math.max(w, h);
    const ox = 12 + (96 - w * s) / 2, oy = 12 + (96 - h * s) / 2;
    return field.geometry.coordinates.map((poly) => poly.map((ring) => "M" + ring.map((p) => `${(ox + (p[0] - Math.min(...xs)) * k * s).toFixed(1)},${(oy + (Math.max(...ys) - p[1]) * s).toFixed(1)}`).join("L") + "Z").join("")).join("");
  })();
  return (
    <Modal title={`Style · ${field.name}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={() => setD({})}>Default</Button><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save</Button></>}>
      <div className="fo-style">
        <svg viewBox="0 0 120 120" className="fo-preview" role="img" aria-label="Preview">
          <path d={path} fill={fill} fillOpacity={op} stroke={line} strokeWidth={width * 1.4} strokeLinejoin="round" fillRule="evenodd" />
        </svg>
        <div className="fo-style-body">
          <div className="fo-row"><span className="fo-label">Fill color</span>
            <div className="fo-swatches" role="radiogroup" aria-label="Fill color">
              <button type="button" role="radio" aria-checked={!d.color} className="fo-sw fo-sw--auto" title="By vegetation (NDVI)" aria-label="By vegetation (NDVI)" onClick={() => setD({ ...d, color: undefined })} style={{ background: base }} />
              {SWATCHES.map((s) => <button key={s} type="button" role="radio" aria-checked={d.color === s} aria-label={s} className="fo-sw" style={{ background: s }} onClick={() => setD({ ...d, color: s })} />)}
              <label className="fo-sw fo-sw--pick" title="Custom color"><input type="color" value={d.color ?? "#16b364"} onChange={(e) => setD({ ...d, color: e.target.value.toUpperCase() })} aria-label="Custom fill color" /></label>
            </div></div>
          <label className="fo-row"><span className="fo-label">Transparency <b className="num">{Math.round((1 - op) * 100)}%</b></span>
            <input type="range" min={0} max={100} value={Math.round((1 - op) * 100)} onChange={(e) => setD({ ...d, opacity: Math.round(100 - Number(e.target.value)) / 100 })} /></label>
          <div className="fo-row"><span className="fo-label">Outline</span>
            <div className="fo-swatches" role="radiogroup" aria-label="Outline color">
              {["#FFFFFF", "#111827", "#FACC15", "#E11D48", "#3B82F6", "#16B364"].map((s) => <button key={s} type="button" role="radio" aria-checked={(d.outline ?? "#FFFFFF") === s} aria-label={s}
                className="fo-sw" style={{ background: s }} onClick={() => setD({ ...d, outline: s === "#FFFFFF" ? undefined : s })} />)}
            </div></div>
          <label className="fo-row"><span className="fo-label">Outline width <b className="num">{width.toFixed(1)} px</b></span>
            <input type="range" min={5} max={60} value={Math.round(width * 10)} onChange={(e) => setD({ ...d, width: Number(e.target.value) / 10 })} /></label>
          <p className="subtle fo-note">{ha(field.area_ha)} · this style is saved with the field and shown to everyone in the organization.</p>
        </div>
      </div>
    </Modal>
  );
}
