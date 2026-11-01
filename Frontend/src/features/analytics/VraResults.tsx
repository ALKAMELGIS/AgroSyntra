import { ArrowDownRight, ArrowUpRight, Coins, FlaskConical, Sprout } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, Spinner } from "@/design-system/components";
import { date, num } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";

type Row = {
  yield_map_id: string; field_id: string; field_name: string; area_ha: number; crop: string; harvested_on: string | null; mean_t_ha: number | null;
  prescription: { id: string; name: string; linked: boolean } | null;
  inputs: { name: string; quantity_unit: string; total: number; flat_total: number; difference_pct: number; saving: number | null; currency: string | null }[];
  trial: { diff_t_ha: number; diff_pct: number | null; reliable: boolean } | null;
  vra_gain: number | null; vra_gain_ha: number | null; currency?: string; advice: Partial<Record<"increase" | "decrease" | "keep" | "test", number>> | null;
};
type Res = {
  rows: Row[]; crops: string[];
  totals: { harvests: number; with_prescription: number; with_trial: number; trial_yield_effect_pct: number | null; vra_gain: number | null; vra_gain_ha: number | null;
    inputs_saved: { name: string; quantity_unit: string; saved: number; money: number; currency: string | null }[] };
};
const pkey = (crop: string) => `ags.cropPrice.${crop.toLowerCase() || "any"}`;
const readPrice = (crop: string) => { try { return Number(localStorage.getItem(pkey(crop))) || 0; } catch { return 0; } };
const signed = (v: number, d = 0) => (Math.abs(v) < 0.5 * 10 ** -d ? num(0, d) : `${v > 0 ? "+" : ""}${num(v, d)}`); // no "-0.0"

/** Farm-level results of variable-rate prescriptions: input saved vs a uniform rate, yield effect measured by strip trials, money earned. */
export function VraResults() {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const crops = useApi<Res>("/analytics/vra");
  useEffect(() => { if (crops.data) setPrices(Object.fromEntries(crops.data.crops.map((c) => [c, readPrice(c)]))); }, [crops.data?.crops.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const dp = useDebounced(prices, 500);
  const q = useMemo(() => Object.entries(dp).filter(([, v]) => v > 0).map(([k, v]) => `${encodeURIComponent(k)}:${v}`).join(","), [dp]);
  const res = useApi<Res>(q ? `/analytics/vra?prices=${q}` : null, [q]);
  const d = (q ? res.data : null) ?? crops.data;
  const setPrice = (c: string, v: number) => { setPrices({ ...prices, [c]: v }); try { if (v > 0) localStorage.setItem(pkey(c), String(v)); } catch { /* storage blocked */ } };

  return (
    <div className="card vr">
      <div className="card-head"><h3>Variable-rate results</h3>
        <p className="muted" style={{ margin: 0 }}>Every harvested field with the prescription applied that season: input saved vs a uniform rate, the yield effect measured by strip trials, and what it earned.</p></div>
      {crops.loading && !d && <Spinner />}
      {d && !d.rows.length && <Empty icon={<Sprout size={22} />} title="No harvests yet" text="Upload yield data or connect John Deere — results appear here once a field with a prescription is harvested." />}
      {d && d.rows.length > 0 && (
        <>
          {d.crops.length > 0 && (
            <div className="vr-prices">
              <span className="subtle">Crop prices per tonne</span>
              {d.crops.map((c) => (
                <label key={c} className="vr-price"><span>{c}</span>
                  <input className="input num" type="number" min={0} step={10} value={prices[c] || ""} placeholder="—" onChange={(e) => setPrice(c, Number(e.target.value))} /></label>
              ))}
            </div>
          )}
          <div className="vr-kpis num">
            <div><small>Harvests analysed</small><b>{d.totals.harvests}</b><em>{`${d.totals.with_prescription} with a prescription · ${d.totals.with_trial} with trial strips`}</em></div>
            <div><small>Input vs uniform rate</small>
              {d.totals.inputs_saved.length ? d.totals.inputs_saved.map((x) => (
                <b key={`${x.name}${x.quantity_unit}`} className="vr-line"><span data-no-i18n>{x.name}</span>{` ${signed(-x.saved, 0)} ${x.quantity_unit}`}
                  {x.money ? <em>{` (${signed(-x.money, 0)} ${x.currency ?? ""})`}</em> : null}</b>)) : <b>—</b>}</div>
            <div><small><FlaskConical size={12} /> Yield effect in trials</small><b>{d.totals.trial_yield_effect_pct == null ? "—" : `${signed(d.totals.trial_yield_effect_pct, 1)}%`}</b>
              <em>variable rate vs control strips</em></div>
            <div className={d.totals.vra_gain == null ? "" : d.totals.vra_gain >= 0 ? "is-win" : "is-loss"}><small><Coins size={12} /> Earned by variable rate</small>
              <b>{d.totals.vra_gain == null ? "—" : signed(d.totals.vra_gain, 0)}</b>
              <em>{d.totals.vra_gain_ha == null ? "enter crop prices; needs trial strips" : `${signed(d.totals.vra_gain_ha, 0)} / ha`}</em></div>
          </div>
          <div className="table-wrap">
            <table className="table vr-table">
              <thead><tr><th>Field</th><th>Harvest</th><th className="num">Yield, t/ha</th><th>Prescription</th><th className="num">Input vs uniform</th>
                <th className="num">Trial: yield</th><th className="num">Earned / ha</th><th>Next season</th></tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.yield_map_id}>
                    <td><Link to={`/fields/${r.field_id}`} data-no-i18n>{r.field_name}</Link><small className="subtle vr-crop">{r.crop}</small></td>
                    <td className="num">{r.harvested_on ? date(r.harvested_on) : "—"}</td>
                    <td className="num"><b>{r.mean_t_ha != null ? num(r.mean_t_ha, 2) : "—"}</b></td>
                    <td>{r.prescription ? <span title={r.prescription.linked ? undefined : "Guessed from dates — pick it in the field's yield analysis to confirm"}>
                      <span data-no-i18n>{r.prescription.name}</span>{!r.prescription.linked && " ?"}</span> : <span className="subtle">Uniform</span>}</td>
                    <td className="num">{r.inputs.length ? r.inputs.map((x) => <div key={x.name}>{`${signed(-x.difference_pct, 1)}%`}</div>) : "—"}</td>
                    <td className="num">{r.trial ? <span className={r.trial.diff_t_ha >= 0 ? "vr-up" : "vr-down"}>{r.trial.diff_t_ha >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                      {`${signed(r.trial.diff_t_ha, 2)} t`}</span> : "—"}</td>
                    <td className="num">{r.vra_gain_ha != null ? <b className={r.vra_gain_ha >= 0 ? "vr-up" : "vr-down"}>{`${signed(r.vra_gain_ha, 0)} ${r.currency ?? ""}`}</b> : "—"}</td>
                    <td>{r.advice ? <div className="vr-adv">{Object.entries(r.advice).map(([k, n]) => <span key={k} className={`pf-adv pf-adv--${k}`}>{`${n} ${k}`}</span>)}</div> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
