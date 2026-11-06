import { Copy, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Button, Field, Input, Modal, useToast } from "@/design-system/components";
import { api, type Crop, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { CropSelect, cropColor } from "./crops";
import { FieldThumb } from "./FieldExplorer";

function usePhone(q = "(max-width: 720px)") {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [q]);
  return m;
}

/** Crop rotation (OneSoil-style): fields × seasons, coloured crop cells, planted bar per season, copy-forward. */
export function CropRotation({ fields, seasons, onChanged, onSeasonsChanged, onClose, onOpenField }: {
  fields: FieldT[]; seasons: Season[]; onChanged: () => void; onSeasonsChanged: () => void; onClose: () => void; onOpenField: (id: string) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const write = can("fields:write");
  const [editing, setEditing] = useState<string | null>(null); // `${fieldId}:${seasonId}`
  const [busy, setBusy] = useState<string | null>(null);
  const [newSeason, setNewSeason] = useState(false);
  const cols = useMemo(() => [...seasons].sort((a, b) => a.start_date.localeCompare(b.start_date)), [seasons]);
  const rows = useMemo(() => [...fields].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [fields]);
  const cropOf = (f: FieldT, s: Season): Crop | undefined => f.crops.find((c) => c.season_id === s.id);
  const total = rows.reduce((t, f) => t + f.area_ha, 0);
  const used = useMemo(() => [...new Set(fields.flatMap((f) => f.crops.map((c) => c.crop)))], [fields]);
  const phone = usePhone();
  // phone: one season at a time — the one running today, else the latest
  const today = new Date().toISOString().slice(0, 10);
  const [seasonSel, setSeasonSel] = useState<string | null>(null);
  const curSeason = cols.find((c) => c.id === seasonSel) ?? cols.find((c) => c.start_date <= today && c.end_date >= today) ?? cols[cols.length - 1];

  const setCrop = async (f: FieldT, s: Season, crop: string) => {
    const key = `${f.id}:${s.id}`;
    setEditing(null);
    const cur = cropOf(f, s);
    if ((cur?.crop ?? "") === crop) return;
    setBusy(key);
    try {
      if (!crop) await api(`/fields/${f.id}/crops/${s.id}`, { method: "DELETE" });
      else await api(`/fields/${f.id}/crops`, { method: "PUT", body: {
        season_id: s.id, crop, variety: cur?.crop === crop ? cur.variety : "", sowing_date: cur?.sowing_date ?? null, harvest_date: cur?.harvest_date ?? null,
        expected_yield_t_ha: cur?.expected_yield_t_ha ?? null, actual_yield_t_ha: cur?.actual_yield_t_ha ?? null,
      } });
      onChanged();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };

  const copyForward = async (s: Season, prev: Season) => {
    const todo = rows.filter((f) => !cropOf(f, s) && cropOf(f, prev));
    if (!todo.length) { toast(`Every field already has a crop in ${s.name}`); return; }
    setBusy(`copy:${s.id}`);
    try {
      for (const f of todo) await api(`/fields/${f.id}/crops`, { method: "PUT", body: { season_id: s.id, crop: cropOf(f, prev)!.crop, variety: cropOf(f, prev)!.variety } });
      toast(`${todo.length} field${todo.length > 1 ? "s" : ""} filled from ${prev.name}`);
      onChanged();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };

  if (phone) {
    const s = curSeason;
    const i = s ? cols.indexOf(s) : -1;
    const planted = s ? rows.filter((f) => cropOf(f, s)) : [];
    const area = planted.reduce((t, f) => t + f.area_ha, 0);
    const byCrop = new Map<string, number>();
    if (s) planted.forEach((f) => byCrop.set(cropOf(f, s)!.crop, (byCrop.get(cropOf(f, s)!.crop) ?? 0) + f.area_ha));
    return (
      <div className="rotm">
        <header className="rotm-head">
          <div className="rotm-title"><h2>Crop rotation</h2><small className="subtle num">{rows.length} fields · {num(total, 1)} ha</small></div>
          {write && <button type="button" className="rotm-icon rotm-icon--primary" aria-label="New season" onClick={() => setNewSeason(true)}><Plus size={18} /></button>}
          <button type="button" className="rotm-icon" aria-label="Close crop rotation" onClick={onClose}><X size={19} /></button>
        </header>
        {!s ? (
          <div className="fp-empty" style={{ margin: 12 }}>
            <h3>No seasons yet</h3>
            <p>Create a season and assign a crop to every field.</p>
            {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewSeason(true)}>New season</Button>}
          </div>
        ) : (
          <>
            <div className="rotm-seasons" role="tablist" aria-label="Season">
              {cols.map((c) => <button key={c.id} type="button" role="tab" aria-selected={c.id === s.id} onClick={() => setSeasonSel(c.id)}>{c.name}</button>)}
            </div>
            <section className="rotm-sum">
              <div className="rotm-sum-top">
                <span className="subtle">{date(s.start_date)} – {date(s.end_date)}</span>
                <b className="num">{num(area, 1)} <small>/ {num(total, 1)} ha</small></b>
              </div>
              <span className="rot-bar">{[...byCrop].sort((a, b) => b[1] - a[1]).map(([c, a]) => <i key={c} style={{ width: `${(a / (total || 1)) * 100}%`, background: cropColor(c) }} />)}</span>
              {byCrop.size > 0 && (
                <div className="rotm-legend">{[...byCrop].sort((a, b) => b[1] - a[1]).map(([c, a]) => <span key={c}><i style={{ background: cropColor(c) }} />{c} <small className="num">{num(a, 1)} ha</small></span>)}</div>
              )}
              {write && i > 0 && (
                <button type="button" className="rot-copy" disabled={busy === `copy:${s.id}`} onClick={() => void copyForward(s, cols[i - 1])}><Copy size={13} /> Copy crops from {cols[i - 1].name}</button>
              )}
            </section>
            <ul className="rotm-list">
              {rows.map((f) => {
                const c = cropOf(f, s);
                const key = `${f.id}:${s.id}`;
                return (
                  <li key={f.id}>
                    <button type="button" className="rotm-field" onClick={() => onOpenField(f.id)}>
                      <FieldThumb field={f} size={34} />
                      <span className="rotm-field-text"><b className="truncate">{f.name}</b><small className="num">{num(f.area_ha, 1)} ha</small></span>
                    </button>
                    <div className="rotm-crop">
                      {editing === key ? (
                        <CropSelect value={c?.crop ?? ""} onChange={(v) => void setCrop(f, s, v)} extra={used} allowClear autoOpen compact onClose={() => setEditing(null)} />
                      ) : c ? (
                        <button type="button" className="rot-crop" disabled={!write || busy === key} onClick={() => setEditing(key)}
                          style={{ background: `color-mix(in srgb, ${cropColor(c.crop)} 22%, var(--surface))`, borderLeftColor: cropColor(c.crop) }}>
                          <span className="truncate">{c.crop}</span>
                        </button>
                      ) : (
                        <button type="button" className="rot-empty" disabled={!write || busy === key} aria-label={`Set crop for ${f.name}`} onClick={() => setEditing(key)}><Plus size={15} /> Add crop</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {newSeason && <NewSeasonModal seasons={cols} onClose={() => setNewSeason(false)} onCreated={() => { setNewSeason(false); onSeasonsChanged(); }} />}
      </div>
    );
  }

  return (
    <div className="rot">
      <header className="rot-head">
        <span className="grow" />
        {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewSeason(true)}>New season</Button>}
        <button type="button" className="wx-icon-btn" aria-label="Close crop rotation" onClick={onClose}><X size={19} /></button>
      </header>
      {!cols.length ? (
        <div className="fp-empty" style={{ margin: 22 }}>
          <h3>No seasons yet</h3>
          <p>Create a season (e.g. 2026 or 2025/26) and assign a crop to every field.</p>
          {write && <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewSeason(true)}>New season</Button>}
        </div>
      ) : (
        <div className="rot-scroll">
          <table className="rot-table">
            <thead>
              <tr className="rot-h1">
                <th className="rot-sticky rot-corner" colSpan={2}>
                  <h2>Crop rotation</h2>
                  <small className="subtle">{rows.length} fields · {num(total, 1)} ha</small>
                </th>
                {cols.map((s, i) => {
                  const planted = rows.filter((f) => cropOf(f, s));
                  const area = planted.reduce((t, f) => t + f.area_ha, 0);
                  const byCrop = new Map<string, number>();
                  planted.forEach((f) => byCrop.set(cropOf(f, s)!.crop, (byCrop.get(cropOf(f, s)!.crop) ?? 0) + f.area_ha));
                  return (
                    <th key={s.id} className="rot-season">
                      <b title={s.name}>{s.name}</b>
                      <small className="subtle">{date(s.start_date)} – {date(s.end_date)}</small>
                      <span className="rot-bar" title={[...byCrop].map(([c, a]) => `${c}: ${num(a, 1)} ha`).join("\n")}>
                        {[...byCrop].sort((a, b) => b[1] - a[1]).map(([c, a]) => <i key={c} style={{ width: `${(a / (total || 1)) * 100}%`, background: cropColor(c) }} />)}
                      </span>
                      <small className="subtle num">{num(area, 1)} ha out of {num(total, 1)} ha</small>
                      {write && (
                        <button type="button" className="rot-copy" disabled={i === 0 || busy === `copy:${s.id}`} title={i === 0 ? "No earlier season to copy from" : `Fill empty fields with the crops of ${cols[i - 1].name}`}
                          onClick={() => i > 0 && void copyForward(s, cols[i - 1])}>
                          <Copy size={13} /> Copy previous season
                        </button>
                      )}
                    </th>
                  );
                })}
              </tr>
              <tr className="rot-h2">
                <th className="rot-sticky rot-name-h">Name</th>
                <th className="rot-sticky rot-area-h num">Area</th>
                {cols.map((s) => <th key={s.id} className="rot-crop-h">Crop</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td className="rot-sticky rot-name">
                    <button type="button" onClick={() => onOpenField(f.id)} title="Open field"><FieldThumb field={f} size={34} /><span className="truncate">{f.name}</span></button>
                  </td>
                  <td className="rot-sticky rot-area num">{num(f.area_ha, 1)} ha</td>
                  {cols.map((s) => {
                    const c = cropOf(f, s);
                    const key = `${f.id}:${s.id}`;
                    return (
                      <td key={s.id} className="rot-cell">
                        {editing === key ? (
                          <CropSelect value={c?.crop ?? ""} onChange={(v) => void setCrop(f, s, v)} extra={used} allowClear autoOpen compact onClose={() => setEditing(null)} />
                        ) : c ? (
                          <button type="button" className="rot-crop" disabled={!write || busy === key} onClick={() => setEditing(key)}
                            style={{ background: `color-mix(in srgb, ${cropColor(c.crop)} 22%, var(--surface))`, borderLeftColor: cropColor(c.crop) }}>
                            <span className="truncate">{c.crop}{c.variety ? ` · ${c.variety}` : ""}</span>
                            {c.actual_yield_t_ha != null && <small className="num">{num(c.actual_yield_t_ha, 1)} t/ha</small>}
                          </button>
                        ) : (
                          <button type="button" className="rot-empty" disabled={!write || busy === key} aria-label={`Set crop for ${f.name} in ${s.name}`} onClick={() => setEditing(key)}><Plus size={15} /></button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {newSeason && <NewSeasonModal seasons={cols} onClose={() => setNewSeason(false)} onCreated={() => { setNewSeason(false); onSeasonsChanged(); }} />}
    </div>
  );
}

/** "2025" → "2026", "Season 2025/26" → "Season 2026/27"; otherwise "<name> (next)". */
function nextName(n: string): string {
  const split = n.replace(/(\d{4})\/(\d{2})/, (_, a: string, b: string) => `${Number(a) + 1}/${String((Number(b) + 1) % 100).padStart(2, "0")}`);
  if (split !== n) return split;
  const year = n.replace(/\b(\d{4})\b/, (_, a: string) => String(Number(a) + 1));
  return year !== n ? year : `${n} (next)`;
}

function NewSeasonModal({ seasons, onClose, onCreated }: { seasons: Season[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const last = seasons[seasons.length - 1];
  const shift = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
  const y = new Date().getFullYear();
  const [s, setS] = useState(last
    ? { name: nextName(last.name), start_date: shift(last.start_date), end_date: shift(last.end_date) }
    : { name: String(y), start_date: `${y}-01-01`, end_date: `${y}-12-31` });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api("/seasons", { body: s }); onCreated(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title="New season" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!s.name.trim() || s.end_date <= s.start_date} onClick={save}>Create</Button></>}>
      <div className="grid grid-3">
        <Field label="Name"><Input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
        <Field label="Starts"><DateInput value={s.start_date} onChange={(v) => setS({ ...s, start_date: v })} aria-label="Starts" /></Field>
        <Field label="Ends"><DateInput value={s.end_date} onChange={(v) => setS({ ...s, end_date: v })} aria-label="Ends" /></Field>
      </div>
    </Modal>
  );
}
