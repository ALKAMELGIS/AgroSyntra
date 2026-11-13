import { AlertTriangle, CheckCircle2, Droplets, Leaf, ClipboardCheck } from "lucide-react";
import { InfoTip } from "@/design-system/components";
import { openAssistant } from "@/features/assistant/Assistant";
import type { FieldT, Observation } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { date } from "@/lib/format";
import "./verdict.css";

type Plan = { status: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; next_irrigation: string | null; soil: { soil_water_pct: number | null } };

const vigour = (v: number) => (v < 0.2 ? "bare or stressed" : v < 0.4 ? "low" : v < 0.6 ? "moderate" : "dense");

/** One sentence at the top of the field page: is this field fine, does it need water, does it need a visit? */
export function FieldVerdict({ field, ndvi }: { field: FieldT; ndvi: Observation[] | undefined }) {
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const clear = (ndvi ?? []).filter((o) => o.valid_fraction >= 0.55 && o.mean != null).sort((a, b) => a.date.localeCompare(b.date));
  const last = clear[clear.length - 1];
  const prev = last ? [...clear].reverse().find((o) => (Date.parse(last.date) - Date.parse(o.date)) / 864e5 >= 10) : undefined;
  const change = last && prev ? (last.mean as number) - (prev.mean as number) : null;
  const p = plan.data;
  const drop = change != null && change <= -0.05;
  const thirsty = p && (p.status === "irrigate_now" || p.status === "stress");

  const tone = drop || thirsty ? "warn" : !last ? "info" : "ok";
  const headline = drop && thirsty ? "Needs water and a visit" : drop ? "Vegetation dropped: worth a visit" : thirsty ? "Irrigate now"
    : p?.status === "irrigate_soon" ? "Looking good: irrigate soon" : !last ? "Waiting for a clear satellite image" : "Looking good";
  const detail = drop ? `NDVI fell ${Math.abs(change!).toFixed(2)} since ${date(prev!.date)}. Check the weakest areas on the map, the irrigation and for pests.`
    : thirsty ? `The root zone is at ${p!.soil.soil_water_pct ?? "—"}% of its water. Plan the next irrigation in the Irrigation tab.`
    : !last ? "As soon as Sentinel-2 sees the field without clouds, its vegetation appears here."
    : `Vegetation is ${vigour(last.mean as number)} and the soil has enough water for now.`;
  const Icon = tone === "warn" ? AlertTriangle : tone === "ok" ? CheckCircle2 : Leaf;

  return (
    <section className={`fv fv--${tone}`} aria-label="Field summary">
      <Icon className="fv-ico" size={18} aria-hidden />
      <div className="fv-text">
        <b>{headline}</b>
        <span>{detail}</span>
        {(last || p?.soil.soil_water_pct != null) && (
          <div className="fv-facts">
            {last && (
              <span><Leaf size={13} aria-hidden /> NDVI <b className="num">{(last.mean as number).toFixed(2)}</b>
                {change != null && Math.abs(change) >= 0.01 && <i className={change < 0 ? "dn" : "up"}>{change < 0 ? "▼" : "▲"}{Math.abs(change).toFixed(2)}</i>}
                <InfoTip label="What is NDVI?">NDVI measures how green and dense the crop is, from the satellite: about 0.2 is bare soil, 0.4 low, 0.6 and above dense healthy growth. A fall of 0.05 or more in two weeks deserves a look.</InfoTip>
              </span>
            )}
            {p?.soil.soil_water_pct != null && (
              <span><Droplets size={13} aria-hidden /> Soil water <b className="num">{p.soil.soil_water_pct}%</b>
                <InfoTip label="What is soil water?">How full the root zone is, from the FAO-56 water balance: the crop's water use (weather × NDVI) minus rain and the irrigations you log. Below the dashed line on the Irrigation tab the crop starts to stress.</InfoTip>
              </span>
            )}
          </div>
        )}
      </div>
      <button type="button" className="fv-ask" onClick={() => openAssistant(`How is ${field.name} doing?`)} aria-label="Ask about this field" title="Ask about this field">
        <ClipboardCheck size={16} aria-hidden />
      </button>
    </section>
  );
}
