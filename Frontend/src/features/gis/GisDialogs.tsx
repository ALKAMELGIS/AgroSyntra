import { Check, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { type GisField, type GisFilter, type GisLayer, type GisRule, type GisStyle, patchLayer, SOURCE_LABEL, SWATCHES, SYMBOLS } from "./store";

/* ------------------------------------------------------------------ style: color · symbol · transparency (live) */

export function StyleDialog({ layer, section, onClose }: { layer: GisLayer; section: "color" | "symbol" | "transparency"; onClose: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<GisStyle>({ ...layer.style });
  const timer = useRef<number>(0);
  const change = (p: Partial<GisStyle>) => {
    setS((cur) => ({ ...cur, ...p }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => patchLayer(layer.id, { style: p }).catch((e) => toast((e as Error).message, true)), 180);
  };
  const raster = layer.kind === "raster";
  const point = layer.geometry_type === "Point" || layer.geometry_type === "mixed";
  const area = layer.geometry_type === "Polygon" || layer.geometry_type === "mixed";
  const title = section === "color" ? "Change color" : section === "symbol" ? (point ? "Change symbol" : "Line & outline") : "Transparency";
  return (
    <Modal title={`${title} · ${layer.name}`} onClose={onClose} footer={<Button variant="primary" icon={<Check size={15} />} onClick={onClose}>Done</Button>}>
      {!raster && (section === "color" || section === "symbol") && (
        <div className="gd-sec">
          <span className="gd-label">Color</span>
          <div className="gd-swatches" role="radiogroup" aria-label="Color">
            {SWATCHES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={s.color?.toLowerCase() === c.toLowerCase()} aria-label={c} style={{ background: c }}
                onClick={() => change({ color: c, stroke: c })} />
            ))}
            <label className="gd-custom" title="Any color"><input type="color" value={s.color || "#2E90FA"} onChange={(e) => change({ color: e.target.value, stroke: e.target.value })} /><Plus size={14} /></label>
          </div>
          {area && section === "color" && (
            <label className="gd-range"><span>Fill</span>
              <input type="range" min={0} max={1} step={0.05} value={s.fill_opacity ?? 0.28} onChange={(e) => change({ fill_opacity: Number(e.target.value) })} />
              <b className="num">{Math.round((s.fill_opacity ?? 0.28) * 100)}%</b></label>
          )}
        </div>
      )}
      {!raster && section === "symbol" && point && (
        <div className="gd-sec">
          <span className="gd-label">Symbol</span>
          <div className="gd-symbols" role="radiogroup" aria-label="Symbol">
            {SYMBOLS.map((sym) => (
              <button key={sym.id} type="button" role="radio" aria-checked={s.symbol === sym.id} onClick={() => change({ symbol: sym.id })}>
                <i className={`gl-sym gl-sym--${sym.id}`} style={{ color: s.color }} aria-hidden /><span>{sym.label}</span>
              </button>
            ))}
          </div>
          <label className="gd-range"><span>Size</span>
            <input type="range" min={4} max={28} step={1} value={s.size ?? 9} onChange={(e) => change({ size: Number(e.target.value) })} />
            <b className="num">{s.size ?? 9}px</b></label>
        </div>
      )}
      {!raster && section === "symbol" && !point && (
        <div className="gd-sec">
          <label className="gd-range"><span>Width</span>
            <input type="range" min={0.5} max={8} step={0.5} value={s.width ?? 1.5} onChange={(e) => change({ width: Number(e.target.value) })} />
            <b className="num">{s.width ?? 1.5}px</b></label>
        </div>
      )}
      {(section === "transparency" || raster) && (
        <div className="gd-sec">
          <label className="gd-range"><span>Transparency</span>
            <input type="range" min={0} max={0.95} step={0.05} value={1 - (s.opacity ?? 1)} onChange={(e) => change({ opacity: Math.round((1 - Number(e.target.value)) * 100) / 100 })} />
            <b className="num">{Math.round((1 - (s.opacity ?? 1)) * 100)}%</b></label>
          <p className="gd-hint">0% is fully visible; the map updates as you drag.</p>
        </div>
      )}
      {!raster && section !== "transparency" && (
        <div className="gd-sec">
          <span className="gd-label">Labels</span>
          <select className="input" value={s.label_field ?? ""} onChange={(e) => change({ label_field: e.target.value })} aria-label="Label field">
            <option value="">No labels</option>
            {layer.schema.map((f) => <option key={f.name} value={f.name}>{f.alias || f.name}</option>)}
          </select>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ properties: general · fields · edit */

const TYPE_LABEL: Record<string, string> = { string: "Text", integer: "Integer", double: "Decimal", date: "Date", boolean: "Yes / no" };

export function PropertiesDialog({ layer, tab: initial, canWrite, onClose }: { layer: GisLayer; tab: "general" | "fields" | "edit"; canWrite: boolean; onClose: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"general" | "fields">(initial === "general" ? "general" : "fields");
  const editing = initial === "edit" && canWrite;
  const [name, setName] = useState(layer.name);
  const [idField, setIdField] = useState(layer.id_field);
  const [schema, setSchema] = useState<GisField[]>(layer.schema.map((f) => ({ ...f })));
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState<{ field: string; distinct: number; values: { value: string; count: number }[] } | null>(null);
  const dirty = name.trim() !== layer.name || idField !== layer.id_field || JSON.stringify(schema) !== JSON.stringify(layer.schema);
  const save = async () => {
    setSaving(true);
    try {
      await patchLayer(layer.id, { name: name.trim() || layer.name, id_field: idField, schema: schema.map(({ name: n, alias, autofill }) => ({ name: n, alias, autofill })) });
      toast("Layer saved");
      onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setSaving(false); }
  };
  const showValues = async (f: string) => {
    if (values?.field === f) { setValues(null); return; }
    try { setValues(await api(`/gis/layers/${layer.id}/values?field=${encodeURIComponent(f)}`)); } catch (e) { toast((e as Error).message, true); }
  };
  const b = layer.bbox;
  const meta = layer.meta as Record<string, string | Record<string, string> | undefined>;
  return (
    <Modal wide title={`${editing ? "Edit layer" : "Layer properties"} · ${layer.name}`} onClose={onClose}
      footer={editing ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>Save</Button></> : undefined}>
      <div className="gd-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "general"} onClick={() => setTab("general")}>General</button>
        <button type="button" role="tab" aria-selected={tab === "fields"} onClick={() => setTab("fields")} disabled={layer.kind === "raster"}>Fields ({layer.schema.length})</button>
      </div>
      {tab === "general" ? (
        <dl className="gd-props">
          <dt>Name</dt><dd>{editing ? <input className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} aria-label="Layer name" /> : layer.name}</dd>
          <dt>Type</dt><dd>{layer.kind === "raster" ? "Map service (image)" : layer.kind === "table" ? "Table (no geometry)" : `Features · ${layer.geometry_type || "—"}`}</dd>
          <dt>Source</dt><dd>{SOURCE_LABEL[layer.source_type] ?? layer.source_type} · <span className="gd-break">{layer.source_name}</span></dd>
          {layer.source_layer && <><dt>Source layer</dt><dd>{layer.source_layer}</dd></>}
          {layer.kind !== "raster" && <><dt>Features</dt><dd className="num">{layer.feature_count.toLocaleString()}{layer.filter?.rules?.length ? ` · filter: ${layer.filter.rules.length} rule(s)` : ""}</dd></>}
          {typeof meta.crs === "string" && <><dt>Original CRS</dt><dd>{meta.crs} → shown in WGS 84</dd></>}
          {b && <><dt>Extent</dt><dd className="num">{b.map((v) => v.toFixed(5)).join(", ")}</dd></>}
          {layer.kind !== "raster" && (
            <><dt>Feature ID field</dt><dd>{editing ? (
              <select className="input" value={idField} onChange={(e) => setIdField(e.target.value)} aria-label="Feature ID field">
                <option value="">(order in the source)</option>
                {layer.schema.map((f) => <option key={f.name} value={f.name}>{f.alias || f.name}</option>)}
              </select>) : (layer.id_field || "order in the source")}
              <small className="gd-hint">Original ids are kept on import, export and update.</small></dd></>
          )}
          {typeof meta.service_title === "string" && <><dt>Service</dt><dd>{meta.service_title}</dd></>}
        </dl>
      ) : (
        <div className="gd-fields">
          <table>
            <thead><tr><th>Field</th><th>Alias</th><th>Type</th><th title="Offer this field when filling in data automatically">Auto-fill</th><th /></tr></thead>
            <tbody>
              {schema.map((f, i) => (
                <tr key={f.name}>
                  <td><code>{f.name}</code>{f.name === layer.id_field && <span className="gd-badge">ID</span>}</td>
                  <td>{editing ? <input className="input" value={f.alias} maxLength={120} aria-label={`Alias of ${f.name}`}
                    onChange={(e) => setSchema((s) => s.map((x, k) => (k === i ? { ...x, alias: e.target.value } : x)))} /> : f.alias}</td>
                  <td>{TYPE_LABEL[f.type] ?? f.type}</td>
                  <td><input type="checkbox" checked={f.autofill} disabled={!editing} aria-label={`Use ${f.name} for auto-fill`}
                    onChange={(e) => setSchema((s) => s.map((x, k) => (k === i ? { ...x, autofill: e.target.checked } : x)))} /></td>
                  <td><button type="button" className="gd-link" onClick={() => void showValues(f.name)}>{values?.field === f.name ? "Hide values" : "Values"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {values && (
            <div className="gd-values">
              <b>{values.field}</b> · {values.distinct.toLocaleString()} distinct value{values.distinct === 1 ? "" : "s"}
              <ul>{values.values.slice(0, 30).map((v) => <li key={v.value}><span>{v.value}</span><small className="num">{v.count}</small></li>)}</ul>
            </div>
          )}
          {!editing && canWrite && <p className="gd-hint">Use “Edit layer” in the layer menu to change aliases, the ID field or the auto-fill fields.</p>}
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ filter */

const OPS: { id: string; label: string; needs: boolean }[] = [
  { id: "=", label: "is", needs: true }, { id: "!=", label: "is not", needs: true }, { id: "contains", label: "contains", needs: true },
  { id: "starts", label: "starts with", needs: true }, { id: ">", label: ">", needs: true }, { id: ">=", label: "≥", needs: true },
  { id: "<", label: "<", needs: true }, { id: "<=", label: "≤", needs: true }, { id: "in", label: "is one of (a, b, c)", needs: true },
  { id: "empty", label: "is empty", needs: false }, { id: "not_empty", label: "is not empty", needs: false },
];

export function FilterDialog({ layer, onClose }: { layer: GisLayer; onClose: () => void }) {
  const toast = useToast();
  const [match, setMatch] = useState<"all" | "any">(layer.filter?.match === "any" ? "any" : "all");
  const [rules, setRules] = useState<GisRule[]>(layer.filter?.rules?.length ? layer.filter.rules.map((r) => ({ ...r })) : [{ field: layer.schema[0]?.name ?? "", op: "=", value: "" }]);
  const [hint, setHint] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    for (const r of rules) if (r.field && !hint[r.field]) {
      api<{ values: { value: string }[] }>(`/gis/layers/${layer.id}/values?field=${encodeURIComponent(r.field)}`)
        .then((v) => setHint((h) => ({ ...h, [r.field]: v.values.map((x) => x.value) }))).catch(() => undefined);
    }
  }, [rules, layer.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = async (f: GisFilter) => {
    setSaving(true);
    try {
      await patchLayer(layer.id, { filter: f });
      const t = await api<{ total: number }>(`/gis/layers/${layer.id}/table?limit=1`);
      setCount(t.total);
      toast(f.rules?.length ? `${t.total.toLocaleString()} of ${layer.feature_count.toLocaleString()} features shown` : "Filter cleared");
      onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setSaving(false); }
  };
  const types = useMemo(() => Object.fromEntries(layer.schema.map((f) => [f.name, f.type])), [layer.schema]);
  return (
    <Modal title={`Filter · ${layer.name}`} onClose={onClose}
      footer={<>
        {layer.filter?.rules?.length ? <Button onClick={() => void apply({ match: "all", rules: [] })} disabled={saving}>Clear filter</Button> : null}
        <Button variant="primary" loading={saving} onClick={() => void apply({ match, rules: rules.filter((r) => r.field) })}>Apply</Button>
      </>}>
      <div className="gd-match">Show features that match
        <select className="input" value={match} onChange={(e) => setMatch(e.target.value as "all" | "any")} aria-label="Match">
          <option value="all">all rules</option><option value="any">any rule</option>
        </select>
      </div>
      <div className="gd-rules">
        {rules.map((r, i) => {
          const op = OPS.find((o) => o.id === r.op);
          return (
            <div key={i} className="gd-rule">
              <select className="input" value={r.field} aria-label="Field" onChange={(e) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, field: e.target.value } : x)))}>
                {layer.schema.map((f) => <option key={f.name} value={f.name}>{f.alias || f.name}</option>)}
              </select>
              <select className="input" value={r.op} aria-label="Condition" onChange={(e) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, op: e.target.value } : x)))}>
                {OPS.filter((o) => types[r.field] === "double" || types[r.field] === "integer" || types[r.field] === "date" || !["<", "<=", ">", ">="].includes(o.id))
                  .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              {op?.needs !== false ? (
                <>
                  <input className="input" value={r.value ?? ""} list={`gd-vals-${i}`} aria-label="Value" placeholder="Value"
                    inputMode={types[r.field] === "integer" || types[r.field] === "double" ? "decimal" : undefined}
                    onChange={(e) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} />
                  <datalist id={`gd-vals-${i}`}>{(hint[r.field] ?? []).slice(0, 50).map((v) => <option key={v} value={v} />)}</datalist>
                </>
              ) : <span />}
              <button type="button" className="gd-x" aria-label="Remove rule" onClick={() => setRules((rs) => rs.filter((_, k) => k !== i))}><X size={14} /></button>
            </div>
          );
        })}
      </div>
      <button type="button" className="gd-link" onClick={() => setRules((rs) => [...rs, { field: layer.schema[0]?.name ?? "", op: "=", value: "" }])}><Plus size={14} /> Add rule</button>
      {count != null && <p className="gd-hint num">{count} features match</p>}
    </Modal>
  );
}
