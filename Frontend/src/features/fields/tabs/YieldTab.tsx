import { Plus, Wheat } from "lucide-react";
import { useState } from "react";
import { Button, Empty, Segmented } from "@/design-system/components";
import type { FieldT, Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { CompareTab } from "./CompareTab";
import { TimeSeriesTab } from "./TimeSeriesTab";
import { YieldMaps } from "./YieldMaps";

/** Measured yields per season (what was actually harvested) + index trends + date comparison. Vegetation indices are
 * shown as indicators only — they are never presented as yield. */
export function YieldTab({ field, seasons, onEditCrop, onOpenRx }: { field: FieldT; seasons: Season[]; onEditCrop: () => void; onOpenRx?: (id: string) => void }) {
  const { can } = useAuth();
  const [view, setView] = useState<"maps" | "yield" | "trends" | "compare">("maps");
  const rows = [...field.crops].sort((a, b) => (b.sowing_date ?? "").localeCompare(a.sowing_date ?? ""));
  const seasonName = (id: string) => seasons.find((s) => s.id === id)?.name ?? "—";
  return (
    <div className="col gap-4">
      <Segmented options={[{ id: "maps", label: "Yield maps" }, { id: "yield", label: "Seasons" }, { id: "trends", label: "Index trends" }, { id: "compare", label: "Compare dates" }]} value={view} onChange={setView} />
      {view === "maps" && <YieldMaps field={field} seasons={seasons} onOpenRx={onOpenRx} />}
      {view === "yield" && (
        <>
          <div className="row between">
            <h3>Crop history</h3>
            {can("fields:write") && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={onEditCrop}>Record season / yield</Button>}
          </div>
          {!rows.length ? (
            <Empty icon={<Wheat size={26} />} title="No seasons recorded" text="Record the crop, dates and harvested yield for each season. Measured yields are the only data AgroSyntra treats as yield." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Season</th><th>Crop</th><th>Sown</th><th>Harvest</th><th className="num">Expected t/ha</th><th className="num">Measured t/ha</th></tr></thead>
                <tbody>
                  {rows.map((c) => {
                    const diff = c.expected_yield_t_ha && c.actual_yield_t_ha != null ? (c.actual_yield_t_ha / c.expected_yield_t_ha - 1) * 100 : null;
                    return (
                      <tr key={c.id}>
                        <td>{seasonName(c.season_id)}</td>
                        <td><b>{c.crop}</b>{c.variety && <div className="subtle">{c.variety}</div>}</td>
                        <td className="num">{date(c.sowing_date)}</td>
                        <td className="num">{date(c.harvest_date)}</td>
                        <td className="num">{num(c.expected_yield_t_ha, 1)}</td>
                        <td className="num"><b>{num(c.actual_yield_t_ha, 1)}</b>{diff != null && <div className={diff >= 0 ? "wx-up" : "wx-down"}>{diff >= 0 ? "+" : ""}{num(diff, 0)}%</div>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="subtle">Upload yield-monitor files in “Yield maps” — the cleaned field average is recorded here automatically.</p>
        </>
      )}
      {view === "trends" && <TimeSeriesTab field={field} />}
      {view === "compare" && <CompareTab field={field} />}
    </div>
  );
}
