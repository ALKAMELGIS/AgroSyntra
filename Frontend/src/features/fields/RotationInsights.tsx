import { Leaf, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/design-system/components";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { cropColor } from "./crops";
import { RotPage } from "./RotPage";
import "./rotation.css";

type Insights = {
  crops: { crop: string; records: number }[];
  crop: string | null;
  overall_t_ha: number | null;
  records: number;
  seasons: { season_id: string; season: string; t_ha: number; area_ha: number; fields: { field_id: string; field: string; t_ha: number }[] }[];
  predecessors: { crop: string; t_ha: number; n: number }[];
  warnings: { with: { t_ha: number | null; n: number }; without: { t_ha: number | null; n: number } };
};

/** Yield through the rotation: one crop's yield season by season, after each previous crop, and with vs without rotation warnings. */
export function RotationInsights({ onClose }: { onClose: () => void }) {
  const [crop, setCrop] = useState<string | null>(null);
  const q = useApi<Insights>(`/rotation/insights${crop ? `?crop=${encodeURIComponent(crop)}` : ""}`, [crop]);
  const d = q.data;
  const max = d ? Math.max(...d.seasons.map((s) => s.t_ha), ...d.predecessors.map((p) => p.t_ha), 0.1) : 1;
  const nice = Math.ceil(max * 1.1);
  const w = d?.warnings;
  const gap = w?.with.t_ha != null && w.without.t_ha != null ? w.without.t_ha - w.with.t_ha : null;
  return (
    <RotPage title="Yield through the rotation" kicker="Yield insights" onClose={onClose} wide>
      {q.error ? <Alert tone="error">{errorMessage(q.error)}</Alert> : !d ? <div className="cr-loading" style={{ minHeight: 260, margin: 0 }} /> : !d.crop ? (
        <div className="fp-empty"><h3>No yields recorded yet</h3><p>Enter the average yield of each crop in the crop rotation (or import yield maps) to compare seasons and previous crops.</p></div>
      ) : (
        <div className="ri">
          <div className="ri-crops" role="tablist" aria-label="Crop">
            {d.crops.map((c) => (
              <button key={c.crop} type="button" role="tab" aria-selected={c.crop === d.crop} onClick={() => setCrop(c.crop)}>
                <i style={{ background: cropColor(c.crop) }} />{c.crop}<small className="num">{c.records}</small>
              </button>
            ))}
          </div>
          <div className="ri-kpis">
            <div><small>Average yield</small><b className="num">{num(d.overall_t_ha ?? 0, 2)} <span>t/ha</span></b><small className="subtle num">{`${d.records} harvest${d.records > 1 ? "s" : ""} recorded`}</small></div>
            <div><small>Best previous crop</small><b className="ri-kpi-crop">{d.predecessors[0]?.crop ?? "—"}</b><small className="subtle num">{d.predecessors[0] ? `${num(d.predecessors[0].t_ha, 2)} t/ha` : ""}</small></div>
            <div><small>Rotation warnings</small>
              {gap != null ? <><b className="num">{gap >= 0 ? "−" : "+"}{num(Math.abs(gap), 2)} <span>t/ha</span></b><small className="subtle">with a warning vs without</small></>
                : <><b className="num">{w?.with.n ?? 0}</b><small className="subtle">{w?.with.n ? "harvests, nothing to compare yet" : "no harvest broke a rule"}</small></>}
            </div>
          </div>

          <section className="ri-sec">
            <h4>By season</h4>
            <div className="ri-chart" role="img" aria-label={d.seasons.map((s) => `${s.season}: ${num(s.t_ha, 2)} t/ha`).join(", ")}>
              <div className="ri-axis" aria-hidden>{[nice, nice / 2, 0].map((v) => <span key={v} className="num">{num(v, v % 1 ? 1 : 0)}</span>)}</div>
              <div className="ri-plot">
                <div className="ri-grid" aria-hidden><i /><i /><i /></div>
                {d.seasons.map((s) => (
                  <div key={s.season_id} className="ri-col" title={[`${s.season}: ${num(s.t_ha, 2)} t/ha on ${num(s.area_ha, 1)} ha`, ...s.fields.map((f) => `${f.field}: ${num(f.t_ha, 2)} t/ha`)].join("\n")}>
                    <b className="num">{num(s.t_ha, 1)}</b>
                    {/* the stack is as tall as the best field, so the value label always sits above bar and dots */}
                    <span className="ri-stack" style={{ height: `${(Math.max(s.t_ha, ...s.fields.map((f) => f.t_ha)) / nice) * 100}%` }}>
                      <span className="ri-bar" style={{ height: `${(s.t_ha / Math.max(s.t_ha, ...s.fields.map((f) => f.t_ha))) * 100}%` }} />
                      {s.fields.length > 1 && s.fields.map((f) => <i key={f.field_id} className="ri-dot" style={{ bottom: `${(f.t_ha / Math.max(s.t_ha, ...s.fields.map((x) => x.t_ha))) * 100}%` }} />)}
                    </span>
                    <small>{s.season.replace(/^Season\s+/i, "")}</small>
                  </div>
                ))}
              </div>
            </div>
            <small className="subtle">Bars: area-weighted average. Dots: each field.</small>
          </section>

          <section className="ri-sec">
            <h4>{`${d.crop} after…`}</h4>
            <ul className="ri-prev">
              {d.predecessors.map((p) => {
                const diff = d.overall_t_ha != null ? p.t_ha - d.overall_t_ha : 0;
                return (
                  <li key={p.crop}>
                    <span className="ri-prev-name truncate"><i style={{ background: p.crop.startsWith("(") ? "var(--border-strong)" : cropColor(p.crop) }} />{p.crop === "(no record)" ? "No earlier record" : p.crop}</span>
                    <span className="ri-prev-track"><span style={{ width: `${(p.t_ha / nice) * 100}%` }} /></span>
                    <b className="num">{num(p.t_ha, 2)}</b>
                    <small className="num subtle">{Math.abs(diff) < 0.005 ? "avg" : `${diff > 0 ? "+" : "−"}${num(Math.abs(diff), 2)}`} · {`n=${p.n}`}</small>
                  </li>
                );
              })}
            </ul>
          </section>

          {w && (w.with.n > 0 || w.without.n > 0) && (
            <section className="ri-sec ri-warn">
              <div><TriangleAlert size={15} /><span>With a rotation warning</span><b className="num">{w.with.t_ha != null ? `${num(w.with.t_ha, 2)} t/ha` : "—"}</b><small className="subtle num">{`n=${w.with.n}`}</small></div>
              <div><Leaf size={15} /><span>Without</span><b className="num">{w.without.t_ha != null ? `${num(w.without.t_ha, 2)} t/ha` : "—"}</b><small className="subtle num">{`n=${w.without.n}`}</small></div>
            </section>
          )}
          <p className="subtle ri-note">Few harvests make a weak comparison: read differences as hints, not proof.</p>
        </div>
      )}
    </RotPage>
  );
}
