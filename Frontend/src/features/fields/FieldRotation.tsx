import { Check, Leaf, Pencil, Plus, ScanLine, Trash2, TriangleAlert, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Button, Field, Input, Select, useToast } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { api, type Farm, type FieldGroup, type FieldStatus, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { type RotCrop, type RotData, type RotNote, type RotSeason } from "./CropRotation";
import { CropSelect } from "./crops";
import { IRRIGATION, SOILS, STATUS_LABEL } from "./FieldModals";
import { RotPage } from "./RotPage";
import "./rotation.css";

type Row = { season: RotSeason; out: boolean; crops: RotCrop[] };
const blank = (): RotCrop => ({ crop: "", variety: "", sowing_date: null, harvest_date: null, expected_yield_t_ha: null, actual_yield_t_ha: null });
const same = (a: Row, b: Row) => a.out === b.out && JSON.stringify(a.crops.filter((c) => c.crop.trim())) === JSON.stringify(b.crops.filter((c) => c.crop.trim()));

/**
 * The crop rotation of one field: every season, newest first, with its crop(s), variety, planting / harvest dates and yield,
 * edited in one place and saved together. Rotation warnings update while you type (nothing is saved until Save).
 */
export function FieldRotationPage({ field, focusSeason, onClose, onSaved, onNewSeason, onEditBoundary, backLabel }: {
  field: FieldT; focusSeason?: string | null; onClose: () => void; onSaved: () => void; onNewSeason: () => void; onEditBoundary: () => void; backLabel?: string;
}) {
  const toast = useToast();
  const { can } = useAuth();
  const write = can("fields:write");
  const rot = useApi<RotData>("/rotation", []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [orig, setOrig] = useState<Row[]>([]);
  const [notes, setNotes] = useState<Record<string, RotNote[]>>({});
  const [busy, setBusy] = useState(false);
  const farms = useApi<Farm[]>("/farms", []);
  const groups = useApi<FieldGroup[]>("/field-groups", []);
  // the field itself: name and details (these belong to the field, in every season)
  const initial = { name: field.name, farm_id: field.farm_id ?? "", group_id: field.group_id ?? "", status: field.status, irrigation: field.irrigation, soil_type: field.soil_type, notes: field.notes };
  const [meta, setMeta] = useState(initial);
  const metaChanged = JSON.stringify(meta) !== JSON.stringify(initial);
  const today = new Date().toISOString().slice(0, 10);

  // rows from the server, keeping what the user already edited (e.g. after adding a season)
  useEffect(() => {
    if (!rot.data) return;
    const cells = new Map(rot.data.cells.filter((c) => c.field_id === field.id).map((c) => [c.season_id, c.crops]));
    const fresh = [...rot.data.seasons].sort((a, b) => b.start_date.localeCompare(a.start_date)).map((s) => ({
      season: s, out: s.excluded_fields.includes(field.id), crops: (cells.get(s.id) ?? []).map((c) => ({ ...blank(), ...c })),
    }));
    setOrig(fresh.map((r) => ({ ...r, crops: r.crops.map((c) => ({ ...c })) })));
    setRows((prev) => fresh.map((r) => prev?.find((p) => p.season.id === r.season.id) ?? (r.crops.length || r.out ? r : { ...r, crops: [blank()] })));
    setNotes(rot.data.notes[field.id] ?? {});
  }, [rot.data, field.id]);

  // opened from a cell: bring that season into view
  const focused = useRef(false);
  useEffect(() => {
    if (!rows || !focusSeason || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => {
      // scroll only the page's own column (scrollIntoView would also move the app shell)
      const el = document.getElementById(`fr-${focusSeason}`);
      const box = el?.closest(".rpg") as HTMLElement | null;
      if (el && box) box.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight / 3), behavior: "smooth" });
    });
  }, [rows, focusSeason]);

  // live rotation warnings for what is on screen
  const key = useMemo(() => JSON.stringify(rows?.map((r) => [r.season.id, r.out ? [] : r.crops.map((c) => c.crop.trim()).filter(Boolean)])), [rows]);
  const first = useRef(true);
  useEffect(() => {
    if (!rows) return;
    if (first.current) { first.current = false; return; }
    const t = window.setTimeout(() => {
      void api<{ notes: Record<string, RotNote[]> }>("/rotation/check", { body: { field_id: field.id, seasons: Object.fromEntries(JSON.parse(key) as [string, string[]][]) } })
        .then((r) => setNotes(r.notes)).catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (si: number, ci: number, p: Partial<RotCrop>) => setRows((rs) => rs!.map((r, i) => (i !== si ? r : { ...r, crops: r.crops.map((c, j) => (j === ci ? { ...c, ...p } : c)) })));
  const changed = rows ? rows.filter((r) => { const o = orig.find((x) => x.season.id === r.season.id); return !o || !same(r, o); }) : [];
  const bad = rows?.some((r) => r.crops.some((c) => c.sowing_date && c.harvest_date && c.harvest_date < c.sowing_date));
  const save = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      if (metaChanged) await api(`/fields/${field.id}`, { method: "PATCH", body: { ...meta, name: meta.name.trim(), farm_id: meta.farm_id || null, group_id: meta.group_id || null } });
      for (const r of changed) {
        const o = orig.find((x) => x.season.id === r.season.id);
        if (r.out !== (o?.out ?? false)) await api(`/rotation/seasons/${r.season.id}/fields/${field.id}`, { method: "PUT", body: { included: !r.out } });
        if (!r.out) await api(`/rotation/cells/${field.id}/${r.season.id}`, { method: "PUT", body: { crops: r.crops.filter((c) => c.crop.trim()).map((c) => ({ ...c, variety: c.variety ?? "" })) } });
      }
      toast(changed.length || metaChanged ? `${meta.name.trim() || field.name} saved` : "Nothing changed");
      onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const yieldIn = (v: string) => (v === "" ? null : Math.max(0, Number(v)));
  const curIdx = rows ? rows.findIndex((r) => r.season.start_date <= today && r.season.end_date >= today) : -1;
  const cur = curIdx >= 0 ? rows![curIdx] : null;
  const toggleOut = (si: number) => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, out: !x.out, crops: x.out ? (x.crops.length ? x.crops : [blank()]) : x.crops })));

  return (
    <RotPage title={meta.name.trim() || field.name} kicker="Field editing" backLabel={backLabel ?? "Field management"} onClose={onClose} wide
      topAction={write && cur ? (
        <button type="button" className={`fe-remove ${cur.out ? "is-undo" : ""}`} onClick={() => toggleOut(curIdx)}>
          {cur.out ? <><Plus size={14} /> {`Add field to ${cur.season.name}`}</> : <><Trash2 size={14} /> {`Remove field from ${cur.season.name}`}</>}
        </button>
      ) : undefined}
      titleNode={
        <label className="fe-name">
          <small>Enter field name</small>
          <input value={meta.name} disabled={!write} onChange={(e) => setMeta({ ...meta, name: e.target.value })} aria-label="Field name" maxLength={200} />
        </label>
      }
      footer={write ? <>
      <Button icon={<X size={15} />} onClick={onClose}>Cancel</Button>
      <Button variant="primary" icon={<Check size={15} />} loading={busy} disabled={!rows || bad || !meta.name.trim() || (!changed.length && !metaChanged)} onClick={() => void save()}>Save</Button>
    </> : <Button onClick={onClose}>Close</Button>}>
      <div className="fe-top">
        <div className="fe-map">
          <FieldScenePreview field={field} label="" overlayUrl={null} corners={null} />
          <span className="fe-area num">{num(field.area_ha, 1)} ha</span>
        </div>
        <div className="fe-border">
          <h2>Field border editing</h2>
          <p>Edit the boundary on the map if the field has changed. Satellite statistics are recomputed for the new shape.</p>
          {write && <Button icon={<Pencil size={15} />} onClick={onEditBoundary}>Edit boundaries</Button>}
        </div>
      </div>

      <section className="fe-sec">
        <h2>Field details</h2>
        <p className="subtle">These details belong to the field in every season.</p>
        <div className="fe-grid">
          <Field label="Irrigation"><Select value={meta.irrigation} disabled={!write} onChange={(e) => setMeta({ ...meta, irrigation: e.target.value })} options={IRRIGATION} /></Field>
          <Field label="Soil texture"><Select value={meta.soil_type} disabled={!write} onChange={(e) => setMeta({ ...meta, soil_type: e.target.value })} options={SOILS.map((x) => ({ value: x, label: x || "Not set" }))} /></Field>
          <Field label="Farm"><Select value={meta.farm_id} disabled={!write} onChange={(e) => setMeta({ ...meta, farm_id: e.target.value })} options={[{ value: "", label: "No farm" }, ...(farms.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} /></Field>
          <Field label="Group"><Select value={meta.group_id} disabled={!write} onChange={(e) => setMeta({ ...meta, group_id: e.target.value })} options={[{ value: "", label: "No group" }, ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name }))]} /></Field>
          <Field label="Status"><Select value={meta.status} disabled={!write} onChange={(e) => setMeta({ ...meta, status: e.target.value as FieldStatus })} options={(Object.keys(STATUS_LABEL) as FieldStatus[]).map((k) => ({ value: k, label: STATUS_LABEL[k] }))} /></Field>
        </div>
        <Field label="Notes"><textarea className="textarea" value={meta.notes} disabled={!write} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} rows={2} /></Field>
      </section>

      <section className="fe-sec">
        <h2>Crop rotation</h2>
        <p className="subtle">Each season keeps its own crops, dates and yield. Rotation warnings update as you type.</p>
      </section>
      {rot.error && <Alert tone="error">{errorMessage(rot.error)}</Alert>}
      {!rows ? <div className="cr-loading" style={{ minHeight: 180, margin: 0 }} /> : !rows.length ? (
        <div className="fp-empty"><h3>No seasons yet</h3><p>Create a season (e.g. 2026 or 2025/26) to record what grows on this field.</p>
          {write && <Button variant="primary" icon={<Plus size={15} />} onClick={onNewSeason}>New season</Button>}</div>
      ) : (
        <div className="fr">
          <div className="fr-head" aria-hidden><span>Crop</span><span>Variety / hybrid</span><span>Planting date</span><span>Harvest date</span><span>Average yield</span><span /></div>
          {rows.map((r, si) => {
            const n = notes[r.season.id] ?? [];
            const cur = r.season.start_date <= today && r.season.end_date >= today;
            return (
              <section key={r.season.id} id={`fr-${r.season.id}`} className={`fr-season ${cur ? "is-current" : ""} ${r.out ? "is-out" : ""} ${focusSeason === r.season.id ? "is-focus" : ""}`} aria-label={r.season.name}>
                <div className="fr-season-top">
                  <b>{r.season.name}</b>
                  <small className="subtle">{date(r.season.start_date)} – {date(r.season.end_date)}</small>
                  {cur && <span className="fr-now">Current</span>}
                  <span className="grow" />
                  {write && (
                    <button type="button" className="fr-link" onClick={() => toggleOut(si)}>
                      {r.out ? "Add to this season" : "Not in this season"}
                    </button>
                  )}
                </div>
                {r.out ? <p className="fr-outnote">The field is not in this season</p> : <>
                  {r.crops.map((c, ci) => (
                    <div key={ci} className="fr-row">
                      <CropSelect value={c.crop} onChange={(v) => set(si, ci, { crop: v })} placeholder={ci ? "Second crop" : "Select a crop"} allowClear compact />
                      <Input aria-label="Variety / hybrid" placeholder="Not selected" value={c.variety ?? ""} disabled={!write} onChange={(e) => set(si, ci, { variety: e.target.value })} />
                      <DateInput aria-label="Planting date" placeholder="Select date" value={c.sowing_date} onChange={(v) => set(si, ci, { sowing_date: v || null })} />
                      <DateInput aria-label="Harvest date" placeholder="Select date" value={c.harvest_date} min={c.sowing_date ?? undefined} onChange={(v) => set(si, ci, { harvest_date: v || null })}
                        className={c.sowing_date && c.harvest_date && c.harvest_date < c.sowing_date ? "is-invalid" : undefined} />
                      <label className="cr-al-area fr-yield"><Input type="number" min={0} step="0.1" inputMode="decimal" aria-label="Average yield (t/ha)" placeholder="—"
                        value={c.actual_yield_t_ha ?? ""} disabled={!write} onChange={(e) => set(si, ci, { actual_yield_t_ha: yieldIn(e.target.value) })} /><span>t/ha</span></label>
                      {write && (ci === r.crops.length - 1 && r.crops.length < 3 && c.crop
                        ? <button type="button" className="fr-icon" aria-label={`Add another crop in ${r.season.name}`} title="Add another crop this season" onClick={() => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, crops: [...x.crops, blank()] })))}><Plus size={15} /></button>
                        : (r.crops.length > 1 || c.crop) ? <button type="button" className="fr-icon" aria-label={`Remove ${c.crop || "crop"}`} onClick={() => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, crops: x.crops.length > 1 ? x.crops.filter((_, j) => j !== ci) : [blank()] })))}><Trash2 size={14} /></button>
                          : <span />)}
                    </div>
                  ))}
                  {!!n.length && (
                    <ul className="fr-notes">
                      {n.map((x, i) => <li key={i} className={`cr-ed-note cr-ed-note--${x.level}`}>{x.level === "good" ? <Leaf size={13} /> : <TriangleAlert size={13} />}<span>{x.message}</span></li>)}
                    </ul>
                  )}
                </>}
              </section>
            );
          })}
          {write && <Button className="fe-newseason" icon={<Plus size={15} />} onClick={onNewSeason}>New season</Button>}
        </div>
      )}
      <PlantHealth fieldId={field.id} />
    </RotPage>
  );
}

