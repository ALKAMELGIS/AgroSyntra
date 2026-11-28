/**
 * Models tool of the fields workspace (/models): open an IFC file onto the map, its element tree by level, the
 * selection's facts and exact numbers (position, size, turn, scale — east / north / up, metres), and the whole model's
 * placement. Edits are undoable and saved in this browser.
 */
import { Building2, FileUp, Pencil, Undo2, Redo2, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Map as MlMap } from "maplibre-gl";
import { Button } from "@/design-system/components";
import { askConfirm } from "@/design-system/confirm";
import { WorkspaceModes } from "@/features/fields/WorkspaceModes";
import { currentLang } from "@/lib/i18n";
import { toLngLat, zoomToSelection } from "./BimMap";
import {
  baseOf, boxOf, closeModel, discardEdits, moveBy, openFile, redoStep, remove, resetPlace, restore, rotateBy, scaleBy, select, setBase, setEditing, setPlace,
  setSize, undoStep, useBim,
} from "./store";
import "./bim.css";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const f = (v: number, d = 3) => (Math.abs(v) < 1e-9 ? "0" : v.toFixed(d).replace(/\.?0+$/, ""));

/** Three numbers (east, north, up) and an Apply, or Enter in any of them. */
function Triple({ label, value, onApply, step = 0.1, relative = false }: { label: string; value: [number, number, number]; onApply: (v: [number, number, number]) => void; step?: number; relative?: boolean }) {
  const [v, setV] = useState(value.map((x) => f(x)));
  const key = value.map((x) => f(x)).join("|");
  useEffect(() => { setV(value.map((x) => f(x))); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (how: "enter" | "blur") => {
    if (relative && how === "blur") return; // "by" amounts apply on Enter only: leaving the box must not move it again
    const n = v.map(Number) as [number, number, number];
    if (!n.every(Number.isFinite) || v.join("|") === key) return;
    onApply(n);
    if (relative) setV(value.map((x) => f(x)));
  };
  return (<>
    <span>{label}</span>
    {v.map((x, i) => (
      <input key={i} type="number" step={step} value={x} aria-label={`${label} ${["E", "N", "Up"][i]}`} onChange={(e) => setV(v.map((y, j) => (j === i ? e.target.value : y)))}
        onKeyDown={(e) => { if (e.key === "Enter") go("enter"); }} onBlur={() => go("blur")} />
    ))}
  </>);
}

export function ModelsPanel({ map }: { map: MlMap | null }) {
  const s = useBim();
  const inp = useRef<HTMLInputElement>(null);
  const [peek, setPeek] = useState(false);
  const [turn, setTurn] = useState("90");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => { void restore(); }, []);
  // the model comes into view when it opens
  const name = s.model?.name;
  useEffect(() => { if (name && map) setTimeout(() => zoomToSelection(map), 50); }, [name, map]); // eslint-disable-line react-hooks/exhaustive-deps

  const tree = useMemo(() => {
    const g = new Map<string, { id: number; name: string; cls: string }[]>();
    for (const el of s.model?.elements.values() ?? []) {
      const lv = String(el.attrs.Level ?? L("No level", "بدون مستوى"));
      if (!g.has(lv)) g.set(lv, []);
      g.get(lv)!.push({ id: el.id, name: String(el.attrs.Name ?? `#${el.id}`), cls: String(el.attrs["IFC class"] ?? "").replace(/^IFC/, "") });
    }
    return [...g.entries()];
  }, [s.model, s.rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const box = s.selected.length ? boxOf(s.selected) : null;
  const base = box ? baseOf(box) : null;
  const one = s.selected.length === 1 ? s.model?.elements.get(s.selected[0]) : null;
  const tris = s.selected.reduce((a, id) => a + (s.model?.elements.get(id)?.parts.reduce((b, p) => b + p.idx.length / 3, 0) ?? 0), 0);
  const ll = base && s.model ? toLngLat(base) : null;
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (s.model && !(await askConfirm(L(`Open ${file.name}? ${s.model.name} and its edits close.`, `فتح ${file.name}؟ سيُغلق ${s.model.name} وتعديلاته.`), { confirmLabel: L("Open", "فتح") }))) return;
    const c = map?.getCenter();
    await openFile(file, { lng: c?.lng ?? 0, lat: c?.lat ?? 0 });
  };

  return (
    <aside className="wx-explorer fl bm" aria-label={L("3D models", "النماذج ثلاثية الأبعاد")} data-sheet={peek ? "peek" : "open"} data-no-i18n>
      <button type="button" className="fl-grab" aria-label={peek ? "Expand panel" : "Collapse panel"} onClick={() => setPeek(!peek)}><span /></button>
      <header className="wx-explorer-head">
        <WorkspaceModes />
        <div className="row between">
          <div className="col" style={{ gap: 0 }}>
            <strong className="wx-explorer-title">{L("3D models", "النماذج ثلاثية الأبعاد")}</strong>
            <span className="subtle num">{s.model ? `${s.model.name} · ${s.model.elements.size} ${L("elements", "عنصر")}` : L("Farm buildings from IFC files", "مباني المزرعة من ملفات IFC")}</span>
          </div>
          <div className="row" style={{ gap: 4 }}>
            <button type="button" className="wx-icon-btn" title={L("Open an IFC file", "فتح ملف IFC")} aria-label={L("Open an IFC file", "فتح ملف IFC")} onClick={() => inp.current?.click()}><FileUp size={17} /></button>
            {s.model && <button type="button" className="wx-icon-btn" title={L("Close the model", "إغلاق النموذج")} aria-label={L("Close the model", "إغلاق النموذج")}
              onClick={async () => { if (await askConfirm(L("Close the model? Its edits saved in this browser are removed.", "إغلاق النموذج؟ ستُحذف تعديلاته المحفوظة في هذا المتصفح."), { confirmLabel: L("Close", "إغلاق") })) void closeModel(); }}><X size={17} /></button>}
          </div>
        </div>
      </header>
      <input ref={inp} type="file" accept=".ifc" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="wx-explorer-body bm-pad">
        {s.loading && <p className="bm-meta">{L("Reading the model…", "جارٍ قراءة النموذج…")}</p>}
        {s.error && <p className="bm-meta" role="alert" style={{ color: "var(--c-danger)" }}>{s.error}</p>}
        {!s.model && !s.loading && (
          <div className="bm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
            <Building2 size={26} aria-hidden />
            <b>{L("Open a building model", "افتح نموذج مبنى")}</b>
            <span>{L("An IFC file (sheds, stores, pump houses). It is placed where its site says, else at the map's centre.", "ملف IFC (مخازن، حظائر، غرف مضخات). يوضع حيث يحدد موقعه، وإلا في مركز الخريطة.")}</span>
            <Button variant="primary" icon={<FileUp size={16} />} onClick={() => inp.current?.click()}>{L("Open IFC", "فتح IFC")}</Button>
          </div>
        )}
        {s.model && (<>
          <div className="bm-card">
            <div className="bm-row">
              <span className="bm-meta grow">{s.model.georef.known ? L(`Placed by the file: ${f(s.model.georef.lat, 5)}, ${f(s.model.georef.lng, 5)}`, `موضوع حسب الملف: ${f(s.model.georef.lat, 5)}، ${f(s.model.georef.lng, 5)}`)
                : L("The file has no location: placed at the map's centre", "الملف بلا موقع: وُضع في مركز الخريطة")}</span>
            </div>
            <div className="bm-acts">
              <Button variant={s.editing ? "primary" : "secondary"} icon={<Pencil size={15} />} aria-pressed={s.editing} onClick={() => setEditing(!s.editing)}>{s.editing ? L("Editing", "وضع التحرير") : L("Edit model", "تحرير النموذج")}</Button>
              <button type="button" className="wx-icon-btn" title={L("Undo (Ctrl+Z)", "تراجع (Ctrl+Z)")} aria-label={L("Undo", "تراجع")} disabled={!s.canUndo} onClick={undoStep}><Undo2 size={17} /></button>
              <button type="button" className="wx-icon-btn" title={L("Redo (Ctrl+Y)", "إعادة (Ctrl+Y)")} aria-label={L("Redo", "إعادة")} disabled={!s.canRedo} onClick={redoStep}><Redo2 size={17} /></button>
            </div>
          </div>

          {s.selected.length > 0 && box && base && (
            <div className="bm-card" aria-label={L("Selection", "التحديد")}>
              <div className="bm-row"><b className="grow">{one ? String(one.attrs.Name ?? `#${one.id}`) : L(`${s.selected.length} elements`, `${s.selected.length} عناصر`)}</b>
                <button type="button" className="wx-icon-btn" aria-label={L("Clear the selection", "إلغاء التحديد")} title={L("Clear the selection (Esc)", "إلغاء التحديد (Esc)")} onClick={() => select([])}><X size={15} /></button></div>
              <dl className="bm-kv">
                {one && <><dt>{L("IFC class", "فئة IFC")}</dt><dd>{String(one.attrs["IFC class"] ?? "—")}</dd><dt>{L("Level", "المستوى")}</dt><dd>{String(one.attrs.Level ?? "—")}</dd></>}
                <dt>{L("Geometry", "الهندسة")}</dt><dd className="num">{L(`${Math.round(tris)} triangles`, `${Math.round(tris)} مثلث`)}</dd>
                {ll && <><dt>{L("Base point", "نقطة القاعدة")}</dt><dd className="num" dir="ltr">{ll[1].toFixed(6)}, {ll[0].toFixed(6)} (WGS 84)</dd></>}
              </dl>
              {s.editing && (<>
                <p className="bm-h">{L("East · North · Up, metres", "شرق · شمال · أعلى، بالمتر")}</p>
                <div className="bm-grid" dir="ltr">
                  <Triple label={L("Position", "الموضع")} value={[base.x, -base.z, base.y]} onApply={([e, n, u]) => setBase(s.selected, e, n, u)} />
                  <Triple label={L("Size", "الحجم")} value={[box.max[0] - box.min[0], box.max[2] - box.min[2], box.max[1] - box.min[1]]} onApply={([e, n, u]) => setSize(s.selected, e, n, u)} />
                  <Triple relative label={L("Move by", "تحريك بمقدار")} value={[0, 0, 0]} onApply={([e, n, u]) => moveBy(s.selected, e, n, u)} />
                  <Triple relative label={L("Scale ×", "تكبير ×")} value={[1, 1, 1]} step={0.05} onApply={([e, n, u]) => scaleBy(s.selected, e, n, u)} />
                </div>
                <div className="bm-row">
                  <label className="bm-meta" htmlFor="bm-turn">{L("Turn (°)", "تدوير (°)")}</label>
                  <input id="bm-turn" className="input" style={{ width: 80, height: 30, direction: "ltr" }} type="number" value={turn} onChange={(e) => setTurn(e.target.value)} />
                  <Button size="sm" onClick={() => rotateBy(s.selected, Number(turn) || 0)}>{L("Turn", "تدوير")}</Button>
                  <span className="grow" />
                  <Button size="sm" variant="ghost" onClick={() => remove(s.selected)}>{L("Delete", "حذف")}</Button>
                </div>
              </>)}
              {one && (
                <details>
                  <summary className="bm-meta">{L("All attributes", "كل الخصائص")}</summary>
                  <dl className="bm-kv">{Object.entries(one.attrs).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{String(v ?? "—")}</dd></Fragment>)}</dl>
                </details>
              )}
            </div>
          )}

          {s.editing && (
            <div className="bm-card" aria-label={L("Whole model", "النموذج كاملاً")}>
              <b>{L("Whole model", "النموذج كاملاً")}</b>
              <div className="bm-grid" dir="ltr">
                <Triple relative label={L("Move by", "تحريك بمقدار")} value={[0, 0, 0]} onApply={([e, n, u]) => setPlace({ ...s.place, tx: s.place.tx + e, ty: s.place.ty + n, u: s.place.u + u })} />
              </div>
              <div className="bm-acts">
                <Button size="sm" onClick={() => setPlace({ ...s.place, th: s.place.th + Math.PI / 2 })}>{L("Turn 90°", "تدوير 90°")}</Button>
                <Button size="sm" variant="ghost" disabled={!s.place.th && !s.place.tx && !s.place.ty && !s.place.u} onClick={resetPlace}>{L("Back to the file's place", "العودة لموضع الملف")}</Button>
                <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(L("Discard every edit and go back to the file?", "تجاهل كل التعديلات والعودة إلى الملف؟"), { confirmLabel: L("Discard", "تجاهل") })) discardEdits(); }}>{L("Discard edits", "تجاهل التعديلات")}</Button>
              </div>
            </div>
          )}

          <p className="bm-h">{L("Elements", "العناصر")}</p>
          <ul className="bm-tree" aria-label={L("Model tree", "شجرة النموذج")}>
            {tree.map(([lv, els]) => (
              <li key={lv}>
                <button type="button" className="bm-level" aria-expanded={open[lv] !== false} onClick={() => setOpen({ ...open, [lv]: open[lv] === false })}>{open[lv] === false ? "▸" : "▾"} {lv}<small>{els.length}</small></button>
                {open[lv] !== false && (
                  <ul className="bm-tree" style={{ paddingInlineStart: 12 }}>
                    {els.map((e) => (
                      <li key={e.id}><button type="button" aria-pressed={s.selected.includes(e.id)} onClick={(ev) => select([e.id], ev.shiftKey || ev.ctrlKey || ev.metaKey ? "toggle" : "new")}>
                        {e.name}<small>{e.cls}</small></button></li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {s.selected.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => zoomToSelection(map)}>{L("Zoom to the selection (F)", "تكبير إلى التحديد (F)")}</button>}
        </>)}
      </div>
    </aside>
  );
}
