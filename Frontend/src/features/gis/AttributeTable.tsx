import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, Trash2, X, ZoomIn } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { type GisField, type GisLayer, touchLayer } from "./store";

type Row = { id: string; source_id: string; has_geometry: boolean; bbox: [number, number, number, number] | null; props: Record<string, unknown> };
type Page = { total: number; count: number; rows: Row[]; fields: GisField[] };
const PAGE = 100;

/**
 * Every field of every feature: search, sort by any column, page through, zoom to a feature, edit a value in place
 * (double-click a cell; typed — numbers stay numbers), delete a feature. Respects the layer's filter (switchable).
 */
export function AttributeTable({ layer, canWrite, onZoom, onClose }: { layer: GisLayer; canWrite: boolean; onZoom: (b: [number, number, number, number]) => void; onClose: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [qq, setQq] = useState("");
  const [sort, setSort] = useState<{ field: string; desc: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const [filtered, setFiltered] = useState(true);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState<{ row: string; field: string; value: string } | null>(null);
  const seq = useRef(0);

  useEffect(() => { const t = window.setTimeout(() => { setQq(q); setOffset(0); }, 250); return () => window.clearTimeout(t); }, [q]);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    const qs = new URLSearchParams({ offset: String(offset), limit: String(PAGE), q: qq, filtered: String(filtered), ...(sort ? { sort: sort.field, desc: String(sort.desc) } : {}) });
    try {
      const p = await api<Page>(`/gis/layers/${layer.id}/table?${qs}`);
      if (n === seq.current) setPage(p);
    } catch (e) { toast((e as Error).message, true); } finally { if (n === seq.current) setLoading(false); }
  }, [layer.id, offset, qq, sort, filtered, toast]);
  useEffect(() => { void load(); }, [load, layer.updated_at]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !edit) { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [onClose, edit]);

  const fields = page?.fields ?? layer.schema;
  const save = async () => {
    if (!edit) return;
    const row = page?.rows.find((r) => r.id === edit.row);
    const before = row?.props[edit.field];
    if (row && String(before ?? "") === edit.value) { setEdit(null); return; }
    try {
      const res = await api<{ props: Record<string, unknown> }>(`/gis/features/${edit.row}`, { method: "PATCH", body: { props: { [edit.field]: edit.value } } });
      setPage((p) => p && { ...p, rows: p.rows.map((r) => (r.id === edit.row ? { ...r, props: res.props } : r)) });
      setEdit(null);
      touchLayer(layer.id);
    } catch (e) { toast((e as Error).message, true); }
  };
  const remove = async (r: Row) => {
    try {
      await api(`/gis/features/${r.id}`, { method: "DELETE" });
      setPage((p) => p && { ...p, total: p.total - 1, rows: p.rows.filter((x) => x.id !== r.id) });
      touchLayer(layer.id);
      toast(`Feature ${r.source_id || ""} deleted`);
    } catch (e) { toast((e as Error).message, true); }
  };
  const total = page?.total ?? 0;

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-wide at-modal" role="dialog" aria-modal="true" aria-label={`Attribute table · ${layer.name}`}>
        <header className="at-head">
          <h2>{layer.name}<small>{total.toLocaleString()}{total !== layer.feature_count ? ` of ${layer.feature_count.toLocaleString()}` : ""} {layer.kind === "table" ? "rows" : "features"}</small></h2>
          <button type="button" className="at-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="at-tools">
          <label className="at-search"><Search size={15} aria-hidden /><input value={q} placeholder="Search all fields" onChange={(e) => setQ(e.target.value)} aria-label="Search" /></label>
          {layer.filter?.rules?.length ? (
            <label className="at-check"><input type="checkbox" checked={filtered} onChange={(e) => { setFiltered(e.target.checked); setOffset(0); }} /> Only filtered features</label>
          ) : null}
          {loading && <span className="spinner" aria-label="Loading" />}
        </div>
        <div className="at-scroll">
          <table className="at-table">
            <thead>
              <tr>
                <th className="at-sticky">ID</th>
                {fields.map((f) => (
                  <th key={f.name} aria-sort={sort?.field === f.name ? (sort.desc ? "descending" : "ascending") : "none"}>
                    <button type="button" onClick={() => { setSort((s) => (s?.field === f.name ? (s.desc ? null : { field: f.name, desc: true }) : { field: f.name, desc: false })); setOffset(0); }}>
                      <span>{f.alias || f.name}{f.autofill && <i className="at-auto" title="Used for auto-fill">A</i>}</span>
                      <small>{f.type}</small>
                      {sort?.field === f.name && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                    </button>
                  </th>
                ))}
                <th className="at-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {(page?.rows ?? []).map((r) => (
                <tr key={r.id}>
                  <td className="at-sticky num">{r.source_id}</td>
                  {fields.map((f) => {
                    const v = r.props[f.name];
                    const editing = edit?.row === r.id && edit.field === f.name;
                    return (
                      <td key={f.name} className={f.type === "integer" || f.type === "double" ? "num at-num" : undefined}
                        onDoubleClick={() => canWrite && setEdit({ row: r.id, field: f.name, value: v == null ? "" : String(v) })}>
                        {editing ? (
                          <input autoFocus className="at-edit" value={edit.value} aria-label={`Edit ${f.alias || f.name}`}
                            inputMode={f.type === "integer" || f.type === "double" ? "decimal" : undefined}
                            onChange={(e) => setEdit({ ...edit, value: e.target.value })} onBlur={() => void save()}
                            onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") { e.stopPropagation(); setEdit(null); } }} />
                        ) : v == null || v === "" ? <span className="at-null">—</span> : String(v)}
                      </td>
                    );
                  })}
                  <td className="at-actions">
                    <button type="button" title="Zoom to feature" aria-label="Zoom to feature" disabled={!r.bbox} onClick={() => { if (r.bbox) { const [a, b, c, d] = r.bbox; const p = 0.0006; onZoom([a - p, b - p, c + p, d + p]); } }}><ZoomIn size={14} /></button>
                    {canWrite && <button type="button" title="Delete feature" aria-label="Delete feature" onClick={() => void remove(r)}><Trash2 size={14} /></button>}
                  </td>
                </tr>
              ))}
              {page && !page.rows.length && <tr><td colSpan={fields.length + 2} className="at-empty">No features{q ? " match your search" : ""}.</td></tr>}
            </tbody>
          </table>
        </div>
        <footer className="at-foot">
          {canWrite && <span className="at-tip">Double-click a cell to edit it</span>}
          <span className="num">{total ? `${offset + 1}–${Math.min(offset + PAGE, total)} of ${total.toLocaleString()}` : ""}</span>
          <button type="button" aria-label="Previous page" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PAGE))}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Next page" disabled={offset + PAGE >= total} onClick={() => setOffset((o) => o + PAGE)}><ChevronRight size={16} /></button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
