import { ArrowDownRight, ArrowRight, ArrowUpRight, Coins, FlaskConical, ClipboardList } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Spinner, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage, useApi, useDebounced } from "@/lib/hooks";

type Advice = { action: "increase" | "decrease" | "keep" | "test"; suggested_rate: number; reason: string };
type Eco = {
  crop_price: number; currency: string; products: string[];
  product: { name: string; unit: string; price_per_unit: number | null; standard_rate: number; min_rate: number | null; max_rate: number | null };
  zones: { zone_class: number; name: string | null; area_ha: number; rate: number; yield_t_ha: number | null; revenue_ha: number | null; input_cost_ha: number | null;
    margin_ha: number | null; advice: Advice;
    trial: null | { control_t_ha: number; vra_t_ha: number; d_yield_t_ha: number; d_rate: number; gain_ha: number | null; return_ratio: number | null } }[];
  totals: { revenue: number; input_cost: number | null; margin: number | null; area_ha: number; vra_gain: number | null; vra_gain_ha: number | null };
  notes: string[];
};

const ICON = { increase: <ArrowUpRight size={14} />, decrease: <ArrowDownRight size={14} />, keep: <ArrowRight size={14} />, test: <FlaskConical size={14} /> };
const LABEL = { increase: "Increase", decrease: "Decrease", keep: "Keep", test: "Test" };
const key = (crop: string) => `ags.cropPrice.${crop.toLowerCase() || "any"}`;
const read = (crop: string) => { try { return Number(localStorage.getItem(key(crop))) || 0; } catch { return 0; } };

/** Revenue, input cost and margin per zone for the applied prescription, the rate response measured by the trial, next season's rates. */
export function Profitability({ yieldId, rxId, crop, onOpenRx }: { yieldId: string; rxId: string; crop: string; onOpenRx?: (id: string) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [trial, setTrial] = useState(true);
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState<number>(() => read(crop));
  const [prod, setProd] = useState(0);
  const p = useDebounced(price, 400);
  useEffect(() => { try { if (p > 0) localStorage.setItem(key(crop), String(p)); } catch { /* storage blocked */ } }, [p, crop]);
  const eco = useApi<Eco>(p > 0 ? `/yield-maps/${yieldId}/economics?prescription_id=${rxId}&crop_price=${p}&product=${prod}` : null, [yieldId, rxId, p, prod]);
  const e = eco.data;
  const cur = e?.currency ? ` ${e.currency}` : "";
  const createNext = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string; name: string }>(`/yield-maps/${yieldId}/next-prescription`, { body: { prescription_id: rxId, crop_price: p, product: prod, trial } });
      toast(`Created “${r.name}”`);
      onOpenRx?.(r.id);
    } catch (err) { toast(errorMessage(err), true); } finally { setBusy(false); }
  };
  const money = (v: number | null | undefined, d = 0) => (v == null ? "—" : `${num(v, d)}${cur}`);

  return (
    <div className="pf">
      <div className="pf-inputs">
        <label className="pf-price"><span>Crop price</span>
          <span className="als-in"><input className="input num" type="number" min={0} step={10} value={price || ""} placeholder="e.g. 1200"
            onChange={(ev) => setPrice(Number(ev.target.value))} aria-label="Crop price per tonne" /><em>{e?.currency || ""} / t</em></span></label>
        {(e?.products.length ?? 0) > 1 && (
          <label className="pf-price"><span>Input</span>
            <select className="select" value={prod} onChange={(ev) => setProd(Number(ev.target.value))}>
              {e!.products.map((n, i) => <option key={i} value={i} data-no-i18n>{n}</option>)}</select></label>
        )}
      </div>
      {!(p > 0) && <p className="yl-hint">Enter the price you get per tonne to see revenue, input cost and margin per zone — and whether the variable rate paid.</p>}
      {eco.loading && !e && <Spinner />}
      {eco.error && <p className="fc-err">{errorMessage(eco.error)}</p>}
      {e && p > 0 && (
        <>
          <div className="pf-kpis num">
            <div><small>Revenue</small><b>{money(e.totals.revenue)}</b><em>{num(e.totals.area_ha, 1)} ha</em></div>
            <div><small>Input cost</small><b>{money(e.totals.input_cost)}</b><em data-no-i18n>{e.product.name}</em></div>
            <div><small>Margin over input</small><b>{money(e.totals.margin)}</b></div>
            <div className={e.totals.vra_gain == null ? "" : e.totals.vra_gain >= 0 ? "is-win" : "is-loss"}>
              <small><Coins size={12} /> Variable rate vs uniform</small>
              <b>{e.totals.vra_gain == null ? "—" : `${e.totals.vra_gain >= 0 ? "+" : ""}${money(e.totals.vra_gain)}`}</b>
              <em>{e.totals.vra_gain_ha == null ? "needs trial strips" : `${e.totals.vra_gain_ha >= 0 ? "+" : ""}${money(e.totals.vra_gain_ha)} / ha`}</em></div>
          </div>
          <div className="table-wrap">
            <table className="table yl-table pf-table">
              <thead><tr><th>Zone</th><th className="num">{`Rate, ${e.product.unit}`}</th><th className="num">Yield, t/ha</th><th className="num">Margin / ha</th>
                <th className="num">Trial: Δ yield</th><th className="num">Return</th><th>Next season</th></tr></thead>
              <tbody>
                {e.zones.map((z) => (
                  <tr key={z.zone_class}>
                    <td>{z.name || `Zone ${z.zone_class}`}</td>
                    <td className="num">{z.rate.toLocaleString()}</td>
                    <td className="num">{z.yield_t_ha != null ? num(z.yield_t_ha, 2) : "—"}</td>
                    <td className="num"><b>{money(z.margin_ha)}</b></td>
                    <td className="num">{z.trial ? `${z.trial.d_yield_t_ha >= 0 ? "+" : ""}${num(z.trial.d_yield_t_ha, 2)} t` : "—"}</td>
                    <td className="num">{z.trial?.return_ratio != null ? `${num(z.trial.return_ratio, 1)}×` : z.trial?.gain_ha != null ? money(z.trial.gain_ha) : "—"}</td>
                    <td><span className={`pf-adv pf-adv--${z.advice.action}`} title={z.advice.reason}>{ICON[z.advice.action]}
                      {z.advice.action === "test" ? LABEL.test : `${LABEL[z.advice.action]} · ${z.advice.suggested_rate.toLocaleString()}`}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="pf-why">
            {e.zones.filter((z) => z.advice.action !== "test").map((z) => <li key={z.zone_class}><b>{`Zone ${z.zone_class}`}</b>: {z.advice.reason}</li>)}
            {e.notes.map((n) => <li key={n} className="subtle">{n}</li>)}
          </ul>
          {can("prescriptions:write") && (
            <div className="pf-next">
              <div className="col" style={{ gap: 2, minWidth: 0 }}>
                <b>Next season's prescription</b>
                <small className="subtle">Same zones and products, the advised rates, and the reason written on each zone.</small>
              </div>
              <label className="pf-trial"><input type="checkbox" checked={trial} onChange={(ev) => setTrial(ev.target.checked)} /> With trial strips</label>
              <Button variant="primary" icon={<ClipboardList size={15} />} loading={busy} onClick={createNext}>Create prescription</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
