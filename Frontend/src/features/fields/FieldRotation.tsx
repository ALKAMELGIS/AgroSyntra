import { Check, Leaf, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Button, Input, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { type RotCrop, type RotData, type RotNote, type RotSeason } from "./CropRotation";
import { CropSelect } from "./crops";
import { RotPage } from "./RotPage";
import "./rotation.css";

type Row = { season: RotSeason; out: boolean; crops: RotCrop[] };
const blank = (): RotCrop => ({ crop: "", variety: "", sowing_date: null, harvest_date: null, expected_yield_t_ha: null, actual_yield_t_ha: null });
const same = (a: Row, b: Row) => a.out === b.out && JSON.stringify(a.crops.filter((c) => c.crop.trim())) === JSON.stringify(b.crops.filter((c) => c.crop.trim()));

/**
 * The crop rotation of one field: every season, newest first, with its crop(s), variety, planting / harvest dates and yield,
 * edited in one place and saved together. Rotation warnings update while you type (nothing is saved until Save).
 */
export function FieldRotationPage({ field, focusSeason, onClose, onSaved, onNewSeason }: { field: FieldT; focusSeason?: string | null; onClose: () => void; onSaved: () => void; onNewSeason: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const write = can("fields:write");
  const rot = useApi<RotData>("/rotation", []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [orig, setOrig] = useState<Row[]>([]);
  const [notes, setNotes] = useState<Record<string, RotNote[]>>({});
  const [busy, setBusy] = useState(false);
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
      for (const r of changed) {
        const o = orig.find((x) => x.season.id === r.season.id);
        if (r.out !== (o?.out ?? false)) await api(`/rotation/seasons/${r.season.id}/fields/${field.id}`, { method: "PUT", body: { included: !r.out } });
        if (!r.out) await api(`/rotation/cells/${field.id}/${r.season.id}`, { method: "PUT", body: { crops: r.crops.filter((c) => c.crop.trim()).map((c) => ({ ...c, variety: c.variety ?? "" })) } });
      }
      toast(changed.length ? `Crop rotation of ${field.name} saved` : "Nothing changed");
      onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const yieldIn = (v: string) => (v === "" ? null : Math.max(0, Number(v)));

  return (
    <RotPage title={field.name} kicker="Field editing" onClose={onClose} wide footer={write ? <>
      <Button variant="ghost" icon={<Plus size={15} />} className="cr-ed-out" onClick={onNewSeason}>New season</Button>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" icon={<Check size={15} />} loading={busy} disabled={!rows || bad || !changed.length} onClick={() => void save()}>Save</Button>
    </> : <Button onClick={onClose}>Close</Button>}>
      <p className="subtle cr-ed-sub num">{num(field.area_ha, 1)} ha · each season keeps its own crops, dates and yield.</p>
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
                    <button type="button" className="fr-link" onClick={() => setRows((rs) => rs!.map((x, i) => (i !== si ? x : { ...x, out: !x.out, crops: x.out ? (x.crops.length ? x.crops : [blank()]) : x.crops })))}>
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
        </div>
      )}
    </RotPage>
  );
}
