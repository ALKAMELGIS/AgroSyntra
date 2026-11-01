import { ArrowUpRight, Shield, Sprout, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/design-system/components";
import type { FieldT, Observation, ZoneMapT } from "@/lib/api";
import { ha, num } from "@/lib/format";
import { CropSelect } from "../crops";
import { zoneName } from "./ZonesTab";

type ZoneAgg = { cls: number; name: string; area: number; share: number; rel: number | null };
export type VraInfo = {
  pct: number; label: string; diverseHa: number | null; diffPct: number | null; zones: ZoneAgg[]; source: "zones" | "ndvi"; note: string;
};

/**
 * How much a variable-rate application can pay off on this field. From the productivity zone map when there is one
 * (spread between zone means + area that deviates > 5 % from the field mean); otherwise from the spread of the
 * latest clear NDVI image (P10–P90 relative to the mean), with three equal-area zones as OneSoil does.
 */
export function vraPotential(field: FieldT, zm: ZoneMapT | undefined, latest: Observation | null): VraInfo | null {
  const potential = (diff: number) => Math.max(0, Math.min(100, Math.round((diff / 15) * 100)));
  const label = (p: number) => (p >= 70 ? "Excellent VRA potential" : p >= 40 ? "Good VRA potential" : "Low VRA potential");
  if (zm && zm.zones.some((z) => z.mean_value != null)) {
    const by = new Map<number, { area: number; sum: number }>();
    for (const z of zm.zones) {
      if (z.mean_value == null) continue;
      const a = by.get(z.zone_class) ?? { area: 0, sum: 0 };
      a.area += z.area_ha; a.sum += z.mean_value * z.area_ha;
      by.set(z.zone_class, a);
    }
    const total = [...by.values()].reduce((s, v) => s + v.area, 0) || 1;
    const mean = [...by.values()].reduce((s, v) => s + v.sum, 0) / total;
    const cls = [...by.entries()].sort((a, b) => b[0] - a[0]).map(([c, v]) => ({ cls: c, m: v.sum / v.area, area: v.area }));
    const diff = mean ? ((Math.max(...cls.map((c) => c.m)) - Math.min(...cls.map((c) => c.m))) / Math.abs(mean)) * 100 : 0;
    const diverse = cls.filter((c) => mean && Math.abs(c.m - mean) / Math.abs(mean) > 0.05).reduce((s, c) => s + c.area, 0);
    const p = potential(diff);
    return {
      pct: p, label: label(p), diverseHa: diverse, diffPct: diff, source: "zones", note: `Based on the productivity map “${zm.name}”.`,
      zones: cls.map((c) => ({ cls: c.cls, name: zoneName(c.cls, zm.n_zones), area: c.area, share: (c.area / total) * 100, rel: mean ? ((c.m - mean) / Math.abs(mean)) * 100 : null })),
    };
  }
  if (latest?.mean && latest.p10 != null && latest.p90 != null) {
    const diff = ((latest.p90 - latest.p10) / Math.abs(latest.mean)) * 100;
    const p = potential(diff);
    const third = field.area_ha / 3;
    return {
      pct: p, label: label(p), diverseHa: null, diffPct: diff, source: "ndvi", note: `Based on the NDVI spread of ${latest.date} — build a productivity map for a multi-season estimate.`,
      zones: [3, 2, 1].map((c) => ({ cls: c, name: zoneName(c, 3), area: third, share: 100 / 3, rel: null })),
    };
  }
  return null;
}

function Ring({ pct, size = 20 }: { pct: number; size?: number }) {
  const r = size / 2 - 2, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="fp-ring" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={2.4} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent)" strokeWidth={2.4} strokeDasharray={`${(pct / 100) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeLinecap="round" />
    </svg>
  );
}

export function VraCard({ field, zoneMaps, latest, onCreateRx }: { field: FieldT; zoneMaps: ZoneMapT[] | undefined; latest: Observation | null; onCreateRx: (kind: string) => void }) {
  const [open, setOpen] = useState(false);
  const zm = zoneMaps?.find((z) => z.source === "productivity" && !z.stale) ?? zoneMaps?.find((z) => z.source !== "sampling" && !z.stale);
  const v = useMemo(() => vraPotential(field, zm, latest), [field, zm, latest]);
  return (
    <>
      <button type="button" className="fp-card fp-card--vra" onClick={() => setOpen(true)} disabled={!v}>
        {v ? (
          <>
            <span className="fp-card-main">
              <b className="fp-vra-pct num"><Ring pct={v.pct} /> {v.pct}%</b>
              <small>{v.label}</small>
            </span>
            <ArrowUpRight size={16} className="fp-card-go" />
          </>
        ) : <span className="subtle">VRA potential — needs a clear NDVI image</span>}
      </button>
      {open && v && <VraModal field={field} v={v} onClose={() => setOpen(false)} onCreateRx={(k) => { setOpen(false); onCreateRx(k); }} />}
    </>
  );
}

