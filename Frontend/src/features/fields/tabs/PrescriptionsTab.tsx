import { Download, Plus, Sprout, SprayCan, Trash2, Wheat } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Empty, Field, Input, Modal, Select, Spinner, useToast } from "@/design-system/components";
import { zoneColor } from "@/gis/mapStyle";
import { api, download, type FieldT, type Prescription, type Product, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, ha, num, titleCase } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { useWorkspace } from "../workspace";
import { zoneName } from "./ZonesTab";

const KINDS = [
  { id: "planting", label: "Planting", icon: Sprout, unit: "seeds/ha", rate: 70000, product: "Seed" },
  { id: "fertilizer", label: "Fertiliser application", icon: Wheat, unit: "kg/ha", rate: 150, product: "Fertiliser" },
  { id: "crop_protection", label: "Crop protection", icon: SprayCan, unit: "l/ha", rate: 1.5, product: "Product" },
  { id: "multiple", label: "Multiple inputs", icon: Plus, unit: "kg/ha", rate: 100, product: "Input" },
] as const;

export function PrescriptionsTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const list = useApi<Prescription[]>(`/fields/${field.id}/prescriptions`);
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`);
  const [creating, setCreating] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const detail = useApi<Prescription>(sel ? `/prescriptions/${sel}` : null);

  useEffect(() => {
    const p = detail.data;
    const zm = zms.data?.find((z) => z.id === p?.zone_map_id);
    if (!p?.geojson || !zm) return;
    setLayers({ zones: { fc: p.geojson, n: zm.n_zones }, legend: { title: `${p.name} · ${p.products[0].name}`, items: zm.zones.map((z) => ({ color: zoneColor(z.zone_class, zm.n_zones), label: `${zoneName(z.zone_class, zm.n_zones)} · ${num(p.products[0].rates[String(z.zone_class)] ?? p.products[0].standard_rate, 0)} ${p.products[0].unit}` })) } });
    return () => setLayers({ zones: null, legend: null });
  }, [detail.data, zms.data, setLayers]);

  const exp = async (p: Prescription, fmt: "shp" | "geojson") => {
    try { await download(`/prescriptions/${p.id}/export?format=${fmt}`, `${p.name}.${fmt === "shp" ? "zip" : "geojson"}`); toast("Task map exported · 2 credits"); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const remove = async (p: Prescription) => {
    if (!confirm(`Delete prescription “${p.name}”?`)) return;
    await api(`/prescriptions/${p.id}`, { method: "DELETE" });
    setSel(null); list.reload();
  };

  if (list.loading || zms.loading) return <Spinner />;
  return (
    <>
      <div className="row between">
        <h3>Prescription maps</h3>
        {can("prescriptions:write") && <Button size="sm" variant="primary" icon={<Plus size={15} />} disabled={!zms.data?.length} onClick={() => setCreating(true)}>Prescription map</Button>}
      </div>
      {!zms.data?.length && <Empty icon={<Sprout size={28} />} title="Build zones first" text="Prescription maps assign a rate to each productivity zone. Create a zone map in the Productivity tab." />}
      {!!zms.data?.length && !list.data?.length && <Empty icon={<Sprout size={28} />} title="No prescriptions yet" text="Create a variable-rate planting, fertiliser or crop-protection map and export it to your terminal." />}
      <div className="col gap-3">
        {list.data?.map((p) => {
          const k = KINDS.find((x) => x.id === p.kind) ?? KINDS[3];
          return (
            <div key={p.id} className={`rx-card card-hover`} style={sel === p.id ? { borderColor: "var(--accent)" } : undefined} onClick={() => setSel(p.id)}>
              <div className="row between"><span className="row subtle"><k.icon size={14} /> {date(p.application_date ?? p.created_at)}</span><Badge>{titleCase(p.kind)}</Badge></div>
              <h3>{p.name}</h3>
              {p.summary.products.map((s) => (
                <div key={s.name} className="row between subtle num">
                  <span>{s.name}: {num(s.total, 0)} {s.unit.split("/")[0]} total</span>
                  <span style={{ color: s.difference >= 0 ? "var(--accent-strong)" : "var(--c-danger)" }}>{s.difference >= 0 ? "−" : "+"}{num(Math.abs(s.difference), 0)} vs flat ({num(Math.abs(s.difference_pct), 1)}%)</span>
                </div>
              ))}
              {sel === p.id && (
                <div className="row wrap" style={{ marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="primary" icon={<Download size={14} />} onClick={() => exp(p, "shp")}>Shapefile</Button>
                  <Button size="sm" icon={<Download size={14} />} onClick={() => exp(p, "geojson")}>GeoJSON</Button>
                  {can("prescriptions:write") && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => remove(p)}>Delete</Button>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {creating && zms.data && <RxModal field={field} zoneMaps={zms.data} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); list.reload(); setSel(p.id); toast("Prescription created"); }} />}
    </>
  );
}

function RxModal({ field, zoneMaps, onClose, onCreated }: { field: FieldT; zoneMaps: ZoneMapT[]; onClose: () => void; onCreated: (p: Prescription) => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("planting");
  const [zmId, setZmId] = useState(zoneMaps[0].id);
  const zm = zoneMaps.find((z) => z.id === zmId)!;
  const k = KINDS.find((x) => x.id === kind)!;
  const mk = (): Product => ({ name: k.product, unit: k.unit, standard_rate: k.rate, rates: Object.fromEntries(zm.zones.map((z) => [String(z.zone_class), k.rate])) });
  const [products, setProducts] = useState<Product[]>([mk()]);
  const [name, setName] = useState("");
  const [appDate, setAppDate] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setProducts([mk()]); }, [kind, zmId]); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = (i: number, patch: Partial<Product>) => setProducts(products.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const totals = products.map((p) => {
    const t = zm.zones.reduce((s, z) => s + z.area_ha * (p.rates[String(z.zone_class)] ?? p.standard_rate), 0);
    const flat = zm.zones.reduce((s, z) => s + z.area_ha, 0) * p.standard_rate;
    return { t, flat };
  });
  const save = async () => {
    setBusy(true);
    try { onCreated(await api<Prescription>(`/fields/${field.id}/prescriptions`, { body: { zone_map_id: zmId, name: name || k.label, kind, products, application_date: appDate || null } })); }
    catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };

  return (
    <Modal wide title="Prescription map" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Create</Button></>}>
      <div className="grid grid-4">
        {KINDS.map((x) => (
          <button key={x.id} className="card card-hover col" style={{ alignItems: "center", padding: 14, borderColor: kind === x.id ? "var(--c-navy-700)" : undefined, borderWidth: kind === x.id ? 2 : 1, background: kind === x.id ? "var(--surface-sunken)" : undefined }} onClick={() => setKind(x.id)}>
            <x.icon size={20} /><span style={{ fontSize: 12.5, fontWeight: 600 }}>{x.label}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-3">
        <Field label="Source data"><Select value={zmId} onChange={(e) => setZmId(e.target.value)} options={zoneMaps.map((z) => ({ value: z.id, label: `${z.name} (${z.n_zones} zones)` }))} /></Field>
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={k.label} /></Field>
        <Field label="Application date"><Input type="date" value={appDate} onChange={(e) => setAppDate(e.target.value)} /></Field>
      </div>
      {products.map((p, i) => (
        <div key={i} className="card-flat col gap-3">
          <div className="grid grid-3">
            <Field label="Product / hybrid"><Input value={p.name} onChange={(e) => upd(i, { name: e.target.value })} /></Field>
            <Field label="Standard rate"><Input type="number" min={0} value={p.standard_rate} onChange={(e) => upd(i, { standard_rate: Number(e.target.value) })} /></Field>
            <Field label="Unit"><Input value={p.unit} onChange={(e) => upd(i, { unit: e.target.value })} /></Field>
          </div>
          {zm.zones.map((z) => (
            <div key={z.zone_class} className="zone-row" style={{ gridTemplateColumns: "16px 1fr 90px 140px" }}>
              <span className="zone-swatch" style={{ background: zoneColor(z.zone_class, zm.n_zones) }} />
              <span>{zoneName(z.zone_class, zm.n_zones)}</span>
              <span className="num subtle">{ha(z.area_ha)}</span>
              <Input type="number" min={0} value={p.rates[String(z.zone_class)] ?? p.standard_rate} onChange={(e) => upd(i, { rates: { ...p.rates, [String(z.zone_class)]: Number(e.target.value) } })} aria-label={`Rate zone ${z.zone_class}`} />
            </div>
          ))}
          <div className="row between num">
            <b>{num(totals[i].t, 0)} {p.unit.split("/")[0]} in total</b>
            <span className={totals[i].flat - totals[i].t >= 0 ? "" : "muted"} style={{ color: totals[i].flat - totals[i].t >= 0 ? "var(--accent-strong)" : undefined }}>
              {totals[i].flat - totals[i].t >= 0 ? `${num(totals[i].flat - totals[i].t, 0)} less than flat-rate` : `${num(totals[i].t - totals[i].flat, 0)} more than flat-rate`}
            </span>
          </div>
          {products.length > 1 && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setProducts(products.filter((_, j) => j !== i))}>Remove product</Button>}
        </div>
      ))}
      {kind === "multiple" && products.length < 8 && <Button size="sm" icon={<Plus size={14} />} onClick={() => setProducts([...products, { ...mk(), name: `Input ${products.length + 1}` }])}>Add input</Button>}
    </Modal>
  );
}