type Diagnosis = { id: string; crop: string; condition: string; confidence: number; status: string; taken_at: string; advice: { kind: string } };

/** The field's plant-health record: every plant-camera diagnosis saved on it, newest first. */
function PlantHealth({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const list = useApi<Diagnosis[]>(`/plant/detections?field_id=${fieldId}&limit=12`, [fieldId]);
  const items = list.data ?? [];
  const sick = items.filter((d) => d.condition.toLowerCase() !== "healthy").length;
  return (
    <section className="fe-sec fe-health">
      <div className="fe-health-h">
        <div><h2>Plant health</h2>
          <p className="subtle">Diagnoses from the plant camera (on-device AI), with their photo and advice. Confirm in the field before treating.</p></div>
        <Button icon={<ScanLine size={15} />} onClick={() => nav("/assistant/camera")}>Plant camera</Button>
      </div>
      {list.error ? <Alert tone="error">{errorMessage(list.error)}</Alert> : !list.data ? null : !items.length ? (
        <p className="fe-health-empty">No diagnoses yet. Photograph a leaf in this field with the plant camera and save it here.</p>
      ) : <>
        <p className="fe-health-sum" data-no-i18n>{sick ? `${sick} / ${items.length}` : `${items.length}`} <span>{sick ? "with a problem" : "all healthy"}</span></p>
        <ul className="fe-health-list">
          {items.map((d) => (
            <li key={d.id}>
              <i className={d.condition.toLowerCase() === "healthy" ? "ok" : d.advice?.kind === "viral" ? "bad" : ""} />
              <span className="fe-h-txt"><b data-no-i18n>{d.crop} · {d.condition}</b><small>{date(d.taken_at)} · {Math.round(d.confidence * 100)}%{d.status === "confirmed" ? " · confirmed" : ""}</small></span>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}