type Kind = "seeding" | "fertilization" | "spraying";
const KIND_UI: { id: Kind; label: string; icon: typeof Sprout }[] = [
  { id: "seeding", label: "Planting", icon: Sprout },
  { id: "fertilization", label: "Fertiliser application", icon: Sparkles },
  { id: "spraying", label: "Crop protection", icon: Shield },
];
const UNITS: Record<Kind, string[]> = { seeding: ["seeds/ha", "kg/ha", "plants/ha"], fertilization: ["kg/ha", "l/ha", "t/ha"], spraying: ["l/ha", "kg/ha", "ml/ha"] };
/** Default rate change per zone (low → high): input saving trims low zones; yield optimisation moves input to high zones. */
const PRESET = {
  saving: { rate: [-20, -10, 0], yield: [0, 0, 0] },
  yield: { rate: [-15, 0, 15], yield: [0, 0, 3] },
} as const;

function VraModal({ field, v, onClose, onCreateRx }: { field: FieldT; v: VraInfo; onClose: () => void; onCreateRx: (kind: string) => void }) {
  const [kind, setKind] = useState<Kind>("fertilization");
  const [name, setName] = useState(field.crops[0]?.crop ?? "");
  const [rate, setRate] = useState("");
  const [unit, setUnit] = useState(UNITS.fertilization[0]);
  const [price, setPrice] = useState("");
  const [yieldT, setYieldT] = useState(field.crops[0]?.expected_yield_t_ha ? String(field.crops[0].expected_yield_t_ha) : "");
  const [revenue, setRevenue] = useState("");
  const [mode, setMode] = useState<"saving" | "yield">("saving");
  const [perHa, setPerHa] = useState(false);
  const [currency, setCurrency] = useState("EUR");
  // zones ordered high → low in v.zones; presets are low → high
  const n = v.zones.length;
  const presetFor = (i: number, k: "rate" | "yield") => { const arr = PRESET[mode][k]; const pos = n === 1 ? 2 : Math.round(((n - 1 - i) / (n - 1)) * 2); return arr[pos]; };
  const [adj, setAdj] = useState<Record<string, { rate: number; yield: number }>>({});
  const zoneAdj = (i: number) => adj[`${mode}:${i}`] ?? { rate: presetFor(i, "rate"), yield: presetFor(i, "yield") };

  const R = Number(rate) || 0, P = Number(price) || 0, Y = Number(yieldT) || 0, REV = Number(revenue) || 0;
  const area = v.zones.reduce((s, z) => s + z.area, 0) || field.area_ha;
  const flatQty = R * area;
  const vraQty = v.zones.reduce((s, z, i) => s + R * (1 + zoneAdj(i).rate / 100) * z.area, 0);
  const yieldGain = v.zones.reduce((s, z, i) => s + Y * (zoneAdj(i).yield / 100) * z.area, 0);
  const div = perHa ? area : 1;
  const money = (x: number) => (P || REV ? x.toLocaleString(undefined, { style: "currency", currency, maximumFractionDigits: 0 }) : "—");
  const unitQty = unit.split("/")[0];
  const ready = R > 0;

  return (
    <div className="fd-weather-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="vra-modal" role="dialog" aria-modal="true" aria-label="Estimate field performance">
        <aside className="vra-side">
          <h3 className="vra-side-title">{v.label}</h3>
          <b className="vra-side-pct num"><Ring pct={v.pct} size={22} /> {v.pct}%</b>
          <dl>
            <dt>Diverse field area</dt><dd className="num">{v.diverseHa != null ? ha(v.diverseHa) : "—"}</dd>
            <dt>Zone difference</dt><dd className="num">{v.diffPct != null ? `${num(v.diffPct, 0)}%` : "—"}</dd>
          </dl>
          <p>{v.pct >= 70 ? "This field has very strong productivity differences. Variable-rate fertilisation or seeding may bring significant savings."
            : v.pct >= 40 ? "Noticeable productivity differences — a variable-rate map is likely to pay off." : "The field is fairly uniform; a flat rate may be enough."}</p>
          <p className="subtle">{v.note}</p>
        </aside>
        <div className="vra-main">
          <header className="vra-head"><h3>Estimate field performance</h3><button type="button" className="wx-icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
          <div className="vra-body">
            <div className="vra-kinds">
              {KIND_UI.map((k) => (
                <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => { setKind(k.id); setUnit(UNITS[k.id][0]); }}>
                  <k.icon size={16} /> {k.label}
                </button>
              ))}
            </div>
            <div className="vra-form">
              {kind === "seeding"
                ? <div className="vra-row"><span>Crop</span><CropSelect value={name} onChange={setName} /></div>
                : <label><span>Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter name…" /></label>}
              <label><span>{kind === "seeding" ? "Standard rate" : "Input rate"}</span>
                <span className="vra-pair"><input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
                  <select className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>{UNITS[kind].map((u) => <option key={u}>{u}</option>)}</select></span></label>
              <label><span>{kind === "seeding" ? "Seed price" : "Input price"}</span><span className="vra-suffix"><input className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /><i>{currency}/{unitQty}</i></span></label>
              <label><span>Yield</span><span className="vra-suffix"><input className="input num" inputMode="decimal" value={yieldT} onChange={(e) => setYieldT(e.target.value)} /><i>t/ha</i></span></label>
              <label><span>Yield revenue</span><span className="vra-suffix"><input className="input num" inputMode="decimal" value={revenue} onChange={(e) => setRevenue(e.target.value)} /><i>{currency}/t</i></span></label>
            </div>
            <div className="vra-row-head">
              <h4>Zone performance</h4>
              <div className="ixd-mode"><button type="button" aria-pressed={mode === "saving"} onClick={() => setMode("saving")}>Input saving</button><button type="button" aria-pressed={mode === "yield"} onClick={() => setMode("yield")}>Yield optimization</button></div>
            </div>
            <ul className="vra-zones">
              {v.zones.map((z, i) => {
                const a = zoneAdj(i);
                const set = (k: "rate" | "yield", val: number) => setAdj((m) => ({ ...m, [`${mode}:${i}`]: { ...a, [k]: val } }));
                return (
                  <li key={z.cls} style={{ borderLeftColor: `color-mix(in srgb, var(--accent) ${Math.round(30 + 70 * (n > 1 ? 1 - i / (n - 1) : 1))}%, transparent)` }}>
                    <span className="vra-zone-name"><b>{z.name}</b><small className="num">{ha(z.area)} or {num(z.share, 1)}%{z.rel != null ? ` · ${z.rel >= 0 ? "+" : ""}${num(z.rel, 0)}% vs mean` : ""}</small></span>
                    <label className="vra-adj" title="Rate change for this zone"><input type="number" className="input num" value={a.rate} onChange={(e) => set("rate", Number(e.target.value))} /><i>% rate</i></label>
                    <b className="vra-zone-rate num">{ready ? `${num(R * (1 + a.rate / 100), R >= 100 ? 0 : 1)} ${unit}` : "—"}</b>
                  </li>
                );
              })}
            </ul>
            <div className="vra-row-head">
              <h4>Total estimation</h4>
              <div className="ixd-mode"><button type="button" aria-pressed={!perHa} onClick={() => setPerHa(false)}>By field</button><button type="button" aria-pressed={perHa} onClick={() => setPerHa(true)}>By ha</button></div>
            </div>
            <dl className="vra-total num">
              <dt>Input with flat rate</dt><dd>{ready ? `${num(flatQty / div, 0)} ${unitQty}` : "—"}</dd>
              <dt>Input with VRA</dt><dd>{ready ? `${num(vraQty / div, 0)} ${unitQty}` : "—"}</dd>
              <dt>Cost with flat rate</dt><dd>{ready && P ? money((flatQty * P) / div) : "—"}</dd>
              <dt>Cost with VRA</dt><dd>{ready && P ? money((vraQty * P) / div) : "—"}</dd>
              <dt><b>{mode === "saving" ? "Input saving" : "Extra revenue"}</b></dt>
              <dd><b className={(mode === "saving" ? flatQty - vraQty : yieldGain * REV - (vraQty - flatQty) * P) >= 0 ? "wx-up" : "wx-down"}>
                {!ready ? "—" : mode === "saving" ? (P ? money(((flatQty - vraQty) * P) / div) : `${num((flatQty - vraQty) / div, 0)} ${unitQty}`)
                  : REV && Y ? money((yieldGain * REV - (vraQty - flatQty) * P) / div) : "Enter yield and revenue"}
              </b></dd>
            </dl>
            <p className="subtle vra-assume">Rate changes per zone are editable assumptions{mode === "yield" ? " (high zone +3 % yield response by default)" : ""}; the estimate is not an agronomic guarantee.</p>
          </div>
          <footer className="vra-foot">
            <label className="vra-currency">Currency <select value={currency} onChange={(e) => setCurrency(e.target.value)}>{["EUR", "USD", "AED", "SAR", "EGP"].map((c) => <option key={c}>{c}</option>)}</select></label>
            <Button variant="primary" onClick={() => onCreateRx(kind)}>Create prescription map</Button>
          </footer>
        </div>
      </div>
    </div>
  );
}
